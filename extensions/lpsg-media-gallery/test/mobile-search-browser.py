"""Offline browser regression for X05; synthetic media and locally assembled content only."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

SCRIPT = Path(__file__).resolve().parents[1] / '.cache/content.js'
N = 480
HTML = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body><article class="message message--post" data-content="post-456">' + ''.join(f'<a class="bbImageWrapper" href="https://fixture.test/asset-{i:04}.jpg"><img loading="lazy" width="240" height="180" class="bbImage" src="https://fixture.test/asset-{i:04}.jpg"></a>' for i in range(N)) + '</article></body>'
checks = 0

def check(ok, message):
    global checks
    assert ok, message
    checks += 1
    print('PASS', message, flush=True)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM', '/usr/bin/chromium'), headless=True, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True)
    page.set_default_timeout(6000)
    errors=[]; page.on('pageerror', lambda e:errors.append(str(e)))
    page.route('**/*',lambda route:route.fulfill(status=404,body=''))
    page.set_content(HTML)
    page.evaluate('''() => {const NativeURL=window.URL; window.URL=class extends NativeURL {constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});}''')
    page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
    page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
    page.add_script_tag(content=SCRIPT.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')))
    page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click()
    page.wait_for_function(f"document.querySelector('#pg-count-all').textContent==='{N}' && document.querySelector('.pg-virtual-row .pg-item')")
    dock=page.locator('#pg-mf-nav'); cards=page.locator('#pg-grid .pg-item'); grid=page.locator('#pg-grid')
    btn=lambda name:dock.locator(f'[data-mf={name}]')
    count=lambda:btn('done').get_attribute('aria-label')
    def open_search():
        if btn('search').is_visible(): btn('search').click()
        else: btn('more').click(); page.locator('#pg-more-focus-search').click()
    def close_search(): page.locator('#pg-mf-show-results').click()
    open_search()
    page.evaluate('''() => {window.__pageOption=document.querySelector('#pg-mf-page option:last-child');const q=document.querySelector('#pg-mf-query');for(const v of ['asset-','asset-04','asset-047','asset-0479']){q.value=v;q.dispatchEvent(new Event('input',{bubbles:true}));}window.__debouncing=document.querySelector('#pg-mf-result-count').textContent;}''')
    check(page.evaluate('window.__debouncing')=='Updating results…','rapid typing reports pending results synchronously')
    page.wait_for_function("document.querySelector('#pg-mf-result-count').textContent==='1 matching items'")
    check(page.evaluate("document.querySelector('#pg-mf-page option:last-child')===window.__pageOption"),'page options retain identity during search')
    close_search();check(cards.count()==1,'debounced result is exact')
    btn('select').click();btn('clear').click()
    open_search();page.locator('#pg-mf-query').fill('asset-000');close_search();btn('visible').click()
    check(count()=='Done editing, 10 selected','immediate bulk select uses current query')
    open_search();page.locator('#pg-mf-query').fill('asset-0479');close_search();btn('visible').click()
    check(count()=='Done editing, 11 selected','bulk select preserves selected items outside current results')
    open_search();page.locator('#pg-mf-selected-only').check();page.locator('#pg-mf-group-by-page').check()
    check(page.locator('#pg-more-selected-only').is_checked() and page.locator('#pg-more-group-by-page').is_checked(),'mobile and More filter controls stay synchronized')
    page.locator('#pg-mf-query').fill('no matching synthetic asset');page.wait_for_function("document.querySelector('#pg-mf-result-count').textContent==='0 matching items'")
    check(grid.locator('.pg-empty-state').count()==1,'zero-result filter has correct empty view')
    page.locator('#pg-mf-clear-filter').click()
    check(not page.locator('#pg-mf-selected-only').is_checked() and not page.locator('#pg-mf-group-by-page').is_checked(),'clear resets selected-only and grouping')
    check(page.locator('#pg-mf-result-count').text_content()==f'{N} matching items','clear restores complete result count')
    close_search();check(count()=='Done editing, 11 selected','clearing filters never clears selection')
    btn('clear').click();check(count()=='Done editing, 0 selected','clear selection stays editing')
    page.wait_for_function("document.querySelectorAll('#pg-grid .pg-item').length>=2")
    # Use real Chromium input dispatch rather than synthetic DOM pointer events.
    # Move along the first row, avoiding card controls and the status overlay.
    a,b=cards.nth(0).bounding_box(),cards.nth(1).bounding_box()
    assert abs(a['y']-b['y'])<2, 'fixture expects at least two columns'
    x1,x2=a['x']+a['width']*.5,b['x']+b['width']*.5
    y=a['y']+a['height']*.32
    cdp=page.context.new_cdp_session(page)
    def drag(x0,y0,x,y,cancel=False):
        cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x0,'y':y0}]})
        for step in range(1,9):
            cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x0+(x-x0)*step/8,'y':y0+(y-y0)*step/8}]})
        cdp.send('Input.dispatchTouchEvent',{'type':'touchCancel' if cancel else 'touchEnd','touchPoints':[]})
        page.wait_for_timeout(150)
    check(cards.nth(0).evaluate("e=>getComputedStyle(e).touchAction.includes('pan-y')"),'selection allows native vertical scrolling')
    drag(x1,y,x2,y)
    check(count()=='Done editing, 2 selected','real horizontal drag selects anchor and crossed card')
    drag(x2,y,x1,y)
    check(count()=='Done editing, 0 selected','reverse drag deselects selected cards')
    drag(x1,y,x2,y,True)
    check(count()=='Done editing, 2 selected','cancelled drag retains completed edits without phantom click')
    page.touchscreen.tap(x1,y);page.wait_for_timeout(100)
    check(count()=='Done editing, 1 selected','next intentional tap is not suppressed after cancellation')
    drag(x2,y+100,x2,y-100)
    check(count()=='Done editing, 1 selected','vertical drag does not modify selection')
    page.locator('.pg-close').click();page.locator('#pg-container').wait_for(state='detached')
    check(not errors,'no uncaught browser errors: '+repr(errors))
    browser.close()
print(f'{checks} assembled search and selection checks passed')
