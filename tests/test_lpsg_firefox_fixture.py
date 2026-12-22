"""Real TLS proxy and negative controls, independent of installed Gecko."""
import http.client
import importlib.util
from pathlib import Path
import ssl
import struct
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('lpsg_gecko_fixture',ROOT/'extensions/lpsg-media-gallery/test/firefox-installed.py')
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)


class FirefoxFixtureTest(unittest.TestCase):
    def test_fixture_proxy_serves_only_local_synthetic_bytes(self):
        with fixture.fixture() as (port, cert):
            tls=ssl.create_default_context(cafile=str(cert))
            conn=http.client.HTTPSConnection('127.0.0.1',port,context=tls,timeout=10)
            conn.set_tunnel('www.lpsg.com',443)
            conn.request('GET',fixture.THREAD)
            response=conn.getresponse()
            self.assertEqual(response.status,200)
            self.assertIn(b'Synthetic gallery thread',response.read())
            conn.close()
            conn=http.client.HTTPSConnection('127.0.0.1',port,context=tls,timeout=10)
            conn.set_tunnel('www.lpsg.com',443)
            conn.request('GET','/attachments/fixture-1.png')
            response=conn.getresponse();self.assertEqual(response.status,200);self.assertEqual(response.read(),fixture.PNG);conn.close()
            conn=http.client.HTTPConnection('127.0.0.1',port,timeout=10)
            conn.set_tunnel('example.com',443)
            with self.assertRaisesRegex(OSError,'403'):
                conn.connect()
            conn.close()

    def test_fixture_images_exceed_scanner_minimum_dimensions(self):
        self.assertEqual(fixture.PNG[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(struct.unpack(">II", fixture.PNG[16:24]), (240, 180))

    def test_arbitrary_paths_never_fetch_remote(self):
        for path in ('/login','/attachments/nonexistent.png','https://example.com/'):
            self.assertEqual(fixture.fixture_body(path)[0],404)


if __name__=='__main__':
    unittest.main()
