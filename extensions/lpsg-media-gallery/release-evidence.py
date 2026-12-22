#!/usr/bin/env python3
"""Read-only source/package identity and optional signed payload comparison.

Signature metadata is NOT cryptographic authentication. Actual non-temporary
installation in stock Firefox and the AMO receipt remain separate gates.
"""
from __future__ import annotations
import argparse
import json
import subprocess
import stat
import sys
import zipfile
from pathlib import Path
from build import ROOT, digest, package_members

SIGNATURE_FILES = frozenset({
    'META-INF/manifest.mf', 'META-INF/mozilla.sf', 'META-INF/mozilla.rsa',
    'META-INF/cose.manifest', 'META-INF/cose.sig',
})
REQUIRED_SIGNATURE = frozenset({'META-INF/manifest.mf', 'META-INF/mozilla.sf', 'META-INF/mozilla.rsa'})


def require(condition: bool, reason: str) -> None:
    if not condition:
        raise ValueError(reason)


def verify_payload(path: Path, members: dict[str, bytes], *, signed: bool = False) -> dict:
    require(path.is_file() and not path.is_symlink(), 'XPI must be a regular file')
    # Hash before and after inspection to avoid binding a different package.
    before = digest(path.read_bytes())
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        require(all(not item.is_dir() and not (item.flag_bits & 1) and (item.create_system != 3 or stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG)) for item in archive.infolist()), 'non-regular or encrypted package member')
        require(len(names) == len(set(names)), 'duplicate XPI entries')
        extra = set(names) - set(members)
        require(set(members) <= set(names), 'missing package members')
        if signed:
            require(REQUIRED_SIGNATURE <= extra <= SIGNATURE_FILES, 'unexpected or missing Mozilla signature metadata')
            require(('META-INF/cose.manifest' in extra) == ('META-INF/cose.sig' in extra), 'incomplete COSE metadata')
            require(all(archive.getinfo(name).file_size > 0 for name in extra), 'empty signature metadata')
        else:
            require(not extra, 'unexpected unsigned package members')
        for name, data in members.items():
            require(archive.getinfo(name).file_size == len(data), f'package member size mismatch: {name}')
            require(archive.read(name) == data, f'package member differs: {name}')
        require(archive.testzip() is None, 'package CRC failure')
    require(digest(path.read_bytes()) == before, 'package changed during verification')
    return {'sha256': before, 'bytes': path.stat().st_size, 'members': len(members),
            'signature_metadata_present': signed, 'signature_authenticated': False}


def git(*args: str) -> str:
    return subprocess.check_output(['git', '-C', str(ROOT), *args], text=True).strip()


def clean_identity(expected_commit: str) -> tuple[str, str]:
    commit = git('rev-parse', 'HEAD')
    require(commit == expected_commit, 'source commit differs from expected commit')
    require(not git('status', '--porcelain=v1', '--untracked-files=all'), 'source checkout is not clean')
    return commit, git('rev-parse', 'HEAD^{tree}')


def evidence(unsigned: Path, expected_commit: str, signed: Path | None = None) -> dict:
    identity = clean_identity(expected_commit)
    manifest, members = package_members()
    repo = Path(git('rev-parse', '--show-toplevel'))
    def committed_bytes(path: Path) -> bytes:
        require(path.is_file() and not path.is_symlink(), f'non-regular source input: {path.name}')
        rel = str(path.relative_to(repo))
        data = subprocess.check_output(['git', '-C', str(ROOT), 'show', f'{identity[0]}:{rel}'])
        require(path.read_bytes() == data, f'committed source input differs: {rel}')
        return data
    modules = json.loads(committed_bytes(ROOT / 'modules.json'))
    require(b''.join(committed_bytes(ROOT / 'src' / name) for name in modules) == members['content.js'], 'committed assembly differs')
    committed_bytes(ROOT / 'dependencies.json')
    # The build's cache fallback is useful for development but cannot stand in
    # for committed dependency bytes in the final source-bound receipt.
    for name, data in members.items():
        if name in {'content.js'}:
            continue
        rel = (ROOT / 'src' / name) if (ROOT / 'src' / name).is_file() else (ROOT / 'vendor' / name)
        require(rel.is_file() and not rel.is_symlink() and rel.read_bytes() == data, f'uncommitted or unavailable input: {name}')
        require(committed_bytes(rel) == data, f'committed member differs: {name}')
    result = {'schema': 'scriptexts.lpsg.package-identity.v1', 'commit': identity[0], 'tree': identity[1],
              'version': manifest['version'], 'extension_id': manifest['browser_specific_settings']['gecko']['id'],
              'content_sha256': digest(members['content.js']), 'unsigned': verify_payload(unsigned, members),
              'release_accepted': False, 'device_accepted': False}
    require(unsigned.parent.joinpath('SHA256SUMS').read_text() == f"{result['unsigned']['sha256']}  {unsigned.name}\n", 'unsigned checksum sidecar differs')
    if signed is not None:
        result['signed'] = verify_payload(signed, members, signed=True)
    require(clean_identity(expected_commit) == identity, 'source changed during verification')
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--unsigned', type=Path, required=True)
    parser.add_argument('--signed', type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(evidence(args.unsigned, args.commit, args.signed), sort_keys=True, indent=2))
    except (ValueError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        print(f'Package identity refused: {error}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
