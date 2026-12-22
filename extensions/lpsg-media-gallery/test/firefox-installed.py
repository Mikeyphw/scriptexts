#!/usr/bin/env python3
"""Real Gecko temporary-install smoke using exact XPI and synthetic HTTPS.

No extension API mocks, no live LPSG access, no AMO credentials. The isolated
Firefox profile uses a local CONNECT fixture which refuses every other host.
With --signed, verify payload equivalence and use non-temporary installation;
Firefox's normal signature verification remains enabled.
"""
from __future__ import annotations
import argparse
from contextlib import contextmanager
import http.server
import importlib.util
import json
from pathlib import Path
import shutil
import socket
import socketserver
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zlib

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://www.lpsg.com'
THREAD = '/threads/synthetic-fixture.123/'
# The production scanner deliberately ignores tiny tracking-like images.
# Generate actual 240x180 pixels, not a 1x1 PNG with large HTML attributes.
def fixture_png(width=240, height=180):
    def chunk(kind, payload):
        return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload))
    header = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    rows = (b'\x00' + b'\x48\x80\xc0' * width) * height
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')


PNG = fixture_png()


def fixture_body(path: str) -> tuple[int, str, bytes]:
    pages = {THREAD: (range(3), 'page-2'), THREAD+'page-2': (range(3,4), './?page=3'), THREAD+'?page=3': (range(4,5), '')}
    if path in pages:
        indices, next_page = pages[path]
        images = ''.join(f'<a class="bbImageWrapper" href="/attachments/fixture-{i}.png"><img class="bbImage" width="240" height="180" src="/attachments/fixture-{i}.png"></a>' for i in indices)
        nav = f'<nav class="pageNavSimple"><a rel="next" href="{next_page}">Next</a></nav>' if next_page else ''
        poster = ''
        if path == THREAD:
            # Three independent video owners in one shared post wrapper. The
            # third really shares a default poster with the first; its ID must
            # still be derived from its video source, not its poster.
            poster = '<div class="bbWrapper">' + ''.join(
                f'<div class="video-easter-egg-poster" data-video-url="/video/{name}.mp4">'
                f'<img src="/attachments/posters/fixture.png" data-src="/attachments/posters/{thumb}.png"></div>'
                for name, thumb in [('fixture','fixture'), ('second','second'), ('third','fixture')]
            ) + '<a href="/video/linked.mp4">Independent linked video</a></div>'
        return 200, 'text/html; charset=utf-8', ('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic gallery thread</title>'+nav+'<article class="message message--post" data-content="post-456">'+images+poster+'</article>').encode()
    if path in {f'/attachments/fixture-{i}.png' for i in range(5)} | {'/attachments/posters/fixture.png', '/attachments/posters/second.png'}:
        return 200, 'image/png', PNG
    return 404, 'text/plain', b'fixture path unavailable'


class FixtureResponse(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def reply(self, *, head=False):
        status, mime, data = fixture_body(self.path)
        print(f"FIXTURE {self.command} {self.path} -> {status}", flush=True)
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close')
        self.end_headers()
        if not head:
            self.wfile.write(data)
        self.close_connection = True

    def do_GET(self):
        self.reply()

    def do_HEAD(self):
        self.reply(head=True)


class Proxy(socketserver.StreamRequestHandler):
    rbufsize = 0

    def handle(self):
        self.connection.settimeout(15)
        try:
            first = self.rfile.readline(8193).decode('ascii').strip().split()
            if len(first) != 3:
                return
            # Limit the fixture's HTTP headers only; never limit a real download.
            for _ in range(100):
                line = self.rfile.readline(8193)
                if not line or len(line) > 8192:
                    return
                if line in {b'\r\n', b'\n'}:
                    break
            else:
                return
            if first[:2] != ['CONNECT', 'www.lpsg.com:443']:
                self.wfile.write(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
                return
            self.wfile.write(b'HTTP/1.1 200 Connection Established\r\n\r\n')
            self.wfile.flush()
            with self.server.tls.wrap_socket(self.connection, server_side=True) as tls:
                FixtureResponse(tls, self.client_address, self.server)
        except (OSError, UnicodeError):
            # Browsers may cancel speculative requests; no upstream fallback.
            return


class FixtureServer(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


@contextmanager
def fixture():
    with tempfile.TemporaryDirectory(prefix='lpsg-gecko-fixture-') as tmp:
        key, cert = Path(tmp)/'key.pem', Path(tmp)/'cert.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                        '-keyout',str(key),'-out',str(cert),'-subj','/CN=www.lpsg.com',
                        '-addext','subjectAltName=DNS:www.lpsg.com'],check=True,capture_output=True)
        with FixtureServer(('127.0.0.1',0),Proxy) as server:
            server.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            server.tls.load_cert_chain(cert,key)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                yield server.server_address[1], cert
            finally:
                server.shutdown()
                thread.join()


class Driver:
    def __init__(self, port: int):
        self.base = f'http://127.0.0.1:{port}'
        self.session = None
        self.http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def call(self, method, path, value=None, *, session=True):
        endpoint = self.base + (f'/session/{self.session}' if session else '') + path
        request = urllib.request.Request(endpoint, method=method, data=None if value is None else json.dumps(value).encode(), headers={'Content-Type':'application/json'})
        try:
            with self.http.open(request,timeout=65) as response:
                result=json.load(response)['value']
        except urllib.error.HTTPError as error:
            raise RuntimeError(f'Gecko command {path} failed (HTTP {error.code}): {error.read().decode(errors="replace")[:2000]}') from error
        if isinstance(result,dict) and 'error' in result:
            raise RuntimeError(f'Gecko command {path} refused: {result["error"]}')
        return result

    def execute(self, script, *args):
        return self.call('POST','/execute/sync',{'script':script,'args':list(args)})

    def switch(self, handle):
        self.call('POST','/window',{'handle':handle})


def wait(check, label, seconds=35):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        result=check()
        if result:
            print('PASS',label,flush=True)
            return result
        time.sleep(.2)
    raise AssertionError(label)


def require(value, label):
    if not value:
        raise AssertionError(label)
    print('PASS', label, flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--xpi', type=Path, required=True)
    parser.add_argument('--android-profile', action='store_true', help='Exercise Android scheduling using desktop Gecko with a mobile UA (not a physical Android test)')
    parser.add_argument('--signed', type=Path, help='Optional signed equivalent; install non-temporarily')
    args=parser.parse_args()
    xpi=args.xpi.resolve(strict=True)
    sys.path.insert(0,str(ROOT))
    spec=importlib.util.spec_from_file_location('release_evidence',ROOT/'release-evidence.py')
    evidence=importlib.util.module_from_spec(spec);spec.loader.exec_module(evidence)
    manifest,members=evidence.package_members()
    unsigned=evidence.verify_payload(xpi,members)
    install=xpi if args.signed is None else args.signed.resolve(strict=True)
    if args.signed is not None:
        evidence.verify_payload(install,members,signed=True)
    firefox=shutil.which('firefox'); gecko=shutil.which('geckodriver')
    if not firefox or not gecko:
        raise SystemExit('Firefox and geckodriver are required for installed-extension acceptance')
    # No fixed port or global profile modifications.
    with fixture() as (proxy_port,_), tempfile.TemporaryDirectory(prefix='lpsg-gecko-driver-') as tmp:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        log=Path(tmp)/'geckodriver.log'
        with log.open('wb') as logfile:
            # Firefox now treats moz-extension: tabs as privileged browsing
            # contexts even for content-mode WebDriver scripts. The documented
            # geckodriver flag enables inspection of our exact installed add-on
            # in this disposable, loopback-only, synthetic HTTPS test session.
            # It does not change extension permissions or normal browser profiles.
            proc=subprocess.Popen([gecko,'--host','127.0.0.1','--port',str(port),'--allow-system-access'],stdout=logfile,stderr=subprocess.STDOUT)
            driver=Driver(port)
            try:
                def ready():
                    if proc.poll() is not None:
                        raise RuntimeError('geckodriver exited')
                    try:
                        return driver.call('GET','/status',session=False).get('ready')
                    except OSError:
                        return False
                wait(ready,'geckodriver is ready',20)
                caps=driver.call('POST','/session',{'capabilities':{'alwaysMatch':{'browserName':'firefox','acceptInsecureCerts':True,'moz:firefoxOptions':{'binary':firefox,'args':['-headless'],'prefs':{
                    'network.proxy.type':1,'network.proxy.http':'127.0.0.1','network.proxy.http_port':proxy_port,
                    'network.proxy.ssl':'127.0.0.1','network.proxy.ssl_port':proxy_port,'network.proxy.no_proxies_on':'',
                    'network.http.http3.enabled':False,'network.trr.mode':5,
                     'app.update.enabled':False,'browser.startup.page':0,
                    **({'general.useragent.override':'Mozilla/5.0 (Android 16; Mobile; rv:161.0) Gecko/161.0 Firefox/161.0'} if args.android_profile else {}),
                }}}}},session=False)
                driver.session=caps['sessionId']
                require(caps['capabilities']['browserName']=='firefox','real Firefox WebDriver session')
                addon=driver.call('POST','/moz/addon/install',{'path':str(install),'temporary':args.signed is None})
                require(addon==manifest['browser_specific_settings']['gecko']['id'],'installed exact extension ID')
                source=driver.call('GET','/window')
                driver.call('POST','/url',{'url':SITE+THREAD})
                wait(lambda:driver.execute('return document.title === "Synthetic gallery thread" && document.querySelectorAll(".pg-floating-launcher").length===1'),'real content-script injection into synthetic HTTPS page')
                require(driver.execute('return !document.getElementById("pg-container")'),'no legacy gallery overlay')
                wait(lambda:driver.execute('return !!document.querySelector(".pg-hydrated-video video[controls]")'),'in-page video player initializes before gallery opens')
                driver.execute('document.querySelector(".pg-floating-launcher").click()')
                gallery=wait(lambda:next((h for h in driver.call('GET','/window/handles') if h!=source),None),'native background opens separate tab')
                driver.switch(gallery)
                wait(lambda:driver.execute('return location.protocol==="moz-extension:" && !!document.querySelector("#pg-container.pg-visible")'),'native extension-owned gallery loads')
                try:
                    wait(lambda:driver.execute('return document.querySelector("#pg-count-all")?.textContent==="9"'),'real message transport discovers query-style page 3 from page 2 and includes four independent videos')
                except AssertionError:
                    print('GALLERY DIAGNOSTICS', json.dumps(driver.execute("""
                        return {visibility: document.visibilityState, fields: Object.fromEntries(
                            ['pg-count-all','pg-count-image','pg-count-video','pg-source-state','pg-progress-text']
                                .map(id => [id, document.getElementById(id)?.textContent]))};
                    """)), flush=True)
                    raise
                wait(lambda:driver.execute('return !!document.querySelector("#pg-grid .pg-item[data-media-id]")'),'gallery renders cards')
                wait(lambda:driver.execute("""
                    const cards = [...document.querySelectorAll('#pg-grid .pg-item[data-type="video"]')];
                    const actual = Object.fromEntries(cards.map(card => [
                        new URL(card.querySelector('.pg-card-quick-actions a').href).pathname,
                        card.querySelector('.pg-video-poster')?.dataset.src || ''
                    ]));
                    return cards.length === 4 &&
                        actual['/video/fixture.mp4']?.endsWith('/attachments/posters/fixture.png') &&
                        actual['/video/second.mp4']?.endsWith('/attachments/posters/second.png') &&
                        actual['/video/third.mp4'] === '' &&
                        actual['/video/linked.mp4'] === '';
                """), 'independent video cards retain the correct source and attributed poster')
                if args.android_profile:
                    require(driver.execute('return navigator.userAgent.includes("Android")'),'Android scheduling profile active in desktop Gecko')
                    driver.execute('document.getElementById("pg-more-debug-toggle").click()')
                    wait(lambda:driver.execute('return document.getElementById("pg-debug-log")?.textContent.includes("Requesting thread page.") && document.getElementById("pg-debug-log")?.textContent.includes("foreground")'),'foreground gallery owns page transport without source-tab switching')
                    driver.execute('document.getElementById("pg-debug-close").click()')
                driver.execute('document.querySelector("#pg-grid .pg-item[data-type=image]").click()')
                wait(lambda:driver.execute('return document.querySelector("#pg-lightbox")?.classList.contains("active") && !!document.querySelector("#pg-lb-stage img")'),'real installed lightbox opens')
                driver.execute('document.getElementById("pg-grid-view").click()')
                wait(lambda:driver.execute('return !document.querySelector("#pg-lightbox")?.classList.contains("active")'),'lightbox closes')
                driver.switch(source)
                driver.execute('document.querySelector(".pg-floating-launcher").click()')
                time.sleep(1)
                require(len(driver.call('GET','/window/handles'))==2,'existing native gallery tab reused')
                driver.switch(source);driver.call('POST','/url',{'url':'about:blank'});driver.switch(gallery)
                wait(lambda:driver.execute('return document.querySelector("#pg-source-state")?.textContent.includes("Original page unavailable")'),'replaced source document is disconnected',seconds=40)
                print(json.dumps({'schema':'scriptexts.lpsg.gecko-smoke.v1','unsigned_sha256':unsigned['sha256'],'installed_sha256':evidence.digest(install.read_bytes()),'browser_version':caps['capabilities']['browserVersion'],'temporary':args.signed is None,'fixture_only':True,'physical_android':False},sort_keys=True))
            finally:
                if driver.session:
                    try:
                        driver.call('DELETE','')
                    except (OSError,RuntimeError):
                        pass
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill();proc.wait()


if __name__=='__main__':
    main()
