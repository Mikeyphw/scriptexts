#!/usr/bin/env python3
from pathlib import Path
import json
import tomllib
ROOT = Path(__file__).resolve().parents[1]
CONFIG = tomllib.loads((ROOT / '.devtool.toml').read_text())
name = 'lpsg-media-gallery'
target = CONFIG['targets'][name]
assert CONFIG['workspace']['default_target'] == 'workspace'
assert CONFIG['wrapper']['commands']['lpsg']['target'] == name
assert name in CONFIG['workspace']['groups']['extensions']
assert name not in CONFIG['workspace']['groups']['builders']
assert target['root'] == 'extensions/' + name
assert target['platform'] == 'browser-extension'
assert target['artifacts']['patterns'] == ['*.xpi', 'SHA256SUMS']
assert target['jobs']['build']['command'] == ['python3', 'build.py']
assert target['jobs']['regression']['command'] == ['node', 'test.mjs']
assert target['jobs']['seal']['command'] == ['node', 'release-seal.mjs', '--json']
assert target['workflows']['validate'] == ['job:seal']
assert target['workflows']['seal'] == ['job:seal']
assert 'lpsg-media-gallery-unlocker' not in CONFIG['targets']
projects = json.loads((ROOT / 'repo-manifest.json').read_text())['projects']
assert [(p['path'], p['type']) for p in projects if 'lpsg' in p['path']] == [('extensions/' + name, 'firefox-extension')]
print('LPSG extension Devtool contract: PASS')
