"""Offline Chromium accessibility checks using exact packaged gallery scripts.
The historical launcher is injected only as a test fixture; no live site or installed Firefox claim.
"""
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import sync_playwright
import os
ROOT=Path(__file__).resolve().parents[1]
with ZipFile(ROOT/'dist/lpsg-media-gallery-7.0.1.xpi') as z:
    app=z.read('content.js').decode()
    helper=z.read('scripts/gallery-a11y.js').decode()
    css=z.read('gallery.css').decode()
marker='// No website-owned overlay or userscript runtime fallback in production.'
assert app.count(marker)==1
app=app.replace(marker,(ROOT/'test/fixtures/legacy-launcher.js').read_text()+'\nif (!extensionAPI && !galleryContext) init();')
HTML='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><article class="message message--post" data-content="post-123">'+''.join(f'<a class="bbImageWrapper" href="https://fixture.test/item-{i}.jpg"><img class="bbImage" width="240" height="180" src="https://fixture.test/item-{i}.jpg"></a>' for i in range(8))+'</article>'
SVG='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="navy"/></svg>'
checks=0
def check(ok,label):
    global checks
    assert ok,label
    checks+=1
    print('PASS',label,flush=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    for w,h,touch in [(320,568,True),(844,390,True),(1024,768,True),(390,844,False),(1280,800,False)]:
        page=browser.new_page(viewport={'width':w,'height':h},is_mobile=touch,has_touch=touch,reduced_motion='reduce')
        errors=[]; page.on('pageerror',lambda err:errors.append(str(err))); page.set_default_timeout(5000)
        page.route('**/*',lambda r:r.fulfill(status=200,content_type='image/svg+xml',body=SVG))
        page.set_content(HTML)
        page.evaluate('''()=>{const U=window.URL;window.URL=class extends U{constructor(v,b){super(v,b==='null'?'https://fixture.test/':b)}};const data=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},configurable:true});}''')
        page.add_style_tag(content=css);page.add_script_tag(content=helper);page.add_script_tag(content=app)
        page.locator('.pg-floating-launcher').click();page.locator('#pg-tools-menu [data-action="open"]').click()
        page.locator('#pg-container.pg-visible').wait_for();page.wait_for_function("document.querySelector('#pg-grid .pg-item') !== null")
        root=page.locator('#pg-container');card=page.locator('#pg-grid .pg-item').first
        mobile=root.evaluate("e=>e.classList.contains('pg-mobile-profile')")
        check(mobile==(touch or w<=700),f'{w}x{h}: device profile')
        check(page.locator('#pg-lightbox').evaluate("e=>e.inert && e.getAttribute('aria-hidden')==='true'"),'closed lightbox unavailable to keyboard and accessibility tree')
        check(page.locator('.pg-filter-btn[data-filter=all]').get_attribute('aria-pressed')=='true','active filter exposed')
        check(card.get_attribute('aria-label').endswith('Selected'),'initial selection exposed')
        check(root.evaluate("e=>getComputedStyle(e).transitionDuration==='0s'"),'reduced-motion preference honored')
        if mobile:
            check(card.locator('.pg-select-wrap').evaluate('e=>e.inert'),'invisible selection controls excluded from keyboard')
            search=page.locator('#pg-mf-nav [data-mf=search]');search.click()
            check(search.get_attribute('aria-expanded')=='true','search trigger expanded state')
            check(page.locator('.pg-gallery-scroll').evaluate('e=>e.inert'),'gallery isolated while search dialog open')
            check(page.locator('#pg-mf-search').bounding_box()['width']<=680.1,'search sheet fits phone/tablet viewport')
            page.locator('[data-mf-close=search]').focus();page.keyboard.press('Shift+Tab')
            check(page.evaluate("document.activeElement.id==='pg-mf-show-results'"),'backward tab wraps to last enabled control')
            page.keyboard.press('Tab');check(page.evaluate("document.activeElement.dataset.mfClose==='search'"),'forward tab wraps to first enabled control')
            # Browser modifier keys must not trigger destructive gallery shortcuts.
            page.keyboard.press('Control+n');check(page.locator('#pg-mf-nav [data-mf=zip]').is_enabled(),'modified keyboard shortcut does not clear selection')
            page.keyboard.press('Escape');check(search.get_attribute('aria-expanded')=='false' and page.evaluate("document.activeElement.dataset.mf==='search'"),'Escape returns focus to search trigger')
            check(not page.locator('.pg-gallery-scroll').evaluate('e=>e.inert'),'closed modal restores gallery interactivity')
            page.locator('#pg-mf-nav [data-mf=select]').click();page.locator('#pg-mf-nav [data-mf=clear]').click()
            check(not card.locator('.pg-select-wrap').evaluate('e=>e.inert'),'selection mode makes checkboxes available')
            card.focus();page.keyboard.press('Space');check(card.get_attribute('aria-label').endswith('Selected'),'space selects focused card in selection mode')
            page.keyboard.press('Enter');check(card.get_attribute('aria-label').endswith('Not selected') and not page.locator('#pg-lightbox').evaluate("e=>e.classList.contains('active')"),'enter clears focused card without opening lightbox')
            page.locator('#pg-mf-nav [data-mf=done]').click()
            if not touch and w<=700:
                search.click();page.set_viewport_size({'width':1280,'height':800});page.wait_for_function("!document.getElementById('pg-container').classList.contains('pg-mobile-profile')")
                check(page.locator('#pg-mf-search').is_hidden() and not page.locator('.pg-gallery-scroll').evaluate('e=>e.inert'),'mobile-to-desktop rotation closes unavailable search dialog')
        more=page.locator('#pg-desktop-more' if not root.evaluate("e=>e.classList.contains('pg-mobile-profile')") else '#pg-gallery-more')
        more.click();page.locator('#pg-gallery-more-close').focus();page.keyboard.press('Shift+Tab')
        check(page.evaluate("document.activeElement.closest('#pg-gallery-more-sheet')!==null"),'More keyboard focus cannot escape dialog')
        page.keyboard.press('Escape');check(page.locator('#pg-gallery-more-sheet').is_hidden(),'Escape closes More')
        card.focus();page.keyboard.press('Enter');page.wait_for_function("document.querySelector('#pg-lightbox').classList.contains('active')")
        check(page.locator('#pg-lightbox').get_attribute('role')=='dialog' and page.locator('#pg-lightbox').get_attribute('aria-hidden')=='false','active viewer has modal semantics')
        check(page.locator('.pg-gallery-scroll').evaluate('e=>e.inert'),'lightbox isolates grid controls')
        check(page.evaluate("document.activeElement.id==='pg-grid-view'"),'keyboard entry focuses return control')
        page.keyboard.press('i');check(page.locator('.pg-lb-controls').evaluate('e=>e.inert'),'hidden viewer controls removed from keyboard order')
        page.keyboard.press('Tab');check(not page.locator('.pg-lb-controls').evaluate('e=>e.inert'),'Tab restores hidden viewer controls')
        page.keyboard.press('Escape');check(page.evaluate("document.activeElement.closest('.pg-item')!==null"),'closing lightbox restores media card focus')
        check(not errors,'no JavaScript errors: '+repr(errors));page.close()
    browser.close()
print(f'{checks} X09 accessibility browser checks passed')
