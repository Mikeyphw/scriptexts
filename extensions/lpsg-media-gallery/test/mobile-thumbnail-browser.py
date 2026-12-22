"""Offline extension-content regression for adaptive mobile media requests."""
from pathlib import Path
import os, base64
from playwright.sync_api import sync_playwright
SCRIPT=Path(__file__).resolve().parents[1] / '.cache/content.js'
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=')
HTML='<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body><article class="message message--post" data-content="post-1">'+''.join(f'<a class="bbImageWrapper" href="https://fixture.test/full-{i}.jpg"><img loading="lazy" class="bbImage" width="240" height="180" data-src="https://fixture.test/{"full" if i==0 else "thumb"}-{i}.jpg"></a>' for i in range(100))+'</article></body>'
checks=0
def check(ok,message):
 global checks
 assert ok,message
 checks+=1;print('PASS',message,flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
 for saver,cap in [(True,1),(False,3)]:
  page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
  page.set_default_timeout(6000); pending=[]; seen=[]; errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)))
  def route(r):
   seen.append(r.request.url);pending.append(r)
  page.route('**/*',route)
  page.set_content(HTML)
  page.evaluate('''saver=>{const U=window.URL;window.URL=class extends U{constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map([['pg_mf_data_saver',JSON.stringify(saver)]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});Object.defineProperty(navigator,'deviceMemory',{value:8,configurable:true});const c=new EventTarget();c.effectiveType='4g';Object.defineProperty(navigator,'connection',{value:c,configurable:true});}''',saver)
  page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
  page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
  page.add_script_tag(content=SCRIPT.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')));page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click();page.locator('#pg-container.pg-visible').wait_for()
  page.wait_for_function(f"document.querySelectorAll('#pg-grid img[data-load-started]').length==={cap}")
  page.wait_for_timeout(200)
  check(len(pending)==cap,f'initial request cap {cap}, saver={saver}: {len(pending)}')
  check(page.locator('article img').evaluate_all("els=>els.every(e=>e.loading==='lazy' && !e.hasAttribute('src'))"),'mobile scanner leaves page lazy loading intact')
  check(page.locator('#pg-grid img[data-load-started]').evaluate_all("els=>els.every(e=>e.decoding==='async' && e.fetchPriority==='low')"),'async decode and low-priority thumbnails')
  check(not any('full-' in x for x in seen) if saver else any('full-0' in x for x in seen),'full-size-only preview deferred only in constrained mode')
  if saver:
   check(page.locator('#pg-grid .pg-item[data-index="0"]').inner_text().find('Original preview deferred')>=0,'explicit deferred preview affordance')
  # Fail one thumbnail. Browser requests may remain in flight until completed.
  fail=pending.pop(0);failed=fail.request.url;fail.fulfill(status=404,body='')
  page.wait_for_timeout(200)
  check(len(pending)==cap,'completion frees exactly one request slot')
  check(not any('retry=' in x for x in seen),'no automatic cache-busting requests')
  check(not any('full-' in x and 'full-0' not in x for x in seen),'failed thumbnail never fetches original automatically')
  # Drain the visible window; no requests for distant cards.
  for _ in range(30):
   if not pending: break
   while pending: pending.pop(0).fulfill(status=200,content_type='image/png',body=PNG)
   page.wait_for_timeout(80)
  check(not pending,'visible queue drains')
  check(len(seen)<20,'overscan does not fetch distant gallery cards')
  if saver:
   first=page.locator('#pg-grid .pg-item[data-index="0"]');first.locator('[data-pg-action="retry-thumbnail"]').click()
   page.wait_for_function("!!document.querySelector('#pg-grid .pg-item[data-index=\"0\"] img[src]')")
   for _ in range(20):
    if any(x.endswith('full-0.jpg') for x in seen): break
    page.wait_for_timeout(50)
   check(any(x.endswith('full-0.jpg') for x in seen),'explicit preview request respects original URL')
   while pending: pending.pop(0).fulfill(status=200,content_type='image/png',body=PNG)
  # Eviction releases active image references; the new window is still bounded.
  page.evaluate("window.oldImg=document.querySelector('#pg-grid img[src]')")
  page.locator('.pg-gallery-scroll').evaluate('e=>e.scrollTop=e.scrollHeight');page.wait_for_timeout(200)
  check(page.evaluate('!window.oldImg.isConnected && !window.oldImg.hasAttribute("src")'),'evicted preview source cleared')
  check(page.locator('#pg-grid img[data-load-started]').count()<=cap,'new deep-scroll requests obey cap')
  page.locator('.pg-close').click();page.locator('#pg-container').wait_for(state='detached');page.wait_for_timeout(150)
  while pending: pending.pop(0).fulfill(status=404,body='')
  page.unroute_all(behavior='wait')
  check(not errors,'no runtime errors: '+repr(errors));page.close()
 # Poster-only video gallery: neither hover nor a background page should start video previews.
 page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 page.set_default_timeout(6000); seen=[]; errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def video_route(r):
  seen.append(r.request.url);r.fulfill(status=200,content_type='image/png',body=PNG)
 page.route('**/*',video_route)
 page.set_content('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><article class="message message--post" data-content="post-2"><video preload="none" data-src="https://fixture.test/video/movie.mp4" data-poster="https://fixture.test/poster.jpg"></video></article>')
 page.evaluate('''() => {const U=window.URL;window.URL=class extends U{constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});} ''')
 page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
 page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
 page.add_script_tag(content=SCRIPT.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')));page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click();page.locator('#pg-container.pg-visible').wait_for()
 page.wait_for_function("document.querySelector('#pg-grid .pg-video-poster')?.naturalWidth>0")
 check(page.locator('#pg-grid .pg-video-poster').get_attribute('data-pg-mobile-thumb')=='1','video poster uses the mobile scheduler')
 check(page.locator('#pg-grid .pg-video-poster').get_attribute('src').endswith('poster.jpg'),'poster successfully decodes')
 page.locator('#pg-grid .pg-item').dispatch_event('mouseover');page.wait_for_timeout(450)
 check(not any('movie.mp4' in x for x in seen) and page.locator('#pg-grid video').count()==0,'mobile hover does not start video traffic')
 page.locator('.pg-close').click();page.locator('#pg-container').wait_for(state='detached');check(not errors,'poster case no runtime errors: '+repr(errors));page.close()
 browser.close()
print(f'{checks} assembled thumbnail checks passed')
