#!/usr/bin/env python3
"""Deterministic Firefox package. Dependency restore is explicit; runtime is offline."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import stat
import subprocess
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / 'src'
CACHE = ROOT / '.cache'
VENDOR = ROOT / 'vendor'
DIST = ROOT / 'dist'
PIN = json.loads((ROOT / 'dependencies.json').read_text(encoding='utf-8'))['zip.js']


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def checked(data: bytes, pin: dict) -> bytes:
    if len(data) != pin['size'] or digest(data) != pin['sha256']:
        raise ValueError(f"zip.js dependency identity mismatch: {pin['target']}")
    return data


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.lpsg-', delete=False) as handle:
        tmp = Path(handle.name)
        try:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            handle.close()
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def dependency_files(restore: bool = False) -> dict[str, bytes]:
    result = {}
    for upstream_path, pin in PIN['files'].items():
        vendored = VENDOR / pin['target']
        if vendored.is_file():
            result[pin['target']] = checked(vendored.read_bytes(), pin)
            continue
        path = CACHE / 'vendor' / pin['target']
        if path.is_file():
            try:
                result[pin['target']] = checked(path.read_bytes(), pin)
                continue
            except ValueError:
                if not restore:
                    raise
        if not restore:
            raise FileNotFoundError(f"Missing pinned dependency {pin['target']}; run build.py --restore-dependency on a connected build host")
        url = f"https://raw.githubusercontent.com/gildas-lormeau/zip.js/{PIN['upstream_commit']}/{upstream_path}"
        with urllib.request.urlopen(url, timeout=20) as response:
            data = checked(response.read(pin['size'] + 1), pin)
        atomic_write(path, data)
        result[pin['target']] = data
    return result


def assemble() -> bytes:
    modules = json.loads((ROOT / 'modules.json').read_text(encoding='utf-8'))
    if not modules or len(set(modules)) != len(modules):
        raise ValueError('Invalid module roster')
    if any(Path(name).name != name or not name.endswith('.part.js') for name in modules):
        raise ValueError('Invalid module path')
    if set(modules) != {p.name for p in SRC.glob('*.part.js')}:
        raise ValueError('Module roster does not match source')
    data = b''.join((SRC / name).read_bytes() for name in modules)
    if b'==UserScript==' in data or b'// @require' in data:
        raise ValueError('Userscript metadata is not an extension source')
    return data


def content_check() -> bytes:
    data = assemble()
    path = CACHE / 'content.js'
    atomic_write(path, data)
    subprocess.run(['node', '--check', str(path)], check=True)
    for name in ['background.js', 'scripts/protocol-v2.js', 'scripts/gallery-bridge.js', 'scripts/storage.js', 'scripts/download-queue.js', 'gallery-context.js', 'scripts/gallery-a11y.js']:
        subprocess.run(['node', '--check', str(SRC / name)], check=True)
    return data


def package_members() -> tuple[dict, dict[str, bytes]]:
    vendor = dependency_files()
    manifest = json.loads((SRC / 'manifest.json').read_text(encoding='utf-8'))
    members = {name: (SRC / name).read_bytes() for name in ('manifest.json', 'background.js', 'scripts/protocol-v2.js', 'scripts/gallery-bridge.js', 'scripts/storage.js', 'scripts/download-queue.js', 'gallery-context.js', 'scripts/gallery-a11y.js', 'gallery.html', 'gallery.css')}
    members.update(vendor)
    members['content.js'] = assemble()
    scripts = manifest['background']['scripts'] + [name for entry in manifest['content_scripts'] for name in entry['js']]
    if any(name not in members for name in scripts):
        raise ValueError('Missing manifest script')
    return manifest, members


def build() -> Path:
    manifest, members = package_members()
    if content_check() != members['content.js']:
        raise ValueError('Content changed during build')
    DIST.mkdir(exist_ok=True)
    out = DIST / f"{ROOT.name}-{manifest['version']}.xpi"
    with tempfile.NamedTemporaryFile(dir=DIST, prefix='.lpsg-', delete=False) as handle:
        tmp = Path(handle.name)
    try:
        with zipfile.ZipFile(tmp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(members.items()):
                info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        with zipfile.ZipFile(tmp) as archive:
            if archive.testzip() or sorted(archive.namelist()) != sorted(members) or any(archive.read(name) != data for name, data in members.items()):
                raise ValueError('Package readback mismatch')
        os.replace(tmp, out)
        atomic_write(DIST / 'SHA256SUMS', f'{digest(out.read_bytes())}  {out.name}\n'.encode())
        for old in DIST.glob('*.xpi'):
            if old != out:
                old.unlink()
        return out
    finally:
        tmp.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--restore-dependency', action='store_true')
    modes.add_argument('--source-check', action='store_true')
    args = parser.parse_args()
    if args.restore_dependency:
        dependency_files(restore=True)
        print('Pinned ZIP dependency verified')
    elif args.source_check:
        print('Source SHA256:', digest(content_check()))
    else:
        print('Built', build().relative_to(ROOT))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
