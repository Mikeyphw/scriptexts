import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
const context=vm.createContext({URL,TextEncoder});
vm.runInContext(fs.readFileSync(new URL('../src/scripts/storage.js',import.meta.url),'utf8'),context);
const S=context.LPSG_STORAGE, scope='thread:123', other='thread:456';
const now=1700000000000, favorite='pg_mf_favorites_'+scope, selection='pg_mf_selection_'+scope, pending='pg_mf_pending-zip_'+scope, history='pg_mf_zip-history_'+scope, summary='pg_zip_job_summary_v1_'+scope;
const rawId='image:https://example.test/image.png?token=private', hashed=S.mediaId(rawId), second=S.mediaId('video:other');
const record=(patch={})=>({version:1,thread:scope,status:'running',createdAt:now,sourceIds:[hashed,second],deliveredIds:[hashed],confirmedIds:[],parts:[{fileName:'part-001.zip',size:80,itemIds:[hashed],savedAt:now,state:'download-triggered'}],results:{[hashed]:{status:'download-triggered',bytes:80}},...patch});
function fixture(initial={}){
  const db={...initial},calls=[];let refuse=false;
  const area={async get(keys){calls.push(['get',keys]);return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>Object.hasOwn(db,k)).map(k=>[k,db[k]]));},async set(values){calls.push(['set',values]);if(refuse)throw Error('quota');Object.assign(db,structuredClone(values));},async remove(keys){calls.push(['remove',keys]);for(const k of Array.isArray(keys)?keys:[keys])delete db[k];}};
  return {db,calls,area,service:S.service(area,()=>now),refuse:(value=true)=>{refuse=value;}};
}
test('SHA-256 matches Node crypto for ASCII, multi-block, UTF-8 and URL inputs',()=>{
  for(const str of ['', 'abc', 'x'.repeat(1000), 'café 😀', rawId])assert.equal(S.sha256(str),createHash('sha256').update(str).digest('hex'));
  assert.equal(S.mediaId(rawId),'m:'+createHash('sha256').update(rawId).digest('hex'));
  assert.equal(S.scopeFor('https://www.lpsg.com/threads/example.123/page-2'),'thread:123');
  assert.equal(S.scopeFor('https://www.lpsg.com/threads/example.123/'),'thread:123');
  assert.equal(S.scopeFor('https://www.lpsg.com/threads/example.123suffix/').startsWith('page:'),true);
  assert.notEqual(S.scopeFor('https://www.lpsg.com/x'),S.scopeFor('https://www.lpsg.com/y'));
});
test('legacy read is allowlisted, hashes IDs before handoff, rejects untrusted ZIP state and other scopes',()=>{
  const legacy={pg_gallery_card_size:'large',pg_zip_grouping:'invalid',[favorite]:JSON.stringify([rawId,rawId]),[selection]:JSON.stringify([rawId]),[pending]:JSON.stringify(record()),['pg_mf_favorites_'+other]:JSON.stringify([rawId]),pg_working_url:'https://example.test/token',unknown:'secret'};
  const queried=[];const safe=S.readLegacy({getItem(k){queried.push(k);return legacy[k]??null;}},scope,false);
  assert.equal(safe.pg_gallery_card_size,'large');assert.equal(safe.pg_zip_grouping,undefined);assert.equal(safe[favorite],JSON.stringify([hashed]));
  assert.equal(safe[pending],undefined);assert.equal(safe['pg_mf_favorites_'+other],undefined);assert.ok(!JSON.stringify(safe).includes('https://'));
  assert.ok(!queried.includes('pg_working_url'));assert.ok(!queried.includes(pending));
  assert.equal(S.readLegacy({getItem(){throw Error('denied');}},scope,false).pg_gallery_card_size,undefined);
});
test('migration is serialized and idempotent, canonical values win, site confirmation never imported',async()=>{
  const f=fixture({[S.keyFor('pg_gallery_card_size')]:'compact'});let legacyCalls=0;
  const legacy=async()=>{legacyCalls++;return {pg_gallery_card_size:'large',pg_mf_data_saver:'true',[favorite]:JSON.stringify([rawId]),[pending]:JSON.stringify(record()),[history]:JSON.stringify([record()])};};
  const [a,b]=await Promise.all([f.service.init(scope,{pg_zip_grouping:'page'},legacy),f.service.init(scope,{},legacy)]);
  assert.equal(legacyCalls,1);assert.equal(a.pg_gallery_card_size,'compact');assert.equal(a.pg_zip_grouping,'page');assert.equal(a[favorite],JSON.stringify([hashed]));assert.equal(a[pending],undefined);assert.equal(a[history],undefined);assert.equal(JSON.stringify(a),JSON.stringify(b));
  assert.equal(f.db[S.marker('global')],true);assert.equal(f.db[S.marker(scope)],true);
  await f.service.write(scope,favorite,null,a[favorite]);const reopened=await S.service(f.area,()=>now).init(scope,{},legacy);assert.equal(reopened[favorite],undefined);assert.equal(legacyCalls,1);
});
test('extension-origin checkpoint migration preserves only valid record fields and user-confirmed membership',async()=>{
  const f=fixture();const legacy=record({sourceIds:[rawId],deliveredIds:[rawId],confirmedIds:[rawId],parts:[{fileName:'part.zip',size:10,itemIds:[rawId],savedAt:now,state:'user-confirmed',url:'https://private.example'}],results:{[rawId]:{status:'download-triggered',bytes:10,url:'secret'}},credentials:'secret'});
  const a=await f.service.init(scope,{[pending]:JSON.stringify(legacy)},async()=>({}));const clean=JSON.parse(a[pending]);
  assert.deepEqual(clean.sourceIds,[hashed]);assert.deepEqual(clean.confirmedIds,[hashed]);assert.equal(clean.parts[0].state,'user-confirmed');assert.equal(clean.credentials,undefined);assert.ok(!a[pending].includes('https:'));assert.ok(!a[pending].includes('secret'));
});
test('invalid records, forged confirmations, oversized arrays, unsafe names and cross-thread keys refused',async()=>{
  const f=fixture();await f.service.init(scope,{},async()=>({}));
  for(const patch of [{thread:other},{createdAt:now+100000},{createdAt:now-8*86400000},{confirmedIds:[hashed]},{deliveredIds:[second]},{parts:[{fileName:'../x.zip',size:2,itemIds:[hashed],savedAt:now,state:'download-triggered'}]},{sourceIds:[rawId]},{sourceIds:Array(5001).fill(hashed)},{results:{__proto__:{},[second]:{status:'bogus',bytes:0}}}])await assert.rejects(f.service.write(scope,pending,JSON.stringify(record(patch)),null),/invalid-storage-value/);
  await assert.rejects(f.service.write(scope,'pg_mf_favorites_'+other,JSON.stringify([hashed]),null),/invalid-storage-key/);
  await assert.rejects(f.service.write(scope,'pg_working_url:'+scope,rawId,null),/invalid-storage-key/);
  assert.equal(Object.hasOwn(f.db,S.keyFor(pending)),false);
});
test('migration failure leaves markers unset and later retry works without overwriting canonical data',async()=>{
  const f=fixture();f.refuse();await assert.rejects(f.service.init(scope,{},async()=>({pg_mf_data_saver:'true'})),/quota/);assert.equal(f.db[S.marker(scope)],undefined);assert.equal(f.db[S.marker('global')],undefined);
  f.refuse(false);const values=await f.service.init(scope,{},async()=>({pg_mf_data_saver:'true'}));assert.equal(values.pg_mf_data_saver,'true');assert.equal(f.db[S.marker(scope)],true);
});
test('expired checkpoints, old history and invalid persisted fields are physically pruned on open',async()=>{
  const f=fixture({[S.keyFor('pg_mf_retention_days')]:'1',[S.keyFor(pending)]:JSON.stringify(record({createdAt:now-2*86400000})),[S.keyFor(history)]:JSON.stringify([record({createdAt:now-2*86400000}),record()]),[S.keyFor(summary)]:JSON.stringify({status:'running',updatedAt:now-2*86400000})});
  const values=await f.service.init(scope,{},async()=>({}));assert.equal(values[pending],undefined);assert.equal(values[summary],undefined);assert.equal(JSON.parse(values[history]).length,1);assert.equal(f.db[S.keyFor(pending)],undefined);assert.equal(JSON.parse(f.db[S.keyFor(history)]).length,1);
});
test('session-only favorites cannot be resurrected from legacy or another gallery',async()=>{
  const f=fixture({[S.keyFor('pg_mf_session_favorites')]:'true',[S.keyFor(favorite)]:JSON.stringify([hashed])});const values=await f.service.init(scope,{},async()=>({[favorite]:JSON.stringify([rawId])}));assert.equal(values[favorite],undefined);assert.equal(f.db[S.keyFor(favorite)],undefined);
  await assert.rejects(f.service.write(scope,favorite,JSON.stringify([hashed]),null),/session-only/);
  await f.service.write(scope,'pg_mf_session_favorites','false',null);assert.equal((await f.service.init(scope,{},async()=>({[favorite]:JSON.stringify([rawId])})))[favorite],undefined);
});
test('collection conflicts reject stale updates, global preferences remain independent',async()=>{
  const f=fixture();await f.service.init(scope,{},async()=>({}));const first=JSON.stringify([hashed]);await f.service.write(scope,favorite,first,null);
  await assert.rejects(f.service.write(scope,favorite,JSON.stringify([second]),null),/storage-conflict/);assert.equal(f.db[S.keyFor(favorite)],first);
  await f.service.write(scope,'pg_gallery_card_size','large',null);await f.service.write(other,'pg_gallery_card_size','compact',null);assert.equal((await S.loadGlobal(f.area)).pg_gallery_card_size,'compact');
});
test('client coalesces pending writes, acknowledges only persisted values and flushes on close',async()=>{
  const f=fixture();const initial=await f.service.init(scope,{},async()=>({}));const errors=[];let writes=0;const c=S.client(initial,scope,(key,v,expected)=>{writes++;return f.service.write(scope,key,v,expected);},x=>errors.push(x));
  const p1=c.setItem(selection,JSON.stringify([hashed])),p2=c.setItem(selection,JSON.stringify([hashed,second]));assert.equal(p1,p2);assert.equal(c.getItem(selection),JSON.stringify([hashed,second]));assert.equal(await p1,true);assert.equal(writes,1);assert.equal(await c.flush(),true);
  const k='pg_working_url:'+scope+':'+hashed;await c.setItem(k,'https://private.example/secret');assert.equal(c.getItem(k),'https://private.example/secret');assert.equal(writes,1);assert.ok(!JSON.stringify(f.db).includes('private.example'));
  f.refuse();assert.equal(await c.setItem('pg_gallery_card_size','large'),false);assert.equal(c.getItem('pg_gallery_card_size'),'large');assert.equal(await c.flush(),false);assert.deepEqual(errors,['quota']);
});
