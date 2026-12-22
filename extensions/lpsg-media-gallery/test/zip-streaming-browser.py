"""Exact packaged helper and zip.js, secure synthetic Chromium origin (not installed Firefox)."""
import os, zipfile, argparse
from pathlib import Path
from playwright.sync_api import sync_playwright
root = Path(__file__).resolve().parents[1]
with zipfile.ZipFile(root / 'dist/lpsg-media-gallery-7.0.0.xpi') as package:
    source = package.read('content.js').decode()
    library = package.read('scripts/zip.min.js').decode()
start = source.index('    // OPFS spooling')
end = source.index('    async function fetchWithTimeout', start)
helper = '''let privateGallery=false; const galleryContext=null;
function assertNotAborted(signal){if(signal?.aborted)throw new DOMException('Cancelled','AbortError');}
async function waitIfZipPaused(){} function addDebugLog(){} function stringifyDebugValue(e){return String(e);}
''' + source[start:end] + '\nwindow.zipFixture={createZipSpool,copyZipBody,setPrivate(v){privateGallery=v;}};'
parser=argparse.ArgumentParser();parser.add_argument("--fallback", action="store_true",help="Run the real browser-managed stream on about:blank without OPFS.");args=parser.parse_args()
checks=0
def check(value,label):
    global checks
    assert value, label
    checks += 1
    print('PASS',label,flush=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('LPSG_CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    context=browser.new_context()
    context.route('**/*',lambda route:route.fulfill(status=200,content_type='text/html',body='<!doctype html><title>ZIP fixture</title>'))
    def page():
        tab=context.new_page()
        if args.fallback: tab.set_content('<!doctype html><title>ZIP fixture</title>')
        else: tab.goto('http://127.0.0.1:18766/')
        tab.add_script_tag(content=library);tab.add_script_tag(content=helper);return tab
    a=page()
    if not args.fallback:
        check(a.evaluate('isSecureContext && !!navigator.storage?.getDirectory && !!navigator.locks?.request'), 'secure fixture supports OPFS and Web Locks')
    a.evaluate('async()=>{window.input=await zipFixture.createZipSpool("video/mp4");window.output=await zipFixture.createZipSpool("application/zip");}')
    check(a.evaluate('input.diskBacked && output.diskBacked' if not args.fallback else '!input.diskBacked && !output.diskBacked'), 'selected expected storage backend')
    if not args.fallback:
        a.evaluate('''async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('lpsg-zip-temporary-v1'); for(const c of ['a','b']) await dir.getFileHandle('lpsg-zip-'+c.repeat(32)+'.tmp',{create:true}); const file=await dir.getFileHandle('unrelated.txt',{create:true}); const writer=await file.createWritable();await writer.write('preserve me');await writer.close();}''')
        # Chromium may expose private atomic-write sidecars while createWritable()
        # is open. Check the exact owned spool set against real cross-tab leases,
        # not a count of every entry in the browser-managed directory.
        owned=lambda tab:tab.evaluate('''async()=>{const pattern=/^lpsg-zip-[a-f0-9]{32}\\.tmp$/;const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('lpsg-zip-temporary-v1');const names=[];for await(const [name] of dir.entries())names.push(name);const locks=(await navigator.locks.query()).held.filter(l=>pattern.test(l.name)).map(l=>l.name).sort();return {names:names.sort(),spools:names.filter(n=>pattern.test(n)).sort(),locks,unrelated:await (await (await dir.getFileHandle('unrelated.txt')).getFile()).text()};}''')
        before=owned(a)
        check(len(before['locks'])==2 and set(before['locks']).issubset(before['spools']) and len(before['spools'])==4, f'fixture has two active leases and two orphan spools: {before}')
        b=page();b.evaluate('async()=>{window.other=await zipFixture.createZipSpool("application/zip");}')
        after=owned(b)
        check(len(after['locks'])==3 and set(before['locks']).issubset(after['locks']) and after['spools']==after['locks'] and after['unrelated']=='preserve me',f'orphan cleanup preserves exact active cross-tab files and unrelated bytes: {after}')
        b.evaluate('other.discard()');b.close()
    result=a.evaluate('''async()=>{
      const n=65, chunk=new Uint8Array(1024*1024);chunk.fill(173);let count=0;
      const body=new ReadableStream({pull(c){if(count===n)c.close();else{count++;c.enqueue(chunk);}}});
      await zipFixture.copyZipBody({body},input,new AbortController().signal,()=>{},()=>{});
      const media=await input.blob();
      const writer=new zip.ZipWriter(output.writable,{level:0,zip64:true,bufferedWrite:false,useWebWorkers:false});
      await writer.add('synthetic.mp4',new zip.BlobReader(media),{level:0});
      await writer.add('manifest.json',new zip.TextReader('{"fixture":true}'),{level:0});
      await writer.close();await input.release();
      const archive=await output.blob();
      const tail=new Uint8Array(await archive.slice(-128).arrayBuffer());
      const zip64=tail.some((x,i)=>x===0x50&&tail[i+1]===0x4b&&tail[i+2]===0x06&&tail[i+3]===0x06);
      const reader=new zip.ZipReader(new zip.BlobReader(archive),{useWebWorkers:false});const entries=await reader.getEntries();let total=0,correct=true;
      await entries[0].getData(new WritableStream({write(bytes){total+=bytes.length;for(let i=0;i<bytes.length;i++)if(bytes[i]!==173)correct=false;}}),{checkSignature:true,useWebWorkers:false});
      const manifest=await entries[1].getData(new zip.TextWriter(),{checkSignature:true,useWebWorkers:false});await reader.close();
      return {archive:archive.size,media:media.size,total,correct,zip64,entries:entries.map(e=>e.filename),manifest};
    }''')
    check(result['archive']>64*1024**2 and result['media']==65*1024**2,'real 65 MiB media and archive exceed old mobile cap')
    check(result['zip64'],'real ZIP64 end-of-central-directory signature emitted')
    check(result['entries']==['synthetic.mp4','manifest.json'] and result['manifest']=='{"fixture":true}','ZIP archive entries and manifest readable')
    check(result['total']==65*1024**2 and result['correct'],'streamed archive extraction validates all bytes and CRC')
    a.evaluate('output.release()')
    if not args.fallback: check(a.evaluate('''async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('lpsg-zip-temporary-v1');const names=[];for await(const [name] of dir.entries())names.push(name);return names.length===1&&names[0]==='unrelated.txt';}'''),'temporary files released after explicit cleanup')
    check(a.evaluate('''async()=>{zipFixture.setPrivate(true);const s=await zipFixture.createZipSpool('application/octet-stream');await zipFixture.copyZipBody(new Response('private'),s,null,()=>{},()=>{});return !s.diskBacked && await (await s.blob()).text()==='private';}'''),'private mode stays on browser-managed non-OPFS fallback')
    browser.close()
print(f'{checks} exact-package ZIP streaming browser checks passed')
