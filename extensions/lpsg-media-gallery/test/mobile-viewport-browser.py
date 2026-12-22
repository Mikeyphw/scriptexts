"""Inherited mobile viewport fixture; test-only legacy initialization, no installed addon."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
script=root/'.cache/content.js'
html='''<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body><article class="message" data-content="post-456"><a class="bbImageWrapper" href="http://127.0.0.1:18765/photo.jpg"><img class="bbImage" src="http://127.0.0.1:18765/photo.jpg"></a></article></body>'''
checks=0
def check(x, msg):
 global checks
 assert x,msg
 checks+=1;print('PASS',msg,flush=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
 for mobile, w,h in [(True,390,844),(True,320,568),(False,1280,800)]:
  page=b.new_page(viewport={'width':w,'height':h},is_mobile=mobile,has_touch=mobile)
  errs=[]; page.on('pageerror',lambda e:errs.append(str(e)))
  page.route('**/*',lambda route:route.fulfill(status=200,content_type='text/html',body=html) if route.request.is_navigation_request() else route.fulfill(status=404,body=''))
  page.set_content(html)
  page.evaluate('''() => { const data = new Map(); Object.defineProperty(window, 'localStorage', { value: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,String(v)), removeItem: k => data.delete(k) }, configurable: true }); }''')
  page.evaluate('''() => { const v=new EventTarget(); Object.assign(v,{width:innerWidth,height:innerHeight,offsetTop:0,offsetLeft:0,scale:1}); Object.defineProperty(window,'visualViewport',{value:v,configurable:true}); window.resizeFixture=(values,type='resize')=>{Object.assign(v,values);v.dispatchEvent(new Event(type))}; }''')
  page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
  page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
  page.add_script_tag(content=script.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')))
  page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click();page.locator('#pg-container.pg-visible').wait_for()
  page.wait_for_timeout(400)
  def frame(): page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
  def box(s): return page.locator(s).bounding_box()
  def inside(a,b): return a['y']>=b['y']-1 and a['y']+a['height']<=b['y']+b['height']+1 and a['x']>=b['x']-1 and a['x']+a['width']<=b['x']+b['width']+1
  check(abs(box('#pg-container')['height']-h)<1, f'{w}px gallery initial height')
  if mobile:
   page.locator('#pg-mf-nav [data-mf="search"]').click();frame();check(page.evaluate('document.activeElement.dataset.mfClose')=='search','search opens without input focus')
   page.locator('#pg-mf-query').focus();page.evaluate('resizeFixture({height:260,offsetTop:25})');frame()
   check(abs(box('#pg-container')['height']-260)<1,'assembled keyboard resizing')
   check(inside(box('#pg-mf-search'),box('#pg-container')),'sheet within keyboard-safe viewport')
   check(inside(box('#pg-mf-query'),box('#pg-mf-search')),'focused query visible')
   page.locator('#pg-mf-sort').focus();frame();check(inside(box('#pg-mf-sort'),box('#pg-mf-search')),'focused sort visible')
   page.locator('#pg-mf-show-results').click();frame();check(page.locator('#pg-mf-search').is_hidden(),'show results closes sheet')
   page.evaluate(f'resizeFixture({{height:{h},offsetTop:0}})');frame()
   page.locator('#pg-mf-nav [data-mf="downloads"]').click();frame();check(inside(box('#pg-mf-downloads'),box('#pg-container')),'download sheet visible')
   page.locator('#pg-mf-downloads-close').click();frame();check(page.evaluate('document.activeElement.dataset.mf')=='downloads','download focus restored')
   page.set_viewport_size({'width':h,'height':w});page.evaluate(f"resizeFixture({{width:{h},height:{w},scale:1}});dispatchEvent(new Event('orientationchange'))");frame();check(abs(box('#pg-container')['height']-w)<1,'assembled rotation')
   page.locator('#pg-gallery-more').click();frame();check(inside(box('#pg-gallery-more-sheet'),box('#pg-container')),'more sheet stays in root');page.locator('#pg-gallery-more-close').click()
  else:
   check(page.locator('#pg-mf-nav').is_hidden(),'desktop navigation unchanged')
   check(page.evaluate("!document.querySelector('#pg-container').style.getPropertyValue('--pg-mf-vp-height')"),'desktop viewport geometry untouched')
  page.locator('.pg-close').click();page.locator('#pg-container').wait_for(state='detached');check(not errs,'no browser errors: '+repr(errs));page.close()
 b.close()
print(f'{checks} assembled browser checks passed')
