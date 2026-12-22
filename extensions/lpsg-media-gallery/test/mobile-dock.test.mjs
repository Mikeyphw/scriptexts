import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const mobile = fs.readFileSync(new URL('../src/45-mobile-first.part.js', import.meta.url), 'utf8');
const controls = fs.readFileSync(new URL('../src/20-gallery-controls.part.js', import.meta.url), 'utf8');
function fixture() {
  const buttons = {};
  const document = {activeElement: null};
  for (const name of ['gallery','search','select','done','visible','clear','zip','downloads','more']) {
    buttons[name] = {hidden:false, disabled:false, dataset:{mf:name,mfMode:['gallery','search','select'].includes(name)?'gallery':'selection'}, attributes:{}, setAttribute(k,v){this.attributes[k]=v;}, focus(){document.activeElement=this;}};
  }
  const counts = [{},{}], status = {};
  const dock = {querySelectorAll(s){return s==='[data-mf-count]'?counts:Object.values(buttons).slice(0,6);}, querySelector(s){return s==='#pg-mf-download-status'?status:buttons[s.match(/'([^']+)'/)[1]];}, contains(n){return Object.values(buttons).includes(n);}};
  document.getElementById = id => id==='pg-mf-nav'?dock:null;
  const state = {selectedMediaIds:new Set(['a','b']), filteredMedia:[{id:'a'}], selectionMode:false, zipRunning:false, zipPaused:false, autoSelectNewMedia:true};
  let bulk=0;
  const context = {document,state,isMobileLayout:()=>true,commitBulkSelection:()=>{bulk++;}};
  const clear = controls.slice(controls.indexOf('    function deselectAllMedia('),controls.indexOf('    function selectVisibleMedia('));
  vm.runInNewContext(mobile+'\n'+clear+'\n;globalThis.api={mobileUpdateDock,deselectAllMedia};',context);
  return {state,buttons,counts,status,document,api:context.api,bulk:()=>bulk};
}
test('gallery and selection share one dock with persistent job controls and exact accessible counts',()=>{
  const f=fixture(); f.api.mobileUpdateDock();
  assert.deepEqual(Object.keys(f.buttons).filter(k=>!f.buttons[k].hidden),['gallery','search','select','zip','downloads','more']);
  f.document.activeElement=f.buttons.select; f.state.selectionMode=true; f.api.mobileUpdateDock();
  assert.deepEqual(Object.keys(f.buttons).filter(k=>!f.buttons[k].hidden),['done','visible','clear','zip','downloads','more']);
  assert.equal(f.document.activeElement,f.buttons.done); assert.equal(f.counts[1].textContent,'2');
  assert.equal(f.buttons.done.attributes['aria-label'],'Done editing, 2 selected');
  f.state.selectionMode=false; f.api.mobileUpdateDock(); assert.equal(f.document.activeElement,f.buttons.select);
});
test('clearing the contextual selection leaves editing active; legacy clear still exits',()=>{
  const f=fixture(); f.state.selectionMode=true; f.api.deselectAllMedia(true); f.api.mobileUpdateDock();
  assert.equal(f.state.selectionMode,true); assert.equal(f.state.autoSelectNewMedia,false); assert.equal(f.bulk(),1);
  assert.equal(f.buttons.zip.disabled,true); assert.equal(f.buttons.clear.disabled,true); assert.equal(f.buttons.visible.disabled,false);
  f.state.selectedMediaIds.add('a'); f.api.mobileUpdateDock(); assert.equal(f.buttons.zip.disabled,false);
  f.api.deselectAllMedia({type:'click'}); assert.equal(f.state.selectionMode,false);
});
test('ZIP cannot be launched empty or concurrently; job controls stay reachable in either mode',()=>{
  const f=fixture(); f.state.zipRunning=true; f.api.mobileUpdateDock();
  assert.equal(f.buttons.zip.disabled,true); assert.equal(f.status.textContent,'Running'); assert.equal(f.buttons.downloads.hidden,false);
  f.state.zipPaused=true; f.state.selectionMode=true; f.api.mobileUpdateDock(); assert.equal(f.status.textContent,'Paused'); assert.match(f.buttons.downloads.attributes['aria-label'],/paused/);
  f.state.zipRunning=false; f.state.zipPaused=false; f.state.filteredMedia=[]; f.api.mobileUpdateDock();
  assert.equal(f.buttons.zip.disabled,false); assert.equal(f.buttons.visible.disabled,true); assert.equal(f.status.textContent,'Downloads');
});
