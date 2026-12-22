"""Offline touch and resource lifecycle checks against packaged content.js.
Fixture-only entry enables the isolated local gallery; extension transport is
covered independently by extension-entry-browser.py. No real website traffic.
"""
from pathlib import Path
import os, zipfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with zipfile.ZipFile(ROOT / 'dist/lpsg-media-gallery-7.0.0.xpi') as archive:
    script = archive.read('content.js').decode()
marker = '// No website-owned overlay or userscript runtime fallback in production.'
assert script.count(marker) == 1
script = script.replace(marker, ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();'))
SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1000"><rect width="1200" height="1000" fill="navy"/></svg>'
HTML = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>article img,article video{max-width:100%;height:auto}</style><article class="message message--post" data-content="post-1">' + ''.join(f'<a class="bbImageWrapper" href="https://fixture.test/p{i}.jpg"><img class="bbImage" width="1200" height="1000" src="https://fixture.test/p{i}.jpg"></a>' for i in range(3)) + '<video preload="none" src="https://fixture.test/video/movie.mp4" poster="https://fixture.test/poster.jpg"></video></article>'
checks = 0

def check(ok, label):
    global checks
    assert ok, label
    checks += 1
    print('PASS', label, flush=True)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'), headless=True, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(7000)
    page.route('**/*', lambda r: r.fulfill(status=200, content_type='image/svg+xml', body=SVG) if not r.request.url.endswith('.mp4') else r.fulfill(status=404, body=''))
    page.set_content(HTML)
    page.evaluate('''()=>{const U=window.URL;window.URL=class extends U{constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});}''')
    page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
    page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
    page.add_script_tag(content=script)
    page.locator('.pg-floating-launcher').click()
    page.locator('#pg-tools-menu [data-action="open"]').click()
    page.locator('#pg-container.pg-visible').wait_for()
    page.wait_for_function("document.querySelector('#pg-count-all').textContent==='4'")
    page.locator('#pg-grid .pg-item[data-index="1"]').click()
    stage = page.locator('#pg-lb-stage')
    box = page.locator('#pg-lightbox')
    def ready(): page.wait_for_function("document.querySelector('#pg-lb-stage img.pg-lb-media')?.naturalWidth>0")
    def index(): return page.locator('.pg-lb-counter').inner_text().split(' / ')[0]
    def hidden(): return box.evaluate("e=>e.classList.contains('pg-controls-hidden')")
    def zoom(): return stage.locator('img.pg-lb-media').evaluate("e=>{const m=new DOMMatrix(getComputedStyle(e).transform);return [m.a,m.e,m.f]}")
    def touch(kind, points, changed=None, target='img.pg-lb-media'):
        return stage.evaluate('''(stage,[kind,points,changed,selector])=>{const target=stage.querySelector(selector)||stage;const make=([id,x,y])=>new Touch({identifier:id,target,clientX:x,clientY:y,pageX:x,pageY:y});return target.dispatchEvent(new TouchEvent(kind,{touches:points.map(make),targetTouches:points.map(make),changedTouches:changed.map(make),bubbles:true,cancelable:true}));}''',[kind,points,points if changed is None else changed,target])
    def tap(x=180,y=350):
        t=[[1,x,y]];touch('touchstart',t);touch('touchend',[],t)
    def swipe(dx,dy):
        a=[[1,190,350]];b=[[1,190+dx,350+dy]];touch('touchstart',a);touch('touchmove',b);touch('touchend',[],b)
    def layout():
        return box.evaluate('''e=>{const s=e.querySelector('.pg-lb-content').getBoundingClientRect(),h=e.querySelector('.pg-lb-header').getBoundingClientRect(),c=e.querySelector('.pg-lb-controls').getBoundingClientRect(),r=e.getBoundingClientRect();return s.height>0&&s.top>=h.bottom-1&&s.bottom<=c.top+1&&c.bottom<=r.bottom+1&&[...e.querySelectorAll('.pg-lb-controls button,.pg-lb-controls a')].filter(x=>x.getClientRects().length).every(x=>x.getBoundingClientRect().width>=43.9&&x.getBoundingClientRect().height>=43.9);}''')
    ready();check(layout(),'portrait media and 44px controls are nonoverlapping')
    tap();stage.locator('img').dispatch_event('click');page.wait_for_timeout(350);check(hidden(),'single tap and synthetic click toggle chrome once')
    tap();page.wait_for_timeout(350);check(not hidden(),'single tap restores chrome')
    tap(220,350);tap(220,350);page.wait_for_timeout(350);check(abs(zoom()[0]-2)<.01 and not hidden(),'double tap zooms without toggling chrome')
    swipe(-100,0);check(index()=='2' and abs(zoom()[0]-2)<.01,'zoomed pan does not navigate')
    check(stage.evaluate('''s=>{const i=s.querySelector('img');const m=new DOMMatrix(getComputedStyle(i).transform);return Math.abs(m.e)<=Math.max(0,(i.clientWidth*m.a-s.clientWidth)/2)+.5&&Math.abs(m.f)<=Math.max(0,(i.clientHeight*m.a-s.clientHeight)/2)+.5}'''),'zoom translations stay inside real stage overflow')
    tap(220,350);tap(220,350);check(abs(zoom()[0]-1)<.01,'double tap returns to fit')
    touch('touchstart',[[1,120,350],[2,220,350]])
    touch('touchmove',[[1,40,350],[2,340,350]])
    check(abs(zoom()[0]-3)<.01,'continuous pinch scales around midpoint')
    touch('touchend',[[1,40,350]],[[2,340,350]])
    touch('touchmove',[[1,350,350]]);touch('touchend',[],[[1,350,350]])
    check(index()=='2' and abs(zoom()[0]-3)<.01,'pinch-to-pan cannot become swipe')
    tap();tap();check(abs(zoom()[0]-1)<.01,'zoom reset after pinch')
    touch('touchstart',[[1,120,350],[2,220,350]])
    touch('touchmove',[[1,0,350],[2,600,350]])
    check(abs(zoom()[0]-4)<.01,'pinch zoom clamps at 4x')
    touch('touchcancel',[],[[1,0,350],[2,600,350]])
    tap();tap();check(abs(zoom()[0]-1)<.01,'canceled pinch permits a new gesture')
    touch('touchstart',[[1,100,350],[2,180,350],[3,240,350]])
    touch('touchend',[],[[1,300,350],[2,320,350],[3,340,350]])
    page.wait_for_timeout(350);check(index()=='2' and not hidden(),'three-finger sequence cannot become tap or swipe')
    touch('touchstart',[[1,180,350]]);touch('touchmove',[[1,20,350]]);touch('touchcancel',[],[[1,20,350]]);touch('touchend',[],[[1,20,350]])
    page.wait_for_timeout(350);check(index()=='2' and not hidden(),'canceled touch cannot navigate or toggle')
    page.evaluate("window.oldImage=document.querySelector('#pg-lb-stage img')")
    swipe(-120,0);ready();check(index()=='3','unzoomed horizontal swipe navigates exactly once')
    check(page.evaluate('!oldImage.isConnected&&!oldImage.hasAttribute("src")&&oldImage.onload===null&&oldImage.onerror===null'),'navigation releases old image and handlers')
    tap();page.keyboard.press('ArrowRight');ready();page.wait_for_timeout(350);check(index()=='4' and not hidden(),'item navigation cancels pending single tap')
    page.set_viewport_size({'width':844,'height':390});page.wait_for_timeout(300);check(layout(),'landscape media and controls remain contained')
    swipe(0,120);check(not box.evaluate("e=>e.classList.contains('active')"),'downward swipe closes unzoomed lightbox')
    page.locator('#pg-grid .pg-item[data-index="0"]').click();page.locator('#pg-lb-stage video').wait_for();check(layout(),'native video and controls stay contained')
    check(stage.locator('video').evaluate('e=>e.controls&&e.playsInline'),'native video controls retained')
    t=[[1,180,200]];check(touch('touchstart',t,target='video') and touch('touchmove',[[1,20,200]],target='video') and touch('touchend',[],[[1,20,200]],target='video'),'video touch events are not prevented')
    page.keyboard.press('i');check(not hidden() and index()=='1','video navigation chrome stays visible')
    page.evaluate("window.oldVideo=document.querySelector('#pg-lb-stage video')")
    page.locator('#pg-grid-view').click();check(page.evaluate('!oldVideo.isConnected&&!oldVideo.hasAttribute("poster")&&[...oldVideo.querySelectorAll("source")].every(s=>!s.hasAttribute("src"))&&oldVideo.paused'),'closing video clears sources and pauses playback')
    check(not errors,'no runtime errors: '+repr(errors))
    browser.close()
print(f'{checks} lightbox checks passed',flush=True)
