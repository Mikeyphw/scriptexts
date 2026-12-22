import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const gallery = fs.readFileSync(new URL('../src/30-media-renderer-lightbox.part.js',import.meta.url),'utf8');
const controls = fs.readFileSync(new URL('../src/20-gallery-controls.part.js',import.meta.url),'utf8');
const model = vm.runInNewContext(gallery.slice(gallery.indexOf('    function buildMobileVirtualRows('), gallery.indexOf('    function releaseGalleryCards('))+'\n;({buildMobileVirtualRows,mobileVirtualRowAt,mobileVirtualWindow})');
const items = Array.from({length:5000},(_,i)=>({id:`m${i}`,pageNumber:1+Math.floor(i/37)}));
const flat = x=>Array.from(x);
test('deterministic row geometry retains all 5000 indices and accurate partial rows',()=>{
  for(const width of [280,370,824,1400]) for(const size of [132,170,220,280]) {
    const l=model.buildMobileVirtualRows(items,width,size,false);
    assert.equal(l.rows.flatMap(r=>flat(r.indices)).length,items.length);
    for(let i=0;i<items.length;i++) assert.ok(l.rows[l.indexRows[i]].indices.includes(i));
    assert.equal(l.height,l.rows.at(-1).top+l.rows.at(-1).height);
    for(let i=1;i<l.rows.length;i++) assert.equal(l.rows[i].top,l.rows[i-1].top+l.rows[i-1].height+l.gap);
    assert.ok(l.columns>=1 && l.columns<=12);
  }
});
test('window covers visible rows with bounded overscan at every scroll offset',()=>{
  for(const grouped of [false,true]) for(const width of [280,370,824,1400]) {
    const l=model.buildMobileVirtualRows(items,width,132,grouped);
    for(let offset=0;offset<l.height;offset+=779) for(const low of [true,false]){
      const [s,e]=model.mobileVirtualWindow(l,offset,844,low);
      assert.ok(s>=0 && e<=l.rows.length && s<e);
      assert.ok(s<=model.mobileVirtualRowAt(l.rows,offset));
      assert.ok(e>model.mobileVirtualRowAt(l.rows,offset+844));
      assert.ok(l.rows.slice(s,e).reduce((n,r)=>n+r.indices.length,0)<=(low?120:240));
    }
  }
  assert.deepEqual(flat(model.mobileVirtualWindow(model.buildMobileVirtualRows([],320,132,false),0,800,false)),[0,0]);
});
test('grouped partial rows do not mix page identities, and headings are retained at exact boundaries',()=>{
  const l=model.buildMobileVirtualRows(items,824,132,true);
  let page=0;
  for(const r of l.rows){
    if(r.heading){page++;assert.equal(r.heading,`Page ${page}`);assert.equal(r.height,38);}
    else assert.ok(r.indices.every(i=>items[i].pageNumber===page));
  }
  assert.equal(page,Math.ceil(items.length/37));
});
function retryFixture(){
  const timers=new Map();let id=0;const ctx={config:{retryDelay:10},setTimeout:f=>{timers.set(++id,f);return id;},clearTimeout:i=>timers.delete(i)};
  vm.runInNewContext(controls.slice(controls.indexOf('    const retryQueue = [];'),controls.indexOf('    function setStatusOverlay('))+'\n;globalThis.api={queueRetry,cancelGalleryImageRetry,clearGalleryImageRetries};',ctx);
  return {api:ctx.api,timers,flush(){const entry=timers.entries().next().value;if(entry){timers.delete(entry[0]);entry[1]();}}};
}
test('evicted thumbnail retries are cancelled, queued live cards still retry, teardown prevents replay',()=>{
  const f=retryFixture(),a={isConnected:true},b={isConnected:true},c={isConnected:true};
  f.api.queueRetry(a,'https://example.test/a',1);f.api.queueRetry(b,'https://example.test/b',1);f.api.queueRetry(c,'https://example.test/c',1);
  f.api.cancelGalleryImageRetry(a);f.api.cancelGalleryImageRetry(b);assert.equal(f.timers.size,1);f.flush();
  assert.equal(a.src,undefined);assert.equal(b.src,undefined);assert.match(c.src,/c\?retry=/);
  f.api.queueRetry(a,'https://example.test/a',1);f.api.clearGalleryImageRetries();assert.equal(f.timers.size,0);f.flush();assert.equal(a.src,undefined);
});
test('detached images are never queued or assigned a retry URL',()=>{
  const f=retryFixture(),a={isConnected:false},b={isConnected:true};f.api.queueRetry(a,'a',1);assert.equal(f.timers.size,0);
  f.api.queueRetry(b,'b',1);b.isConnected=false;f.flush();assert.equal(b.src,undefined);assert.equal(f.timers.size,0);
});
