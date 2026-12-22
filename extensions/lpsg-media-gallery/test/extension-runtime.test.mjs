import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const root=new URL('../',import.meta.url);
const read=p=>fs.readFileSync(new URL(p,root),'utf8');
const manifest=JSON.parse(read('src/manifest.json'));
const site='https://www.lpsg.com/threads/example.123/';
const page='moz-extension://fixture/gallery.html';
const token='a'.repeat(32);
const gallery=page+'#2:'+token;
function storageArea(store={}){return {store,async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>Object.hasOwn(store,k)).map(k=>[k,store[k]]));},async set(values){Object.assign(store,structuredClone(values));},async remove(keys){for(const k of Array.isArray(keys)?keys:[keys])delete store[k];}};}
function setup(existing=[], persistent=storageArea(), session=storageArea()){
  const calls=[];let click,receive,fail=false,currentToken=token,currentUrl=site;
  const contexts=[...existing];
  const ctx={URL,TextEncoder,Promise,Date,setTimeout,clearTimeout,console,crypto:webcrypto,browser:{storage:{local:persistent,session},runtime:{id:'lpsg-test',getURL:n=>'moz-extension://fixture/'+n,onMessage:{addListener(fn){receive=fn;}},async getContexts(filter){calls.push({filter});return contexts.filter(t=>filter.documentUrls.includes(t.documentUrl));}},tabs:{onRemoved:{addListener(fn){ctx.removed=fn;}},async sendMessage(id,msg,options){calls.push({id,msg,options});if(fail)throw Error('no receiver');const valid=!msg.payload.token||msg.payload.token===currentToken;return {protocol:'scriptexts-extension',version:2,ok:valid,requestId:msg.requestId,...(valid?{value:{token:currentToken,url:currentUrl,action:msg.action,payload:msg.payload}}:{error:'source-document-changed'})};},async create(info){calls.push({create:info});contexts.push({documentUrl:info.url,tabId:9,frameId:0});return {id:9};},async update(id,info){calls.push({update:id,info});return {id};},async remove(id){calls.push({remove:id});}},browserAction:{onClicked:{addListener(fn){click=fn;}},async setTitle(info){calls.push(info);}}}};
  vm.createContext(ctx);for(const f of ['src/scripts/protocol-v2.js','src/scripts/gallery-bridge.js','src/scripts/storage.js','src/scripts/download-queue.js','src/background.js'])vm.runInContext(read(f),ctx);
  const source={id:'lpsg-test',tab:{id:2,url:site},url:site,frameId:0};
  const viewer={id:'lpsg-test',tab:{id:9},url:gallery,frameId:0};
  return {calls,click,receive,source,viewer,persistent,session,removed:ctx.removed,storage:ctx.LPSG_STORAGE,bridge:ctx.LPSG_BRIDGE,protocol:ctx.EXT_PROTOCOL_V2,fail:()=>{fail=true;},navigate:()=>{currentToken='b'.repeat(32);currentUrl=site+'page-2';},send(action,sender=viewer,payload={}){return receive(ctx.EXT_PROTOCOL_V2.createRequest(action,payload),sender);}};
}
test('Firefox extension uses site-scoped permissions, local scripts and standalone page',()=>{
  assert.equal(manifest.manifest_version,2);assert.deepEqual(manifest.permissions,['https://www.lpsg.com/*','storage','downloads']);assert.equal(manifest.background.persistent,false);
  assert.deepEqual(manifest.background.scripts,['scripts/protocol-v2.js','scripts/gallery-bridge.js','scripts/storage.js','scripts/download-queue.js','background.js']);
  assert.deepEqual(manifest.content_scripts[0].matches,['https://www.lpsg.com/*']);assert.deepEqual(manifest.content_scripts[0].js,['scripts/protocol-v2.js','scripts/gallery-bridge.js','scripts/storage.js','content.js']);
  assert.equal(manifest.content_scripts[0].all_frames,false);assert.equal(manifest.web_accessible_resources,undefined);
  assert.match(read('src/gallery.html'),/scripts\/zip\.min\.js/);assert.doesNotMatch(read('src/gallery.html'),/<script[^>]+https?:/);
});
test('toolbar creates one extension tab bound to the exact source document',async()=>{
  const h=setup();await h.click(h.source.tab);assert.equal(h.calls[0].id,2);assert.equal(h.calls[0].msg.action,'LPSG_SOURCE_DESCRIBE');assert.equal(h.calls[0].options.frameId,0);
  assert.equal(h.calls.find(c=>c.create).create.url,gallery);assert.equal(h.calls.at(-1).title,'Open LPSG gallery');
  assert.ok(!h.calls.find(c=>c.create).create.url.includes('lpsg.com'));
});
test('concurrent requests coalesce and restarted background focuses only exact extension context',async()=>{
  const h=setup();await Promise.all([h.click(h.source.tab),h.click(h.source.tab),h.send('LPSG_OPEN_GALLERY',h.source)]);
  assert.equal(h.calls.filter(c=>c.create).length,1);
  const restarted=setup([{tabId:9,documentUrl:gallery},{tabId:11,documentUrl:page+'#2:'+'b'.repeat(32)}]);await restarted.click(restarted.source.tab);
  assert.equal(restarted.calls.filter(c=>c.create).length,0);assert.equal(restarted.calls.find(c=>c.update).update,9);
});
test('toolbar never contacts unrelated, insecure or invalid tabs and reports failure',async()=>{
  const h=setup();for(const tab of [{id:2,url:'https://www.lpsg.com.evil.test/'},{id:3,url:'http://www.lpsg.com/'},{id:4,url:'https://www.lpsg.com:8443/'},{url:'https://www.lpsg.com/'},{id:5,url:'about:blank'}])await h.click(tab);
  assert.equal(h.calls.length,0);h.fail();await h.click(h.source.tab);assert.match(h.calls.at(-1).title,/unavailable/);assert.equal(h.calls.filter(c=>c.create).length,0);
});
test('website open route validates sender origin, frame, and tab document',async()=>{
  const h=setup();for(const bad of [{...h.source,frameId:1},{...h.source,id:'evil'},{...h.source,url:'https://other.test/'},{...h.source,tab:{id:2,url:site+'page-2'}},{id:'lpsg-test'}])assert.equal((await h.send('LPSG_OPEN_GALLERY',bad)).ok,false);
  assert.equal(h.calls.length,0);assert.equal((await h.send('LPSG_OPEN_GALLERY',h.source)).ok,true);
  assert.equal(h.receive({type:'LPSG_OPEN_GALLERY'},h.source),undefined);
});
test('gallery relay is bound to source id and token, ignores arbitrary caller routing fields',async()=>{
  const h=setup();let r=await h.send('LPSG_GALLERY_SNAPSHOT',h.viewer,{tabId:777,token:'b'.repeat(32),offset:128,revision:6});assert.equal(r.ok,true);
  assert.equal(h.calls[0].id,2);assert.equal(h.calls[0].msg.payload.token,token);assert.equal(h.calls[0].msg.payload.offset,128);assert.equal(h.calls[0].msg.action,'LPSG_SOURCE_SNAPSHOT');
  for(const bad of [{...h.viewer,frameId:1},{...h.viewer,url:page+'#bad'},{...h.viewer,url:'https://evil.test/'+gallery},{...h.viewer,tab:{id:2}},{...h.viewer,id:'foreign'}])assert.equal((await h.send('LPSG_GALLERY_SCAN',bad,{mode:'all'})).ok,false);
  assert.equal((await h.send('LPSG_SOURCE_SCAN',h.viewer,{mode:'all'})).ok,false);
  assert.equal((await h.send('LPSG_GALLERY_SCAN',h.source,{mode:'all'})).ok,false);
});
test('changed or missing source refuses relay and return; close still closes only gallery',async()=>{
  const h=setup();h.navigate();assert.equal((await h.send('LPSG_GALLERY_DESCRIBE')).ok,false);assert.equal((await h.send('LPSG_GALLERY_SNAPSHOT',h.viewer,{offset:0,revision:-1})).ok,false);assert.equal((await h.send('LPSG_GALLERY_RETURN')).ok,false);
  assert.equal(h.calls.filter(c=>c.update).length,0);assert.equal((await h.send('LPSG_GALLERY_CLOSE')).ok,true);assert.equal(h.calls.find(c=>c.remove).remove,9);
});
test('media handoff rejects unsafe schemes and embedded credentials, discards unrecognized fields',()=>{
  const h=setup();const b=h.bridge;for(const src of ['javascript:alert(1)','data:text/html,hello','http://fixture.test/x.jpg','https://u:p@fixture.test/x','https://fixture.test:8443/x','file:///tmp/x'])assert.equal(b.item({type:'image',src}),null);
  const v=b.item({type:'image',src:'https://fixture.test/img.jpg',postUrl:'https://evil.test/',sources:['javascript:alert(1)','https://fixture.test/a.jpg'],html:'<script>',cookie:'secret',el:{},workingUrl:'https://fixture.test/cache',width:1});assert.equal(v.postUrl,'');assert.equal(v.sources.length,1);assert.equal(v.el,null);assert.equal(v.html,undefined);assert.equal(v.cookie,undefined);assert.equal(v.workingUrl,undefined);assert.equal(b.newToken().length,32);
});
test('storage initialization derives scope from verified source; writes survive background restart and reject other callers',async()=>{
  const h=setup();const key='pg_mf_selection_thread:123', value=JSON.stringify([h.storage.mediaId('image:https://example.test/a')]);
  assert.equal((await h.send('LPSG_GALLERY_STORAGE_WRITE',h.viewer,{key,value,expected:null})).ok,false);
  const init=await h.send('LPSG_GALLERY_STORAGE_INIT',h.viewer,{legacy:{pg_gallery_card_size:'large'},scope:'thread:999'});assert.equal(init.ok,true);assert.equal(init.value.values.pg_gallery_card_size,'large');
  assert.equal((await h.send('LPSG_GALLERY_STORAGE_WRITE',h.source,{key,value,expected:null})).ok,false);
  assert.equal((await h.send('LPSG_GALLERY_STORAGE_WRITE',h.viewer,{key:'pg_mf_selection_thread:999',value,expected:null})).ok,false);
  const restarted=setup([],h.persistent,h.session);restarted.fail();
  assert.equal((await restarted.send('LPSG_GALLERY_STORAGE_WRITE',restarted.viewer,{key,value,expected:null})).ok,true);
  assert.equal(h.persistent.store[h.storage.keyFor(key)],value);
  const unrelated={...restarted.viewer,tab:{id:10}};
  assert.equal((await restarted.send('LPSG_GALLERY_STORAGE_WRITE',unrelated,{key,value:null,expected:value})).ok,false);
  restarted.removed(9);await Promise.resolve();assert.equal((await restarted.send('LPSG_GALLERY_STORAGE_WRITE',restarted.viewer,{key,value:null,expected:value})).ok,false);
});

test('private gallery never establishes a disk-backed write binding',async()=>{
  const h=setup();const sender={...h.viewer,tab:{id:9,incognito:true}};
  const r=await h.send('LPSG_GALLERY_STORAGE_INIT',sender,{legacy:{pg_gallery_card_size:'large'}});
  assert.equal(r.ok,true);assert.equal(r.value.private,true);assert.equal(Object.keys(h.persistent.store).length,0);
  assert.equal((await h.send('LPSG_GALLERY_STORAGE_WRITE',sender,{key:'pg_gallery_card_size',value:'large',expected:null})).ok,false);
});


test('download queue route requires a non-private established gallery binding and never trusts a supplied scope',async()=>{
 const h=setup();const item={media:h.storage.mediaId('image:https://fixture.test/a.png'),url:'https://fixture.test/a.png',ext:'png'};
 const enqueue={action:'enqueue',payload:{items:[item],scope:'thread:999'}};
 assert.equal((await h.send('LPSG_GALLERY_DOWNLOAD_QUEUE',h.viewer,enqueue)).ok,false);
 assert.equal((await h.send('LPSG_GALLERY_DOWNLOAD_QUEUE',h.source,enqueue)).ok,false);
 assert.equal((await h.send('LPSG_GALLERY_STORAGE_INIT',h.viewer,{legacy:{}})).ok,true);
 assert.equal((await h.send('LPSG_GALLERY_DOWNLOAD_QUEUE',{...h.viewer,tab:{id:9,incognito:true}},enqueue)).ok,false);
 const r=await h.send('LPSG_GALLERY_DOWNLOAD_QUEUE',h.viewer,enqueue);assert.equal(r.ok,true);assert.equal(r.value.jobs[0].status,'manual');
 assert.equal(h.persistent.store['lpsg:v1:download-queue'].jobs[0].scope,'thread:123');
 assert.equal((await h.send('LPSG_GALLERY_DOWNLOAD_QUEUE',{...h.viewer,tab:{id:11}},enqueue)).ok,false);
 const restarted=setup([],h.persistent,h.session);restarted.fail();assert.equal((await restarted.send('LPSG_GALLERY_DOWNLOAD_QUEUE',h.viewer,{action:'list'})).value.jobs.length,1);
 await restarted.removed(9);assert.equal((await restarted.send('LPSG_GALLERY_DOWNLOAD_QUEUE',h.viewer,{action:'list'})).ok,false);
});

test('X09 malformed envelopes never reach the privileged relay',async()=>{
  const h=setup();const request=h.protocol.createRequest('LPSG_GALLERY_SNAPSHOT',{offset:0,revision:-1});
  for(const patch of [{requestId:{}},{requestId:'x'.repeat(129)},{version:1},{payload:null},{payload:[]},{payload:'x'},{payload:new Date()},{action:'LPSG_GALLERY_SNAPSHOT\n'},{action:'LPSG_GALLERY_SNAPSHOT!'}]){
    const r=await h.receive({...request,...patch},h.viewer);assert.equal(r.ok,false);assert.equal(r.error,'invalid-envelope');
  }
  assert.equal(h.calls.length,0);assert.equal((await h.receive(request,h.viewer)).ok,true);
});
test('X09 diagnostics redact full media and extension URLs and escaped credential strings without changing explicit media URLs',()=>{
  const h=setup(),b=h.bridge;
  const url='https://fixture.test/path/file.jpg?token=private-secret';
  const log=b.redactDiagnostic(JSON.stringify({url,token:'token-value"secret',authorization:'Bearer xxx',count:4,extension:gallery}));
  for(const secret of ['private-secret','fixture.test/path','token-value','secret','Bearer xxx',token]) assert.ok(!log.includes(secret),secret);
  assert.equal(JSON.parse(log).count,4);assert.equal(b.mediaUrl(url),url);
  for(const bad of ['https://fixture.test/a\nb.jpg',' https://fixture.test/a.jpg','https://fixture.test/a\u0000.jpg'])assert.equal(b.mediaUrl(bad),'');
});
test('X09 private cache primitives never touch persistent IndexedDB',async()=>{
  const src=read('src/10-xenforo-scanner-cache.part.js');
  let touched=0;const ctx={privateGallery:true,openCacheDb(){touched++;throw Error('persistent cache forbidden');}};
  vm.runInNewContext(src.slice(src.indexOf('    async function getCacheRecord('),src.indexOf('    async function getCacheStats('))+'\nglobalThis.api={getCacheRecord,putCacheRecord,deleteCacheRecord,getAllCacheRecords,getCacheRecordsByIndex,deleteCacheRecords};',ctx);
  const a=ctx.api;assert.equal(await a.getCacheRecord('key'),null);await a.putCacheRecord({key:'key'});await a.deleteCacheRecord('key');assert.equal((await a.getAllCacheRecords()).length,0);assert.equal((await a.getCacheRecordsByIndex('jobId','id')).length,0);assert.equal(await a.deleteCacheRecords(['key']),0);assert.equal(touched,0);
});
test('X09 gallery-only accessibility code and restrictive CSP are explicit package inputs',()=>{
  assert.equal(manifest.content_security_policy,"script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  assert.match(read('src/gallery.html'),/name="referrer" content="no-referrer"/);assert.match(read('src/gallery.html'),/scripts\/gallery-a11y\.js/);
  assert.ok(!manifest.content_scripts[0].js.includes('scripts/gallery-a11y.js'));
});
