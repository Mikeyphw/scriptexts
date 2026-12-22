import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const text = fs.readFileSync(new URL('../src/40-download-archive-network.part.js',import.meta.url),'utf8');
const controls = fs.readFileSync(new URL('../src/20-gallery-controls.part.js',import.meta.url),'utf8');
const start = text.indexOf('    // OPFS spooling');
const end = text.indexOf('    async function fetchWithTimeout',start);
function context(overrides={}) {
    const ctx=vm.createContext({Blob,Response,ReadableStream,WritableStream,TransformStream,DOMException,crypto:webcrypto,
        privateGallery:false,galleryContext:null,navigator:{},waitIfZipPaused:async()=>{},addDebugLog(){},stringifyDebugValue:String,
        assertNotAborted(signal){if(signal?.aborted)throw new DOMException('Cancelled','AbortError');},...overrides});
    vm.runInContext(text.slice(start,end)+'\nglobalThis.api={copyZipBody,createZipSpool};',ctx);
    return ctx;
}
const noop=()=>{};
test('streaming does not impose media size or declared length ceilings, and awaits each write',async()=>{
    // Logical 513 MiB: reused chunk and counting sink, not a 513 MiB allocation.
    const chunk=new Uint8Array(1024*1024); let produced=0, consumed=0, bytes=0;
    const response={headers:{get:()=>String(8*1024**3)},body:new ReadableStream({pull(c){
        assert.ok(produced-consumed<=1,'stream read ahead exceeded its single queued chunk');
        if(produced===513)c.close();else{produced++;c.enqueue(chunk);}
    }})};
    const spool={writable:new WritableStream({async write(data){await Promise.resolve();consumed++;bytes+=data.length;}})};
    await context().api.copyZipBody(response,spool,new AbortController().signal,noop,noop);
    assert.equal(bytes,513*1024**2);assert.equal(consumed,513);assert.equal(spool.writable.locked,false);
});
test('cancellation stops a blocked network read and releases the sink',async()=>{
    const controller=new AbortController();let cancelled=false,aborted=false;
    const response={body:new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}})};
    const spool={writable:new WritableStream({abort(){aborted=true;}})};
    const p=context().api.copyZipBody(response,spool,controller.signal,noop,noop);
    await Promise.resolve();await Promise.resolve();controller.abort();await assert.rejects(p,{name:'AbortError'});
    assert.equal(cancelled,true);assert.equal(aborted,true);assert.equal(spool.writable.locked,false);
});
test('empty response and quota exhaustion fail without publishing an incomplete file',async()=>{
    const ctx=context(), spool=await ctx.api.createZipSpool('application/octet-stream');
    await assert.rejects(ctx.api.copyZipBody(new Response(''),spool,null,noop,noop),/Empty response/);
    await assert.rejects(spool.blob());
    const denied={writable:new WritableStream({write(){throw new DOMException('Quota','QuotaExceededError');}})};
    await assert.rejects(ctx.api.copyZipBody(new Response('abc'),denied,null,noop,noop),{name:'QuotaExceededError'});
    assert.equal(denied.writable.locked,false);
});
test('browser-managed fallback streams bytes and private mode does not open OPFS',async()=>{
    let opened=false;
    const ctx=context({privateGallery:true,navigator:{storage:{getDirectory(){opened=true;throw Error('private storage');}},locks:{request(){}}}});
    const spool=await ctx.api.createZipSpool('image/png');
    await ctx.api.copyZipBody(new Response(new Uint8Array([1,2,3,4])),spool,null,noop,noop);
    const result=await spool.blob();assert.equal(result.type,'image/png');assert.deepEqual([...new Uint8Array(await result.arrayBuffer())],[1,2,3,4]);
    assert.equal(spool.diskBacked,false);assert.equal(opened,false);
});
test('no splitting by default; explicitly requested split is only a target',()=>{
    const c=vm.createContext({state:{zipPartSizeMiB:0},config:{zipPartSizePresetsMiB:[32,64,96,256,512]}});
    vm.runInContext(controls.slice(controls.indexOf('    function getZipPartLimitBytes()'),controls.indexOf('    function syncZipPartSizeOptions()'))+'\nglobalThis.limit=getZipPartLimitBytes;',c);
    assert.equal(c.limit(),Infinity);c.state.zipPartSizeMiB=32;assert.equal(c.limit(),32*1024**2);c.state.zipPartSizeMiB=999;assert.equal(c.limit(),Infinity);
    assert.doesNotMatch(text,/ZipSizeLimitError|ZIP_MAX_ENTRIES|ZIP_METADATA_RESERVE|payloadLimit|maxZipBlobBytes/);
    assert.match(text,/zip64: true/);assert.match(text,/if \(writer && partBytes \+ size > partLimitBytes\) await closePart\(true\)/);
});
// Exercise actual archive orchestration with logical sizes; the packed writer is
// independently exercised by the browser streaming fixture.
function runner(sizes, target=Infinity, failCommit=false) {
    const items=sizes.map((size,i)=>({id:'m'+i,src:'https://fixture.test/'+i+'.bin',size,pageNumber:1}));
    const parts=[], triggers=[], discarded=[], released=[];let active;
    const state={zipRunning:false,zipGrouping:'selection',keepTempCacheAfterZip:false};
    const mobileUX={sourceIndex:new Map(items.map((x,i)=>[x.id,i])),currentJob:null};
    const ctx=vm.createContext({state,mobileUX,crypto:webcrypto,AbortController,DOMException,performance,Blob,
        zip:{ZipWriter:class{constructor(writable,options){assert.equal(options.zip64,true);active=[];}async add(name,reader){active.push([name,reader.size]);}async close(){parts.push(active);}},BlobReader:class{constructor(blob){this.size=blob.size;}},TextReader:class{constructor(s){this.size=s.length;}}},
        getZipPartLimitBytes:()=>target, getPageArchiveBaseName:()=> 'fixture', mobileLoadCheckpoint:()=>null,
        async mobileDownloadCheckpoint(){mobileUX.currentJob={parts:[]};return true;},
        async mobileSaveDeliveredPart(entries,name,size,serial){if(failCommit)throw Error('quota refusal');const part={fileName:name,state:'prepared',itemIds:entries.map(x=>x.item.id),serial};mobileUX.currentJob.parts.push(part);return part;},
        async mobileMarkPartAttempt(part){part.state='download-triggered';},async mobileWaitForPartSaved(part){part.state='user-confirmed';},
        async mobileFinishDownload(status){mobileUX.currentJob.status=status;return true;},mobileRecordItemResult(){},
        async createZipSpool(){return {diskBacked:true,writable:{},async blob(){return {size:active.reduce((n,x)=>n+x[1],0)};},async release(){released.push('archive');},async discard(){discarded.push('archive');}};},
        async fetchFirstAvailableBlob(item){return {blob:{size:item.size},url:item.src,async release(){released.push(item.id);}};},
        triggerZipPartDownload(blob,name,release){triggers.push({size:blob.size,name,release});return {};},
        buildArchiveManifest:({entries})=>({files:entries.map(x=>x.item.id)}), buildFileName:(item,i)=>`${i}.bin`, improveFileNameFromBlob:x=>x,
        zipPartFileName:(base,id,n)=>`${n}.zip`,assertNotAborted(signal){if(signal.aborted)throw new DOMException('Cancelled','AbortError');},
        waitIfZipPaused:async()=>{}, pruneExpiredCache:async()=>{}, yieldToUi:async()=>{},
        config:{},isMobileProfile:true,formatBytes:String,showToast:noop,addDebugLog:noop,stringifyDebugValue:String,clearProgress:noop,
        updateZipProgressUi:noop,setDownloadButtonDisabled:noop,setZipControlButtonsVisible:noop,updateSelectionSummary:noop,
        saveZipJobSummary:noop,mobileRenderDownloads:noop,mobileShowDownloads:noop,buildZipToastActions:()=>[],updateCacheStats:async()=>{}});
    vm.runInContext(text.slice(text.indexOf('    async function runZipDownloadInBackground('),text.indexOf('    function buildZipToastActions()'))+'\nglobalThis.run=runZipDownloadInBackground;',ctx);
    return {run:()=>ctx.run(items,1),mobileUX,state,parts,triggers,discarded,released};
}
test('single archive retains more than 128 entries and logical size above 4 GiB',async()=>{
    const r=runner([5*1024**3,...Array(130).fill(1)]);await r.run();
    assert.equal(r.triggers.length,1);assert.ok(r.triggers[0].size>4*1024**3);assert.equal(r.parts[0].length,132);
    assert.equal(r.released.length,131);assert.equal(r.mobileUX.currentJob.status,'completed');
});
test('opt-in split accepts an individual file larger than the target and waits for confirmation',async()=>{
    const r=runner([80*1024**2,2,3],32*1024**2);await r.run();
    assert.equal(r.triggers.length,2);assert.ok(r.triggers[0].size>32*1024**2);assert.equal(r.mobileUX.currentJob.parts[0].state,'user-confirmed');assert.equal(r.mobileUX.currentJob.parts[1].state,'download-triggered');
});
test('checkpoint refusal after archive finalization prevents save and discards output',async()=>{
    const r=runner([1,2],Infinity,true);await r.run();assert.equal(r.triggers.length,0);assert.deepEqual(r.discarded,['archive']);assert.equal(r.mobileUX.currentJob.status,'failed');
});

test('disk-spool adapter removes only abandoned temp files, holds leases, and cleans success/failure',async()=>{
    const {mkdtemp,readdir,writeFile,readFile,open,unlink,rm}=await import('node:fs/promises');
    const {tmpdir}=await import('node:os');const {join}=await import('node:path');
    const path=await mkdtemp(join(tmpdir(),'lpsg-spool-fixture-'));
    const held=new Set();let refuse=false;
    const dir={async *entries(){for(let i=0;;i++){const names=(await readdir(path)).sort();if(i>=names.length)return;yield [names[i],{}];}},async removeEntry(name){await unlink(join(path,name));},
        async getFileHandle(name){const file=join(path,name);await writeFile(file,'');return {async createWritable(){if(refuse)throw new DOMException('Quota','QuotaExceededError');const handle=await open(file,'w');return new WritableStream({async write(bytes){await handle.writeFile(bytes);},async close(){await handle.close();},async abort(){await handle.close();}});},async getFile(){return new Blob([await readFile(file)]);}};}};
    const navigator={storage:{async getDirectory(){return {async getDirectoryHandle(){return dir;}};}},locks:{async request(name,options,callback){if(typeof options==='function'){callback=options;options={};}if(held.has(name)&&options.ifAvailable)return callback(null);assert.ok(!held.has(name));held.add(name);try{return await callback({name});}finally{held.delete(name);}}}};
    try {
        const orphan='lpsg-zip-'+'a'.repeat(32)+'.tmp', orphan2='lpsg-zip-'+'b'.repeat(32)+'.tmp', active='lpsg-zip-'+'c'.repeat(32)+'.tmp';
        await writeFile(join(path,orphan),'abandoned');await writeFile(join(path,orphan2),'abandoned');await writeFile(join(path,active),'active');await writeFile(join(path,'other'),'unrelated');held.add(active);
        const ctx=context({navigator});const s=await ctx.api.createZipSpool('video/mp4');assert.equal(s.diskBacked,true);
        assert.ok(!(await readdir(path)).includes(orphan));assert.ok(!(await readdir(path)).includes(orphan2),'deleting while traversing must not skip adjacent abandoned entries');assert.ok((await readdir(path)).includes(active));assert.ok((await readdir(path)).includes('other'));
        await ctx.api.copyZipBody(new Response(new Uint8Array([1,2,3])),s,null,noop,noop);assert.deepEqual([...new Uint8Array(await (await s.blob()).arrayBuffer())],[1,2,3]);
        assert.equal(held.size,2);await s.release();await s.release();assert.equal(held.size,1);
        const abandoned=await ctx.api.createZipSpool('application/zip');await abandoned.discard();assert.equal(held.size,1);
        refuse=true;await assert.rejects(ctx.api.createZipSpool('application/zip'),{name:'QuotaExceededError'});assert.equal(held.size,1);
        assert.deepEqual((await readdir(path)).sort(),[active,'other'].sort());
    }finally{await rm(path,{recursive:true,force:true});}
});
