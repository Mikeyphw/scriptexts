"""Packer unit regressions; no substitute vendor bytes are admitted to release."""
import importlib.util
import json
import sys
import zipfile
import warnings
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "extensions/lpsg-media-gallery"
spec = importlib.util.spec_from_file_location('lpsg_build', ROOT / 'build.py')
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

class BuildTest(unittest.TestCase):
    def test_assemble_exact_module_inventory(self):
        modules = json.loads((ROOT / 'modules.json').read_text())
        self.assertEqual(build.assemble(), b''.join((ROOT / 'src' / m).read_bytes() for m in modules))
        self.assertNotIn(b'==UserScript==', build.assemble())
        self.assertNotIn(b'// @require', build.assemble())

    def test_missing_dependency_is_fail_closed(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(build, 'VENDOR', Path(folder)/'vendor'), patch.object(build, 'CACHE', Path(folder)/'cache'), patch.object(build, 'DIST', Path(folder)/'dist'):
            with self.assertRaises(FileNotFoundError):
                build.build()
            self.assertFalse(build.DIST.exists())

    def test_wrong_dependency_is_fail_closed(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(build, 'VENDOR', Path(folder)/'vendor'), patch.object(build, 'CACHE', Path(folder)/'cache'), patch.object(build, 'DIST', Path(folder)/'dist'):
            vendor = build.CACHE/'vendor/scripts/zip.min.js'
            vendor.parent.mkdir(parents=True)
            vendor.write_bytes(b'corrupt')
            with self.assertRaisesRegex(ValueError, 'identity mismatch'):
                build.build()
            self.assertFalse(build.DIST.exists())

    def test_pinned_identity_checks_size_and_hash(self):
        data = b'synthetic validation test'
        self.assertEqual(build.checked(data, {'size': len(data), 'sha256': build.digest(data), 'target': 'test'}), data)
        for invalid in [data+b'x', b'x'+data[1:]]:
            with self.assertRaises(ValueError):
                build.checked(invalid, {'size':len(data), 'sha256':build.digest(data), 'target':'test'})

    def test_pinned_vendor_and_gallery_inventory(self):
        manifest, members = build.package_members()
        for pin in build.PIN['files'].values():
            data = (build.VENDOR / pin['target']).read_bytes()
            self.assertEqual(build.checked(data, pin), members[pin['target']])
        import re
        refs = re.findall(rb'(?:src|href)="([^"]+)"', members['gallery.html'])
        self.assertEqual(len(refs), 8)
        for ref in refs:
            self.assertIn(ref.decode(), members)

    def test_corrupt_committed_vendor_cannot_be_masked_by_cache(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(build, 'VENDOR', Path(folder)/'vendor'), patch.object(build, 'CACHE', Path(folder)/'cache'):
            pin = next(iter(build.PIN['files'].values()))
            target = pin['target']
            vendor = build.VENDOR / target
            vendor.parent.mkdir(parents=True)
            vendor.write_bytes(b'corrupt')
            cache = build.CACHE / 'vendor' / target
            cache.parent.mkdir(parents=True)
            cache.write_bytes((ROOT / 'vendor' / target).read_bytes())
            with self.assertRaisesRegex(ValueError, 'identity mismatch'):
                build.dependency_files(restore=True)

    def test_same_source_deterministic(self):
        self.assertEqual(build.digest(build.assemble()), build.digest(build.assemble()))


class ReleaseIdentityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('lpsg_release_evidence', ROOT / 'release-evidence.py')
        cls.module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {'build': build}):
            spec.loader.exec_module(cls.module)

    def make_package(self, root, members):
        path = Path(root) / 'test.xpi'
        with warnings.catch_warnings(), zipfile.ZipFile(path, 'w') as archive:
            warnings.simplefilter('ignore', UserWarning)
            for name, value in members:
                archive.writestr(name, value)
        return path

    def test_exact_unsigned_payload_and_false_authentication(self):
        with tempfile.TemporaryDirectory() as folder:
            path = self.make_package(folder, [('content.js', b'hello')])
            result = self.module.verify_payload(path, {'content.js': b'hello'})
            self.assertFalse(result['signature_authenticated'])
            self.assertEqual(result['sha256'], build.digest(path.read_bytes()))

    def test_signed_payload_cannot_substitute_members(self):
        sig = [(name, b'synthetic metadata') for name in sorted(self.module.REQUIRED_SIGNATURE)]
        with tempfile.TemporaryDirectory() as folder:
            path = self.make_package(folder, [('content.js', b'hello'), *sig])
            self.assertFalse(self.module.verify_payload(path, {'content.js': b'hello'}, signed=True)['signature_authenticated'])
            for entries in [[('content.js', b'other'), *sig], [('content.js', b'hello'), *sig, ('evil.js', b'bad')], [('content.js', b'hello'), *sig[1:]], [('content.js', b'hello'), *sig, ('META-INF/cose.sig', b'incomplete')]]:
                with self.subTest(entries=entries), self.assertRaises(ValueError):
                    self.module.verify_payload(self.make_package(folder, entries), {'content.js': b'hello'}, signed=True)

    def test_duplicate_and_path_aliases_are_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            for entries in [[('content.js', b'hello'), ('content.js', b'hello')], [('content.js', b'hello'), ('../content.js', b'hello')]]:
                with self.assertRaises(ValueError):
                    self.module.verify_payload(self.make_package(folder, entries), {'content.js': b'hello'})

if __name__ == '__main__':
    unittest.main()
