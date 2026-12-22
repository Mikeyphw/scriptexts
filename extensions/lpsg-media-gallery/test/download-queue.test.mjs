import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const context=vm.createContext({URL,TextEncoder,crypto:webcrypto,Date,Promise});
for(const name of ['gallery-bridge','storage','download-queue'])vm.runInContext(fs.readFileSync(new URL(`../src/scripts/${name}.js`,import.meta.url),'utf8'),context);
const Q=context.LPSG_DOWNLOAD_QUEUE,S=context.LPSG_STORAGE;
const scope='thread:123',other='thread:456';
const entry=(n=1)=>({media:S.mediaId(`image:https://fixture.invalid/${n}`),url:`https://fixture.invalid/${n}.png?session=secret`,ext:'png'});
const area=(store={})=>({store,fail:false,async get(keys){return structuredClone(Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>Object.hasOwn(store,k)).map(k=>[k,store[k]])));},async set(values){if(this.fail)throw Error('quota');Object.assign(store,structuredClone(values));},async remove(keys){for(const k of Array.isArray(keys)?keys:[keys])delete store[k];}});
function fixture({native=true,local=area(),session=area(),clock=()=>1000}={}){
 const records=new Map(),calls=[];let seq=1;
 const api={onChanged:{addListener(){}},async download(opts){calls.push(['start',opts]);const id=seq++;records.set(id,{id,url:opts.url,state:'in_progress',bytesReceived:0,totalBytes:100,incognito:false});return id;},async search({id}){calls.push(['search',id]);if(this.failSearch)throw Error('offline');return records.has(id)?[structuredClone(records.get(id))]:[];},async pause(id){calls.push(['pause',id]);records.get(id).paused=true;},async resume(id){calls.push(['resume',id]);Object.assign(records.get(id),{paused:false,state:'in_progress'});},async cancel(id){calls.push(['cancel',id]);records.get(id).state='interrupted';}};
 const build=()=>Q.service(local,session,native?api:undefined,clock);let queue=build();
 return {local,session,api,records,calls,restart(){queue=build();},req:(a,p={},s=scope)=>queue.request(s,a,p),wake:id=>queue.wake(id)};
}
test('Android fallback persists metadata without raw URLs or inferred completion; explicit manual confirmation survives restart',async()=>{
 const f=fixture({native:false});let r=await f.req('enqueue',{items:[entry(),entry()]});assert.equal(r.capabilities.native,false);assert.equal(r.jobs.length,1);const id=r.jobs[0].id;assert.equal(r.jobs[0].status,'manual');assert.equal(Object.keys(f.session.store).length,0);assert.ok(!JSON.stringify(f.local.store).includes('https://'));assert.ok(!JSON.stringify(f.local.store).includes('secret'));
 await assert.rejects(f.req('confirm',{id}),/conflict/);await assert.rejects(f.req('attempt',{id,item:entry(2)}),/mismatch/);r=await f.req('attempt',{id,item:entry()});assert.equal(r.jobs[0].status,'attempted');f.restart();r=await f.req('list');assert.equal(r.jobs[0].status,'attempted');r=await f.req('confirm',{id});assert.equal(r.jobs[0].status,'confirmed');assert.equal((await f.req('list',{},other)).jobs.length,0);assert.equal((await f.req('forget',{id})).jobs.length,0);
});
test('native FIFO launches one file, persists browser id, reconciles bytes and progresses after event-page restart',async()=>{
 const f=fixture();let r=await f.req('enqueue',{items:[entry(),entry(2),entry(3)]});assert.deepEqual(Array.from(r.jobs,j=>j.status),['active','queued','queued']);assert.equal(f.calls.filter(c=>c[0]==='start').length,1);assert.ok(!JSON.stringify(f.local.store).includes('secret'));assert.equal(Object.keys(f.session.store).length,2);const first=r.jobs[0];assert.equal(first.downloadId,1);assert.equal(first.filename.startsWith('lpsg_media_'),true);
 f.records.get(1).bytesReceived=50;f.restart();r=await f.req('list');assert.equal(r.jobs[0].bytes,50);assert.equal(f.calls.filter(c=>c[0]==='start').length,1);
 Object.assign(f.records.get(1),{state:'complete',bytesReceived:100,exists:true});await f.wake(1);r=await f.req('list');assert.deepEqual(Array.from(r.jobs,j=>j.status),['complete','active','queued']);assert.equal(r.jobs[1].downloadId,2);assert.equal(Object.keys(f.session.store).length,1);
});
test('native pause, resume, cancellation and completion depend on browser acknowledgment and identity',async()=>{
 const f=fixture();let r=await f.req('enqueue',{items:[entry(),entry(2)]});let id=r.jobs[0].id;r=await f.req('pause',{id});assert.equal(r.jobs[0].status,'paused');assert.equal(f.calls.filter(c=>c[0]==='start').length,1);r=await f.req('resume',{id});assert.equal(r.jobs[0].status,'active');r=await f.req('cancel',{id});assert.deepEqual(Array.from(r.jobs,j=>j.status),['canceled','active']);assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);Object.assign(f.records.get(2),{state:'complete',exists:false});r=await f.req('list');assert.equal(r.jobs[1].status,'missing');
});
test('rejected browser search leaves active state intact; reused or erased download id is uncertain, never silently replayed',async()=>{
 const f=fixture();let r=await f.req('enqueue',{items:[entry(),entry(2)]});f.api.failSearch=true;r=await f.req('list');assert.equal(r.jobs[0].status,'active');f.api.failSearch=false;f.records.get(1).url='https://elsewhere.invalid/file';r=await f.req('list');assert.equal(r.jobs[0].status,'uncertain');assert.equal(r.blocked,true);assert.equal(f.calls.filter(c=>c[0]==='start').length,1);await assert.rejects(f.req('retry',{id:r.jobs[0].id,item:entry()}),/confirmation/);r=await f.req('acknowledge',{id:r.jobs[0].id,acknowledge:true});assert.equal(r.jobs[0].status,'failed');assert.equal(r.jobs[1].status,'active');
});
test('write-ahead failure cannot launch; post-launch failure survives as uncertain and cannot replay',async()=>{
 const f=fixture();f.local.fail=true;await assert.rejects(f.req('enqueue',{items:[entry()]}),/quota/);assert.equal(f.calls.filter(c=>c[0]==='start').length,0);assert.equal(Object.keys(f.session.store).length,0);f.local.fail=false;
 const native=f.api.download.bind(f.api);f.api.download=async opts=>{const id=await native(opts);f.local.fail=true;return id;};await assert.rejects(f.req('enqueue',{items:[entry()]}),/quota/);assert.equal(f.local.store[Q.KEY].jobs[0].status,'starting');f.local.fail=false;f.restart();const r=await f.req('list');assert.equal(r.jobs[0].status,'uncertain');assert.equal(f.calls.filter(c=>c[0]==='start').length,1);
});
test('missing transient URLs after browser restart require explicit source reattachment',async()=>{
 const f=fixture();let r=await f.req('enqueue',{items:[entry(),entry(2)]});Object.keys(f.session.store).forEach(k=>delete f.session.store[k]);f.records.get(1).state='complete';f.restart();r=await f.req('list');assert.deepEqual(Array.from(r.jobs,j=>j.status),['complete','needs-source']);assert.equal(f.calls.filter(c=>c[0]==='start').length,1);r=await f.req('retry',{id:r.jobs[1].id,item:entry(2)});assert.equal(r.jobs[1].status,'active');
});
test('early native completion advances FIFO after id is saved; concurrent enqueue coalesces identical jobs',async()=>{
 const f=fixture();const native=f.api.download.bind(f.api);f.api.download=async opts=>{const id=await native(opts);f.records.get(id).state='complete';return id;};await Promise.all([f.req('enqueue',{items:[entry(),entry(2)]}),f.req('enqueue',{items:[entry(),entry(2)]})]);const r=await f.req('list');assert.equal(r.jobs.length,2);assert.equal(f.calls.filter(c=>c[0]==='start').length,2);assert.ok(r.jobs.every(j=>j.status==='complete'));
});
test('invalid, cross-scope and oversized inputs fail closed; capacity and retention are bounded',async()=>{
 let now=1000;const f=fixture({native:false,clock:()=>now});for(const invalid of [{...entry(),url:'javascript:alert(1)'},{...entry(),url:'https://name:pass@fixture.invalid/x'},{...entry(),ext:'../../foo'},{...entry(),media:'raw-url'}])await assert.rejects(f.req('enqueue',{items:[invalid]}));await assert.rejects(f.req('enqueue',{items:Array.from({length:129},(_,i)=>entry(i))}),/batch/);await assert.rejects(f.req('list',{},'bad'),/scope/);
 const r=await f.req('enqueue',{items:[entry()]});const id=r.jobs[0].id;await assert.rejects(f.req('cancel',{id},other),/not-found/);await f.req('cancel',{id});now+=8*86400000;assert.equal((await f.req('list')).jobs.length,0);
 for(let base=0;base<500;base+=100)await f.req('enqueue',{items:Array.from({length:100},(_,i)=>entry(base+i))});await assert.rejects(f.req('enqueue',{items:[entry(999)]}),/full/);assert.equal((await f.req('list')).jobs.length,500);
});
test('interrupted native job cannot resume while another job occupies the active slot',async()=>{
 const f=fixture();let r=await f.req('enqueue',{items:[entry(),entry(2)]});f.records.get(1).state='interrupted';r=await f.req('list');assert.equal(r.jobs[1].status,'active');await assert.rejects(f.req('resume',{id:r.jobs[0].id}),/another-download-active/);
});

test('interrupted transfer can be explicitly retried without losing its original identity or duplicating an active transfer',async()=>{
 const f=fixture();let r=await f.req('enqueue',{items:[entry()]});const id=r.jobs[0].id;f.records.get(1).state='interrupted';r=await f.req('retry',{id,item:entry()});assert.equal(r.jobs[0].id,id);assert.equal(r.jobs[0].downloadId,2);assert.equal(r.jobs[0].status,'active');await assert.rejects(f.req('retry',{id,item:entry()}),/conflict/);f.records.get(2).state='interrupted';r=await f.req('cancel',{id});assert.equal(r.jobs[0].status,'canceled');assert.equal(f.calls.filter(c=>c[0]==='cancel').length,0);
});
test('capability loss converts waiting jobs to manual without carrying transient URLs; native status is not fabricated',async()=>{
 const f=fixture();await f.req('enqueue',{items:[entry(),entry(2)]});const fallback=Q.service(f.local,f.session,undefined,()=>1001);const r=await fallback.request(scope,'list');assert.deepEqual(Array.from(r.jobs,j=>j.status),['active','manual']);assert.equal(Object.keys(f.session.store).length,0);assert.equal(r.capabilities.native,false);
});
