"""Exercise packaged XPI scripts in two synthetic Chromium documents with mocked Firefox APIs.

No live site traffic or installed-addon/Firefox claim. All source pages and media
are synthetic. The bridge host constant is substituted for a reserved fixture hostname.
Documents are synthetic about:blank DOMs with lexical fixture locations and
mock fetch/extension APIs; the actual packaged application and ZIP code runs.
"""
import asyncio
import base64
import json
import os
import io
import hashlib
import re
from pathlib import Path
import zipfile
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / 'dist/lpsg-media-gallery-7.0.2.xpi'
SITE = 'https://site.fixture.test'
THREAD = SITE + '/threads/fixture.123/'
GALLERY = 'https://extension.fixture.test/gallery.html'
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8V4AAAAASUVORK5CYII=')


def html(count, start=0, pagination=False):
    media = ''.join(f'<a class="bbImageWrapper" href="{SITE}/attachments/asset-{i:04}.png"><img loading="lazy" width="240" height="180" class="bbImage" src="{SITE}/attachments/asset-{i:04}.png"></a>' for i in range(start, start + count))
    pages = f'<nav class="pageNav"><a href="{THREAD}page-2">2</a></nav>' if pagination else ''
    return f'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic gallery thread</title><body>{pages}<article class="message message--post" data-content="post-456">{media}</article></body>'


async def main():
    with zipfile.ZipFile(PACKAGE) as z:
        members = {name: z.read(name) for name in z.namelist()}
    bridge = members['scripts/gallery-bridge.js']
    assert bridge.count(b"const HOST = 'www.lpsg.com';") == 1
    members['scripts/gallery-bridge.js'] = bridge.replace(b"const HOST = 'www.lpsg.com';", b"const HOST = 'site.fixture.test';")
    manifest = json.loads(members['manifest.json'])
    checks = 0
    def check(ok, label):
        nonlocal checks
        assert ok, label
        checks += 1
        print('PASS', label, flush=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
        ctx = await browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,accept_downloads=True)
        errors, calls, gallery_tasks = [], [], []
        tabs, urls = {}, {}
        stores = {'local': {}, 'session': {}}
        storage_fault = False
        async def storage_call(area, op, arg):
            store = stores[area]
            if op == 'get':
                return {key: store[key] for key in (arg if isinstance(arg, list) else [arg]) if key in store}
            if op == 'set':
                if area == 'local' and storage_fault: raise RuntimeError('synthetic quota refusal')
                store.update(arg)
            elif op == 'remove':
                for key in (arg if isinstance(arg, list) else [arg]): store.pop(key, None)
        storage_js = """()=>{const area=name=>({get:keys=>__storage(name,'get',keys),set:data=>__storage(name,'set',data),remove:keys=>__storage(name,'remove',keys)});window.browser.storage={local:area('local'),session:area('session')};}"""
        def monitor(page):
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.set_default_timeout(10000)
        # No external navigation or request; the harness serves only synthetic bytes.
        await ctx.route('**/*',lambda r:r.abort())
        bg = await ctx.new_page(); monitor(bg)
        source = await ctx.new_page(); monitor(source); tabs[2]=source
        async def send_source(tab_id,message,options):
            calls.append(('source',message['action'],tab_id,message['payload']))
            target=tabs.get(tab_id)
            if target is None or target.is_closed(): raise RuntimeError('source closed')
            return await target.evaluate('([message,sender])=>window.__receiver(message,sender)',[message,{'id':'fixture-addon','url':'https://extension.fixture.test/_generated_background_page.html'}])
        async def contexts(filter):
            return [{'tabId':id,'documentUrl':urls[id],'frameId':0,'contextType':'TAB'} for id,pg in tabs.items() if not pg.is_closed() and urls.get(id) in filter.get('documentUrls',[])]
        async def send_background(tab_id, msg):
            pg=tabs[tab_id]
            url=urls[tab_id]
            tab={'id':tab_id}
            if url.startswith(SITE): tab['url']=url
            return await bg.evaluate('([message,sender])=>window.__receiver(message,sender)',[msg,{'id':'fixture-addon','frameId':0,'url':url,'tab':tab}])
        async def init_tab(pg,id,url,markup):
            monitor(pg); urls[id]=url
            async def relay(msg): return await send_background(id,msg)
            await pg.expose_function('__sendBackground',relay)
            await pg.expose_function('__storage',storage_call)
            await pg.set_content(markup)
            await pg.evaluate("""([url,png,page2])=>{
                window.__fixtureLocation = new URL(url);
                const store=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},configurable:true});
                Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
                window.browser={runtime:{id:'fixture-addon',getURL:n=>'https://extension.fixture.test/'+n,onMessage:{addListener(fn){window.__receiver=fn}},sendMessage:m=>window.__sendBackground(m)}};
                const bytes=Uint8Array.from(atob(png),x=>x.charCodeAt(0));
                window.fetch=async (url,options)=>{
                    if(options?.signal?.aborted)throw new DOMException('Aborted','AbortError');
                    if(String(url).startsWith('https://site.fixture.test/attachments/'))return new Response(bytes,{status:200,headers:{'Content-Type':'image/png','Content-Length':String(bytes.length)}});
                    if(String(url).endsWith('/page-2'))return new Response(page2,{status:200,headers:{'Content-Type':'text/html'}});
                    return new Response('',{status:404});
                };
                const blobs=new Map();const create=URL.createObjectURL.bind(URL);URL.createObjectURL=b=>{const u=create(b);blobs.set(u,b);return u};
                const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download&&blobs.has(this.href)){window.__savedZip={name:this.download,blob:blobs.get(this.href)};return;}return click.call(this);};
            }""",[url,base64.b64encode(PNG).decode(),html(3,300)])
            await pg.evaluate(storage_js)
        async def load_script(pg,path):
            # Only fixture location is lexically supplied; no external navigation.
            source=members[path].decode()
            await pg.add_script_tag(content='(function(location){\n'+source+'\n})(window.__fixtureLocation);')
        async def load_gallery(pg,id,url):
            markup=members['gallery.html'].decode()
            scripts=re.findall(r'<script src="([^"]+)"></script>',markup)
            assert scripts==['scripts/protocol-v2.js','scripts/gallery-bridge.js','scripts/storage.js','scripts/zip.min.js','gallery-context.js','scripts/gallery-a11y.js','content.js']
            markup=re.sub(r'<script src="[^"]+"></script>','',markup)
            markup=markup.replace('<link rel="stylesheet" href="gallery.css">','')
            await init_tab(pg,id,url,markup)
            await pg.add_style_tag(content=members['gallery.css'].decode())
            for path in scripts: await load_script(pg,path)
        async def create_tab(info):
            id=9+len(gallery_tasks)
            pg=await ctx.new_page();tabs[id]=pg
            calls.append(('create',id,info['url']))
            task=asyncio.create_task(load_gallery(pg,id,info['url']))
            gallery_tasks.append(task)
            return {'id':id}
        async def update_tab(id,info):
            calls.append(('update',id,info));return {'id':id}
        async def remove_tab(id):
            calls.append(('remove',id));return None
        await bg.expose_function('__storage',storage_call)
        await bg.expose_function('__sendSource',send_source)
        await bg.expose_function('__contexts',contexts)
        await bg.expose_function('__createTab',create_tab)
        await bg.expose_function('__updateTab',update_tab)
        await bg.expose_function('__removeTab',remove_tab)
        await bg.evaluate('''()=>{window.browser={runtime:{id:'fixture-addon',getURL:n=>'https://extension.fixture.test/'+n,onMessage:{addListener(fn){window.__receiver=fn}},getContexts:f=>__contexts(f)},tabs:{onRemoved:{addListener(fn){window.__removed=fn}},sendMessage:(...a)=>__sendSource(...a),create:i=>__createTab(i),update:(...a)=>__updateTab(...a),remove:i=>__removeTab(i)},browserAction:{onClicked:{addListener(fn){window.__toolbar=fn}},async setTitle(info){window.__title=info.title}}}}''')
        await bg.evaluate(storage_js)
        for path in manifest['background']['scripts']:
            await bg.add_script_tag(content=members[path].decode())
        await init_tab(source,2,THREAD,html(300,pagination=True))
        legacy_id = 'image:'+SITE+'/attachments/asset-0000.png'
        hashed = 'm:'+hashlib.sha256(legacy_id.encode()).hexdigest()
        await source.evaluate("""([id])=>{localStorage.setItem('pg_mf_data_saver','true');localStorage.setItem('pg_mf_favorites_thread:123',JSON.stringify([id]));localStorage.setItem('pg_mf_selection_thread:123',JSON.stringify([id]));localStorage.setItem('pg_mf_pending-zip_thread:123',JSON.stringify({status:'complete',confirmedIds:[id]}));}""",[legacy_id])
        for path in manifest['content_scripts'][0]['js']:
            await load_script(source,path)
        await source.locator('.pg-floating-launcher').wait_for()
        check(await source.locator('.pg-floating-launcher').count()==1,'packaged content installs one direct website launcher')
        check(await source.locator('#pg-container').count()==0,'no website gallery overlay')
        check(await source.locator('#pg-tools-menu').count()==0,'no legacy website tools menu')
        await source.locator('.pg-floating-launcher').click()
        await bg.wait_for_function('window.__receiver!==undefined')
        for _ in range(100):
            if 9 in tabs: break
            await asyncio.sleep(.05)
        check(9 in tabs,'website entry creates a separate extension-owned tab')
        await gallery_tasks[0]
        viewer=tabs[9]
        await viewer.locator('#pg-container.pg-visible').wait_for()
        check(urls[9].startswith(GALLERY+'#2:'),'gallery URL contains only a document binding')
        check(THREAD not in urls[9],'source URL absent from gallery address')
        await viewer.wait_for_function("document.querySelector('#pg-count-all')?.textContent==='303'")
        check(await viewer.locator('#pg-count-all').inner_text()=='303','current and additional thread page metadata displayed')
        await viewer.wait_for_function("!document.querySelector('#pg-container').classList.contains('pg-has-job')")
        # Change only the fixture's visibility property; actual package code owns polling.
        await viewer.evaluate('''()=>{window.__idleWrites=0;const observer=new MutationObserver(records=>window.__idleWrites+=records.length);observer.observe(document.getElementById('pg-progress-text'),{childList:true,characterData:true,subtree:true});Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));}''')
        await asyncio.sleep(.2)
        snapshot_count=lambda:sum(c[0]=='source' and c[1]=='LPSG_SOURCE_SNAPSHOT' for c in calls)
        before=snapshot_count()
        await asyncio.sleep(4.5)
        check(snapshot_count()==before,'hidden gallery stops idle source polling')
        await viewer.evaluate('''()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'));}''')
        for _ in range(50):
            if snapshot_count()>before:break
            await asyncio.sleep(.05)
        check(snapshot_count()==before+1,'visible gallery refreshes promptly and coalesces relay')
        await asyncio.sleep(.25)
        check(await viewer.evaluate('window.__idleWrites')==0,'unchanged snapshot does not rewrite scan progress')
        check(stores['local']['lpsg:v1:pg_mf_data_saver']=='true','legacy Data Saver migrated')
        check(json.loads(stores['local']['lpsg:v1:pg_mf_favorites_thread:123'])==[hashed],'legacy favorite migrated as digest')
        check('lpsg:v1:pg_mf_pending-zip_thread:123' not in stores['local'],'untrusted website checkpoint not imported')
        check('https://' not in json.dumps(stores['local']),'no raw URLs in extension preference/recovery store')
        await viewer.locator('#pg-mf-nav [data-mf=search]').click()
        await viewer.locator('#pg-mf-favorites').click()
        await viewer.locator('#pg-mf-show-results').click()
        check(await viewer.locator('#pg-grid .pg-item').count()==1,'migrated favorite resolves to actual gallery media')
        await viewer.locator('#pg-mf-nav [data-mf=search]').click()
        await viewer.locator('#pg-mf-favorites').click()
        await viewer.locator('#pg-mf-show-results').click()
        check(await source.locator('#pg-container').count()==0,'source scan creates no website overlay')
        batches=[c for c in calls if c[0]=='source' and c[1]=='LPSG_SOURCE_SNAPSHOT']
        check(any(c[3]['offset']==128 for c in batches) and any(c[3]['offset']==256 for c in batches),'bounded snapshot pages traversed')
        check(await viewer.locator('#pg-grid .pg-item').count()<100,'virtualized cards remain bounded after handoff')
        await bg.evaluate('()=>__toolbar({id:2,url:'+json.dumps(THREAD)+'})')
        check(len([c for c in calls if c[0]=='create'])==1 and any(c[:2]==('update',9) for c in calls),'toolbar focuses existing exact gallery context')
        # Synthetic incremental DOM mutation is delivered through the same source document.
        await source.evaluate('''()=>{const a=document.createElement('a');a.className='bbImageWrapper';a.href='https://site.fixture.test/attachments/asset-0303.png';a.innerHTML='<img width="240" height="180" class="bbImage" loading="lazy" src="https://site.fixture.test/attachments/asset-0303.png">';document.querySelector('article').appendChild(a)}''')
        await viewer.wait_for_function("document.querySelector('#pg-count-all')?.textContent==='304'")
        check(await viewer.locator('#pg-count-all').inner_text()=='304','incremental source mutation reaches gallery')
        await viewer.locator('#pg-mf-nav [data-mf=search]').click()
        check(await viewer.locator('#pg-mf-search').is_visible(),'mobile search remains reachable')
        await viewer.locator('#pg-mf-show-results').click()
        await viewer.locator('#pg-mf-nav [data-mf=select]').click()
        await viewer.locator('#pg-mf-nav [data-mf=clear]').click()
        await viewer.locator('#pg-grid .pg-item').first.click()
        await viewer.locator('#pg-mf-nav [data-mf=done]').click()
        check(await viewer.locator('#pg-mf-nav [data-mf=zip]').is_enabled(),'one selected item enables ZIP')
        await viewer.locator('#pg-mf-nav [data-mf=downloads]').click()
        check(await viewer.locator('#pg-mf-data-saver').is_checked(),'migrated preference controls gallery')
        # Modern Firefox Android has no downloads API. Exercise the actual packaged fallback.
        queue_key = 'lpsg:v1:download-queue'
        await viewer.wait_for_function("document.getElementById('pg-mf-queue-status')?.textContent.includes('tracking unavailable')")
        check(await viewer.locator('#pg-mf-queue-selected').is_enabled(),'manual file queue reachable without native downloads API')
        await viewer.locator('#pg-mf-queue-selected').click()
        await viewer.wait_for_function("document.querySelector('#pg-mf-queue-jobs [data-queue-action=attempt]') !== null")
        queue_job=stores['local'][queue_key]['jobs'][0]
        check(queue_job['status']=='manual' and queue_job['downloadId'] is None,'queued file is durable but not reported saved')
        check('https://' not in json.dumps(stores['local'][queue_key]),'file queue stores no raw URL')
        await viewer.locator('#pg-mf-queue-selected').click()
        await viewer.wait_for_function("!document.getElementById('pg-mf-queue-selected').disabled")
        check(len(stores['local'][queue_key]['jobs'])==1,'repeated enqueue deduplicates by stable media identity')
        link=viewer.locator('#pg-mf-queue-jobs [data-queue-action=attempt]')
        check((await link.get_attribute('href')).startswith(SITE+'/attachments/') and (await link.get_attribute('download')).startswith('lpsg_media_'),'manual save anchor matches current discovered item')
        # Suppress actual external navigation in this fixture, not the production click handler.
        await viewer.evaluate("document.addEventListener('click',event=>{if(event.target.closest('[data-queue-action=attempt]'))event.preventDefault()})")
        await link.click()
        await viewer.wait_for_function("document.querySelector('#pg-mf-queue-jobs [data-queue-action=confirm]') !== null")
        check(stores['local'][queue_key]['jobs'][0]['status']=='attempted','manual click records an attempt, not completion')
        await viewer.locator('#pg-mf-queue-jobs [data-queue-action=confirm]').click()
        check(stores['local'][queue_key]['jobs'][0]['status']=='attempted','declined confirmation leaves attempt unconfirmed')
        await viewer.locator('#pg-mf-data-saver').uncheck()
        await viewer.locator('#pg-mf-save-selection').click()
        await viewer.wait_for_function("document.getElementById('pg-toast-mf-selection')?.textContent.includes('Saved 1')")
        check(stores['local']['lpsg:v1:pg_mf_data_saver']=='false','settings saved via broker')
        check(len(json.loads(stores['local']['lpsg:v1:pg_mf_selection_thread:123']))==1,'selection acknowledged after storage commit')
        await viewer.locator('#pg-mf-downloads-close').click()
        await viewer.locator('#pg-mf-nav [data-mf=zip]').click()
        try:
            await viewer.wait_for_function('window.__savedZip?.blob',timeout=10000)
        except Exception:
            print('ZIP status:',stores['local'].get('lpsg:v1:pg_zip_job_summary_v1_thread:123'),flush=True)
            print('Page errors:',errors,flush=True)
            await viewer.evaluate("document.getElementById('pg-debug-toggle').click()")
            print('Debug:',await viewer.locator('#pg-debug-log').inner_text(),flush=True)
            raise
        saved=await viewer.evaluate("""async()=>({name:__savedZip.name,base64:btoa(String.fromCharCode(...new Uint8Array(await __savedZip.blob.arrayBuffer())))})""")
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(saved['base64']))) as archive:
            entries=archive.namelist();assert 'manifest.json' in entries
            media=[n for n in entries if n!='manifest.json']
            check(len(media)==1 and archive.read(media[0])==PNG and archive.testzip() is None,'real packaged zip.js produces readable selected-media ZIP with exact bytes')
        check(saved['name'].startswith('Synthetic gallery thread'),'archive uses source title, not generic extension title')
        for _ in range(100):
            job = json.loads(stores['local'].get('lpsg:v1:pg_mf_pending-zip_thread:123','{}'))
            if job.get('status')=='completed': break
            await asyncio.sleep(.05)
        check(job.get('status')=='completed' and len(job['deliveredIds'])==1 and not job['confirmedIds'],'real ZIP checkpoint persisted without inventing OS confirmation')
        check('https://' not in json.dumps(stores['local']),'recovery store contains no raw URLs after ZIP')
        check(await source.evaluate("localStorage.getItem('pg_mf_data_saver')")=='true','extension write leaves original site settings unchanged')
        await viewer.locator('#pg-grid .pg-item').first.click()
        check(await viewer.locator('#pg-lightbox').evaluate("el=>el.classList.contains('active')"),'mobile lightbox opens in extension page')
        await viewer.locator('#pg-download-current').click()
        await viewer.locator('#pg-mf-downloads').wait_for(state='visible')
        check(not await viewer.locator('#pg-lightbox').evaluate("el=>el.classList.contains('active')"),'lightbox file action returns to the manual queue')
        check(len(stores['local'][queue_key]['jobs'])==1,'lightbox and selection routes share one deduplicated queue')
        await viewer.locator('#pg-mf-downloads-close').click()
        # Normal close flushes writes; a new gallery reads canonical extension data, not site defaults.
        await viewer.locator('.pg-close').click()
        for _ in range(100):
            if ('remove',9) in calls: break
            await asyncio.sleep(.05)
        check(('remove',9) in calls,'normal close flushes before removing gallery')
        await viewer.close()
        await source.locator('.pg-floating-launcher').click()
        for _ in range(100):
            if len(gallery_tasks)==2: break
            await asyncio.sleep(.05)
        await gallery_tasks[1]
        viewer=tabs[10];await viewer.locator('#pg-container.pg-visible').wait_for()
        await viewer.wait_for_function("document.querySelector('#pg-count-all')?.textContent==='304'")
        await viewer.locator('#pg-mf-nav [data-mf=downloads]').click()
        check(not await viewer.locator('#pg-mf-data-saver').is_checked(),'canonical preference survives reopen and wins over old website setting')
        check('completed:' in await viewer.locator('#pg-mf-job-text').inner_text(),'ZIP recovery survives reopen')
        await viewer.wait_for_function("document.querySelector('#pg-mf-queue-jobs [data-queue-action=confirm]') !== null")
        check(stores['local'][queue_key]['jobs'][0]['status']=='attempted','file queue survives gallery close and reopen')
        viewer.once('dialog',lambda d:d.accept())
        await viewer.locator('#pg-mf-queue-jobs [data-queue-action=confirm]').click()
        await viewer.wait_for_function("document.querySelector('#pg-mf-queue-jobs')?.textContent.includes('User confirmed saved')")
        check(stores['local'][queue_key]['jobs'][0]['status']=='confirmed','explicit confirmation is persisted separately from browser completion')
        await viewer.locator('#pg-mf-restore-selection').click()
        check(await viewer.locator('#pg-grid .pg-item.pg-selected').count()==1,'saved selection survives reopen')
        if os.environ.get('LPSG_TEST_ZIP_RECOVERY') == '1':
            key='lpsg:v1:pg_mf_pending-zip_thread:123'
            async def wait_job(predicate):
                for _ in range(400):
                    record=json.loads(stores['local'].get(key,'{}'))
                    if predicate(record): return record
                    await asyncio.sleep(.05)
                raise AssertionError('ZIP checkpoint did not reach expected state: '+str(record.get('status')))
            viewer.once('dialog',lambda d:d.accept())
            await viewer.locator('#pg-mf-parts [data-mf-confirm]').first.click()
            await wait_job(lambda job:len(job.get('confirmedIds',[]))==1)
            await viewer.locator('#pg-mf-parts [data-mf-confirm]').wait_for(state='detached')
            await viewer.locator('#pg-mf-downloads-close').focus()
            await viewer.keyboard.press('Escape')
            await viewer.locator('#pg-mf-downloads').wait_for(state='hidden')
            if await viewer.locator('#pg-mf-nav [data-mf=select]').is_visible():
                await viewer.locator('#pg-mf-nav [data-mf=select]').click()
            await viewer.locator('#pg-mf-nav [data-mf=visible]').click()
            await viewer.locator('#pg-mf-nav [data-mf=done]').click()
            await viewer.locator('#pg-gallery-more').click()
            check(await viewer.locator('#pg-more-zip-part-size').input_value()=='0','default has no archive byte splitting')
            await viewer.locator('#pg-more-zip-grouping').select_option('page')
            await viewer.locator('#pg-gallery-more-close').click()
            await viewer.evaluate('window.__savedZip=null')
            await viewer.locator('#pg-mf-nav [data-mf=zip]').click()
            first=await wait_job(lambda job:job.get('status')=='running' and len(job.get('parts',[]))==1 and job['parts'][0]['state']=='download-triggered')
            first_count=len(first['parts'][0]['itemIds'])
            expected_first={'m:'+hashlib.sha256(('image:'+SITE+'/attachments/asset-'+str(i).zfill(4)+'.png').encode()).hexdigest() for i in range(300)}
            check(expected_first.issubset(first['parts'][0]['itemIds']) and 300<=first_count<304, f'real first page archive includes {first_count} items, no entry-count split')
            count=await viewer.evaluate("async()=>{const reader=new zip.ZipReader(new zip.BlobReader(__savedZip.blob),{useWebWorkers:false});const entries=await reader.getEntries();await reader.close();return entries.length;}")
            check(count==first_count+1,f'real archive has {first_count} files and a manifest')
            await asyncio.sleep(.3)
            check(len(json.loads(stores['local'][key])['parts'])==1,'next page does not start before explicit save confirmation')
            await viewer.locator('#pg-mf-downloads').wait_for(state='visible')
            await viewer.locator('#pg-mf-cancel').click()
            cancelled=await wait_job(lambda job:job.get('status')=='cancelled')
            check(cancelled['parts'][0]['state']=='download-triggered' and not cancelled['confirmedIds'],'cancel while awaiting save retains unconfirmed part')
            await viewer.wait_for_function("document.querySelector('#pg-mf-cancel').hidden && !document.querySelector('#pg-mf-parts [data-mf-confirm]')?.disabled")
            viewer.once('dialog',lambda d:d.accept())
            await viewer.locator('#pg-mf-parts [data-mf-confirm]').first.press('Enter')
            confirmed=await wait_job(lambda job:len(job.get('confirmedIds',[]))==first_count)
            check(confirmed['parts'][0]['state']=='user-confirmed','explicit confirmation durably marks first page saved')
            await viewer.locator('#pg-mf-parts [data-mf-confirm]').wait_for(state='detached')
            await viewer.evaluate('window.__savedZip=null')
            await viewer.locator('#pg-mf-resume').press('Enter')
            resumed=await wait_job(lambda job:job.get('status')=='completed' and len(job.get('parts',[]))==2)
            check(resumed['jobId']==first['jobId'] and resumed['partSerial']==2,'resume retains exact job identity and part serial')
            check(len(resumed['parts'][1]['itemIds'])==304-first_count and len(resumed['deliveredIds'])==304 and len(resumed['confirmedIds'])==first_count,'resume excludes confirmed files and archives only unresolved items')
            check(set(resumed['parts'][0]['itemIds']).isdisjoint(resumed['parts'][1]['itemIds']),'resumed archive parts have disjoint membership')
            await viewer.locator('#pg-mf-nav [data-mf=downloads]').click()
        storage_fault = True
        await viewer.locator('#pg-mf-data-saver').check()
        await viewer.locator('#pg-mf-storage-status').wait_for(state='visible')
        check('session-only' in await viewer.locator('#pg-mf-storage-status').inner_text(),'storage refusal surfaces persistent warning in the gallery')
        check(stores['local']['lpsg:v1:pg_mf_data_saver']=='false','failed write does not overwrite previously committed preference')
        storage_fault = False
        viewer.on('dialog',lambda d:d.accept())
        await viewer.locator('#pg-mf-downloads-close').click()
        calls.clear()
        # Navigation replaces source content; old binding must never attach to it.
        await source.close()
        source=await ctx.new_page();tabs[2]=source
        await init_tab(source,2,SITE+'/replacement',html(1,999))
        for path in manifest['content_scripts'][0]['js']:
            await load_script(source,path)
        await viewer.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await viewer.wait_for_function("document.querySelector('#pg-source-state')?.textContent.includes('Original page unavailable')")
        check(await viewer.locator('#pg-count-all').inner_text()=='304','stale source rejected; last gallery snapshot retained')
        check(await source.locator('#pg-container').count()==0,'replacement page not opened inside old gallery')
        await viewer.locator('.pg-close').click()
        for _ in range(100):
            if ('remove',10) in calls: break
            await asyncio.sleep(.05)
        check(('remove',10) in calls,'close requests removal of only the gallery tab')
        check(not any(c[:2]==('update',2) for c in calls),'close does not focus a replacement source document')
        check(not errors,'no JavaScript exceptions: '+repr(errors))
        await browser.close()
    print(f'{checks} packaged-script Chromium WebExtension-transport fixture checks passed')

if __name__=='__main__': asyncio.run(main())
