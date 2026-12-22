#!/usr/bin/env python3
"""Read-only exact package check; does not imply Firefox installation."""
import sys
import zipfile
from pathlib import Path
from build import ROOT, digest, package_members

path = Path(sys.argv[1]).resolve()
manifest, expected = package_members()
if path.name != f"{ROOT.name}-{manifest['version']}.xpi":
    raise SystemExit('Unexpected XPI filename')
with zipfile.ZipFile(path) as archive:
    if archive.testzip() or sorted(archive.namelist()) != sorted(expected):
        raise SystemExit('Invalid package inventory')
    for name, data in expected.items():
        if archive.read(name) != data:
            raise SystemExit(f'Package member mismatch: {name}')
expected_sum = f'{digest(path.read_bytes())}  {path.name}\n'
if (path.parent / 'SHA256SUMS').read_text() != expected_sum:
    raise SystemExit('SHA256SUMS mismatch')
print('XPI members, pin identity and checksum verified')
