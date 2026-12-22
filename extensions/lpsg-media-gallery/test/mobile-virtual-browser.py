"""Synthetic, offline large-gallery behavior on the exact assembled extension content script."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os

SCRIPT = Path(__file__).resolve().parents[1] / '.cache/content.js'
N = 2400
HTML = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body><article class="message message--post" data-content="post-456">' + ''.join(f'<a class="bbImageWrapper" href="https://fixture.test/asset-{i:04}.jpg"><img loading="lazy" width="240" height="180" class="bbImage" src="https://fixture.test/asset-{i:04}.jpg"></a>' for i in range(N)) + '</article></body>'
checks=0

def check(ok, msg):
    global checks
    assert ok, msg
    checks += 1
    print('PASS', msg, flush=True)

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    page.set_default_timeout(8000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda route:route.fulfill(status=404,body=''))
    page.set_content(HTML)
    page.evaluate("""() => {const NativeURL=window.URL;window.URL=class extends NativeURL{constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});Object.defineProperty(navigator,'deviceMemory',{value:2,configurable:true});}""")
    page.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
    page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
    page.add_script_tag(content=SCRIPT.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')))
    page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click();page.locator('#pg-container.pg-visible').wait_for()
    page.wait_for_function(f"document.querySelector('#pg-count-all').textContent==='{N}' && document.querySelector('.pg-virtual-row .pg-item')")
    grid=page.locator('#pg-grid');scroll=page.locator('.pg-gallery-scroll');cards=grid.locator('.pg-item');dock=page.locator('#pg-mf-nav')
    def indices(): return cards.evaluate_all('(els)=>els.map(e=>Number(e.dataset.index))')
    def go(frac):
        scroll.evaluate('(el,f)=>el.scrollTop=(el.scrollHeight-el.clientHeight)*f',frac)
        page.wait_for_timeout(120)
    def visible_index(): return grid.evaluate('''el=>{const top=el.closest('.pg-gallery-scroll').getBoundingClientRect().top;return Number([...el.querySelectorAll('.pg-item')].find(c=>c.getBoundingClientRect().bottom>top)?.dataset.index)}''')
    check(0<len(indices())<=120,'initial low-memory mounted window')
    check(scroll.evaluate('e=>e.scrollHeight')>100000,'full virtual scroll extent')
    initial=indices();page.evaluate("window.__oldCard=document.querySelector('#pg-grid .pg-item');window.__oldImg=window.__oldCard.querySelector('img')")
    dock.locator('[data-mf=select]').click();dock.locator('[data-mf=clear]').click()
    cards.first.click();check(cards.first.evaluate("e=>e.classList.contains('pg-selected')"),'initial selected card')
    peaks=[]
    for frac in [.1,.25,.5,.75,.99,1]:
        go(frac);ids=indices();peaks.append(len(ids));check(0<len(ids)<=120,f'bounded window at {frac:.0%}, {len(ids)} cards');check(ids==sorted(set(ids)), 'unique ordered mounted indices')
    check(max(indices())==N-1,'final item reachable without load-more')
    check(page.evaluate('!window.__oldCard.isConnected && !window.__oldImg.hasAttribute("src")'),'evicted card and thumbnail source released')
    check(page.evaluate('window.__oldImg.onerror===null && window.__oldImg.onload===null'),'evicted image handlers released')
    last=cards.last;last.click();check(last.evaluate("e=>e.classList.contains('pg-selected')"),'last selected card independent of first')
    go(0);check(cards.first.evaluate("e=>e.classList.contains('pg-selected')"),'first selection survived eviction')
    check(dock.locator('[data-mf=done]').get_attribute('aria-label')=='Done editing, 2 selected','selection count includes unmounted item')
    dock.locator('[data-mf=visible]').click();check(dock.locator('[data-mf=done]').get_attribute('aria-label')==f'Done editing, {N} selected','select matching includes all virtualized items')
    dock.locator('[data-mf=done]').click()
    # Deep lightbox navigation and back-to-grid focus across a virtual boundary.
    go(.5);i=visible_index();page.locator(f'#pg-grid .pg-item[data-index="{i}"]').click();check(page.locator('#pg-lightbox').evaluate("e=>e.classList.contains('active')"),'deep item opens lightbox')
    page.keyboard.press('End');page.locator('#pg-grid-view').click();page.wait_for_function(f"document.activeElement.dataset.index==='{N-1}'")
    check(max(indices())==N-1,'lightbox return reveals and focuses final item')
    page.keyboard.press('Home');page.wait_for_function("document.activeElement.dataset.index==='0'");check(min(indices())==0,'keyboard Home crosses virtual boundary')
    page.keyboard.press('End');page.wait_for_function(f"document.activeElement.dataset.index==='{N-1}'");check(max(indices())==N-1,'keyboard End crosses virtual boundary')
    go(.45);before=visible_index()
    page.evaluate("""() => {const el=document.createElement('a');el.className='bbImageWrapper';el.href='https://fixture.test/asset-new.jpg';el.innerHTML='<img loading="lazy" width="240" height="180" class="bbImage" src="https://fixture.test/asset-new.jpg">';document.querySelector('article').append(el);}""")
    dock.locator('[data-mf=downloads]').click();page.locator('#pg-mf-scan-current').click();page.wait_for_function(f"document.querySelector('#pg-count-all').textContent==='{N+1}'")
    check(abs(visible_index()-before)<=2,'incremental scan retains the current scroll anchor')
    check(len(indices())<=120,'incremental scan does not grow the mounted window')
    before=visible_index();page.set_viewport_size({'width':844,'height':390});page.wait_for_timeout(300);after=visible_index()
    check(abs(before-after)<=8,f'rotation preserves nearby anchor ({before} -> {after})')
    check(len(indices())<=120,'landscape bounded window')
    dock.locator('[data-mf=more]').click();page.locator('#pg-more-card-size').select_option('large');page.wait_for_timeout(180)
    check(abs(visible_index()-after)<=8,'card size change preserves anchor')
    page.locator('#pg-more-group-by-page').check();page.locator('#pg-gallery-more-close').click();page.wait_for_timeout(150)
    check(grid.locator('.pg-page-group-heading').first.text_content()=='Page 1','group heading mounted with first group')
    dock.locator('[data-mf=search]').click();page.locator('#pg-mf-query').fill('asset-2399');page.wait_for_timeout(500);page.locator('#pg-mf-show-results').click()
    check(indices()==[0],'filter resets scroll and retains exact filtered index')
    check(cards.first.get_attribute('title').startswith('Image'),'filtered item remains a normal card')
    dock.locator('[data-mf=search]').click();page.locator('#pg-mf-query').fill('nonexistent');page.wait_for_timeout(500);page.locator('#pg-mf-show-results').click()
    check(grid.locator('.pg-empty-state').count()==1 and not grid.evaluate("e=>e.classList.contains('pg-virtual-grid')"),'empty view disposes virtual controller')
    dock.locator('[data-mf=search]').click();page.locator('#pg-mf-clear-filter').click();page.locator('#pg-mf-show-results').click();page.wait_for_function("document.querySelector('.pg-virtual-row .pg-item')")
    check(len(indices())<=120 and min(indices())==0,'clear filter restores bounded gallery')
    page.locator('.pg-close').click();page.locator('#pg-container').wait_for(state='detached');page.wait_for_timeout(300)
    check(not errors,'no runtime errors: '+repr(errors))
    print('peak mounted cards during deep traversal:',max(peaks),flush=True)
    page.close()
    # Desktop -> narrow -> desktop, no IntersectionObserver or ResizeObserver.
    small=browser.new_page(viewport={'width':1100,'height':800})
    small.set_default_timeout(5000)
    small.route('**/*',lambda route:route.fulfill(status=404,body=''))
    small.set_content(HTML.split('</article>')[0].split('<a class="bbImageWrapper"')[0]+''.join(f'<a class="bbImageWrapper" href="https://fixture.test/small-{i}.jpg"><img width="240" height="180" class="bbImage" src="https://fixture.test/small-{i}.jpg"></a>' for i in range(50))+'</article></body>')
    small.evaluate("""() => { const U=window.URL;window.URL=class extends U{constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});window.IntersectionObserver=undefined;window.ResizeObserver=undefined; }""")
    small.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/gallery.css'))
    small.add_script_tag(path=str(Path(__file__).resolve().parents[1]/'src/scripts/gallery-a11y.js'))
    small.add_script_tag(content=SCRIPT.read_text().replace('// No website-owned overlay or userscript runtime fallback in production.', ((Path(__file__).resolve().parent / 'fixtures/legacy-launcher.js').read_text() + '\nif (!extensionAPI && !galleryContext) init();')));small.locator('.pg-floating-launcher').click();small.locator('#pg-tools-menu [data-action="open"]').click();small.wait_for_function("document.querySelectorAll('#pg-grid .pg-item').length===50")
    check(not small.locator('#pg-grid').evaluate("e=>e.classList.contains('pg-virtual-grid')"),'desktop remains nonvirtualized')
    small.set_viewport_size({'width':390,'height':844});small.wait_for_function("document.querySelector('#pg-grid').classList.contains('pg-virtual-grid')")
    check(small.locator('#pg-grid .pg-item').count()<50,'desktop to mobile creates bounded virtual window')
    check(small.locator('#pg-grid .pg-lazy-img').first.get_attribute('src') is not None,'no IntersectionObserver fallback supplies lazy image source')
    small.locator('.pg-gallery-scroll').evaluate('e=>e.scrollTop=e.scrollHeight');small.wait_for_function("!!document.querySelector('#pg-grid .pg-item[data-index=\"49\"]')")
    check(small.locator('#pg-grid .pg-item[data-index="49"]').count()==1,'scroll works without resize or intersection observers')
    small.set_viewport_size({'width':1100,'height':800});small.wait_for_function("!document.querySelector('#pg-grid').classList.contains('pg-virtual-grid') && document.querySelectorAll('#pg-grid .pg-item').length===50")
    check(small.locator('.pg-gallery-scroll').get_attribute('tabindex') is None,'desktop transition restores original scroll attributes')
    small.locator('.pg-close').click();small.locator('#pg-container').wait_for(state='detached');small.close();browser.close()
print(f'{checks} assembled virtual gallery checks passed')
