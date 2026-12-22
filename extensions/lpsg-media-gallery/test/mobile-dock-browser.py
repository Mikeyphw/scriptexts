"""Agent-side browser test of the assembled extension content script; no external network or media."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

script=Path(__file__).resolve().parents[1] / '.cache/content.js'
html='''<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body><article class="message message--post" data-content="post-456"><a class="bbImageWrapper" href="http://127.0.0.1:18765/photo.jpg"><img width="240" height="240" class="bbImage" src="http://127.0.0.1:18765/photo.jpg"></a></article><article class="message message--post" data-content="post-457"><a class="bbImageWrapper" href="http://127.0.0.1:18765/second.jpg"><img width="240" height="240" class="bbImage" src="http://127.0.0.1:18765/second.jpg"></a></article></body>'''
checks=0
def check(condition, description):
    global checks
    assert condition,description
    checks+=1
    print('PASS',description,flush=True)

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    for w,h,mobile in [(320,568,True),(390,844,True),(844,390,True),(1280,800,False)]:
        page=browser.new_page(viewport={'width':w,'height':h},is_mobile=mobile,has_touch=mobile)
        page.set_default_timeout(5000)
        errors=[]; page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',lambda route:route.fulfill(status=200,content_type='text/html',body=html) if route.request.is_navigation_request() else route.fulfill(status=404,body=''))
        page.set_content(html)
        # The offline browser host disallows HTTP navigation, including loopback.
        # Provide only the missing URL base for about:blank; all application code is unchanged.
        page.evaluate("""() => {const NativeURL=window.URL; window.URL=class extends NativeURL {constructor(value,base){super(value,base==='null'?'http://127.0.0.1:18765/':base)}}; }""")
        page.evaluate("""() => { const data = new Map(); Object.defineProperty(window, 'localStorage', {value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true}); }""")
        page.evaluate('''() => { window.__exports=[]; const click=HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click=function(){ if(this.download){window.__exports.push(this.download);return;}return click.call(this);}; }''')
        page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
        page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
        page.add_script_tag(content=script.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')))
        page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click();page.locator('#pg-container.pg-visible').wait_for()
        page.wait_for_function("document.querySelectorAll('#pg-grid .pg-item').length===2")
        dock=page.locator('#pg-mf-nav'); sticky=page.locator('.pg-sticky-download-bar')
        def btn(name): return dock.locator(f'[data-mf="{name}"]')
        def roster(): return dock.locator('button:visible').evaluate_all('(buttons)=>buttons.map(b=>b.dataset.mf)')
        if mobile:
            check(sticky.is_hidden(),f'{w}x{h}: no duplicate footer')
            check(roster()==['gallery','search','select','zip','downloads','more'],'gallery action order')
            boxes=[b.bounding_box() for b in dock.locator('button:visible').all()]
            check(all(b['width']>=44 and b['height']>=44 for b in boxes),'44px minimum touch targets')
            check(max(b['y'] for b in boxes)-min(b['y'] for b in boxes)<1,'one row of controls')
            check(dock.bounding_box()['height']<=60,'compact footer height')
            check(btn('zip').is_enabled(),'initial auto-selection exposes ZIP')
            btn('select').click();check(roster()==['done','visible','clear','zip','downloads','more'],'contextual selection action order')
            check(page.evaluate('document.activeElement.dataset.mf')=='done','contextual focus')
            btn('clear').click();check(roster()[0]=='done' and btn('zip').is_disabled(),'clear stays in selection mode and disables ZIP')
            check(page.locator('#pg-grid .pg-item.pg-selected').count()==0,'clear actually deselects cards')
            page.locator('#pg-grid .pg-item').first.click();check(page.locator('#pg-grid .pg-item.pg-selected').count()==1 and btn('zip').is_enabled(),'card selection after clear')
            page.locator('#pg-grid .pg-item').first.click();check(roster()[0]=='done' and btn('zip').is_disabled(),'last item removal stays editing')
            btn('visible').click();check(page.locator('#pg-grid .pg-item.pg-selected').count()==2,'select matching media')
            btn('done').click();check(roster()[0]=='gallery' and page.locator('#pg-grid .pg-item.pg-selected').count()==2,'done preserves selection')
            btn('downloads').click();page.locator('#pg-mf-export-urls').click();check(page.evaluate('window.__exports.includes("lpsg_gallery_urls.txt")'),'URL export remains actionable')
            page.locator('#pg-mf-downloads-close').click();check(page.evaluate('document.activeElement.dataset.mf')=='downloads','download focus restored')
            btn('select').click();btn('more').click();page.locator('#pg-more-focus-search').click();check(page.locator('#pg-mf-search').is_visible() and page.locator('#pg-gallery-more-sheet').is_hidden(),'search reachable while editing, More closed')
            page.locator('#pg-mf-show-results').click();check(page.evaluate('document.activeElement.dataset.mf')=='more','selection-mode search restores visible focus')
            btn('done').click()
            messages=[];page.on('dialog',lambda d:(messages.append(d.message),d.dismiss()))
            btn('zip').click();check(any('zip.js failed to load' in msg for msg in messages),'ZIP reaches existing handler, missing dependency surfaced')
            page.locator('#pg-grid .pg-item').first.click();check(page.locator('#pg-lightbox').evaluate("el=>el.classList.contains('active')") and dock.is_hidden(),'normal tap opens lightbox and hides dock')
            page.locator('#pg-grid-view').click();check(dock.is_visible(),'return from lightbox restores dock')
        else:
            check(dock.is_hidden() and sticky.is_visible(),'desktop sticky controls preserved')
            check(page.locator('#pg-sticky-zip').is_enabled(),'desktop ZIP preserved')
        page.locator('.pg-close').click();page.locator('#pg-container').wait_for(state='detached');check(not errors,'no page errors: '+repr(errors));page.close()
    browser.close()
print(f'{checks} assembled dock checks passed')
