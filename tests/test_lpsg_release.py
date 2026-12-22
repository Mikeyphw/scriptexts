"""Native-forward-compatible, actual cross-language release integration.

This is not a Python substitute for JavaScript tests. Invoke the canonical
Node release seal, which executes all JS and Python regressions and verifies
both generated XPI builds. No optional/skipped tests or network restoration.
"""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / 'extensions/lpsg-media-gallery'


class LpsgReleaseIntegration(unittest.TestCase):
    def test_actual_node_release_seal(self):
        result = subprocess.run(['node', 'release-seal.mjs', '--json'], cwd=EXT, text=True, capture_output=True, check=False)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        report = json.loads(result.stdout)
        self.assertTrue(report['ok'])
        self.assertEqual([step['name'] for step in report['steps']], ['extension source regression', 'XPI build', 'independent deterministic XPI rebuild', 'exact XPI validation'])
        self.assertTrue(all(step['exit'] == 0 for step in report['steps']))
        version = json.loads((EXT/'src/manifest.json').read_text())['version']
        xpi = EXT / 'dist' / f'lpsg-media-gallery-{version}.xpi'
        self.assertEqual(hashlib.sha256(xpi.read_bytes()).hexdigest(), report['sha256'])
        self.assertEqual(xpi.stat().st_size, report['bytes'])
        with zipfile.ZipFile(xpi) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(len(archive.namelist()), len(set(archive.namelist())))
        for command in ([sys.executable, 'tools/validate-lpsg-devtool-contract.py'],
                        ['node','--test','tools/tests/extensions-architecture.test.mjs','tools/tests/userscripts-release-seal.test.mjs','tools/tests/devtool-target-coverage.test.mjs']):
            subprocess.run(command, cwd=ROOT, check=True)


if __name__ == '__main__':
    unittest.main()
