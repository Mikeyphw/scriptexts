import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = name => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const gallery = read('30-media-renderer-lightbox.part.js');
const controls = read('20-gallery-controls.part.js');
const mobile = read('45-mobile-first.part.js');
const scanner = read('10-xenforo-scanner-cache.part.js');
const between = (text, a, b) => text.slice(text.indexOf(a), text.indexOf(b));
function fixture() {
    const mediaById = new Map(Array.from({length:5000}, (_,i) => [`m${i}`, {id:`m${i}`,type:i%2?'video':'image',pageNumber:1+Math.floor(i/50),orderIndex:i,src:`https://fixture.test/item-${i}.jpg`,likeCount:5000-i,durationSeconds:i}]));
    const state = {mediaById,selectedMediaIds:new Set(),mediaRevision:0,selectionRevision:0,filter:'all',pageFilter:'all',gallerySearch:'',gallerySort:'likes-desc',filteredMedia:[],selectedOnly:false,groupByPage:false,gallerySearchTimer:null};
    const mobileUX={favoritesOnly:false,recentOnly:false,favorites:new Set(),recent:new Set()};
    const pageSelect={replacements:0,value:'all',replaceChildren(...nodes){this.nodes=nodes;this.replacements++;}};
    const count={textContent:''}, timers=new Map(), toasts=[], writes=[]; let next=0, renders=0, syncs=0;
    const ctx={state,mobileUX,document:{getElementById:()=>count,querySelectorAll:selector=>selector.startsWith('#pg-page-filter')?[pageSelect]:[]},Option:function(text,value){this.text=text;this.value=value;},config:{searchDebounceMs:120},setTimeout:fn=>{timers.set(++next,fn);return next;},clearTimeout:id=>timers.delete(id),preferences:{setItem:(...args)=>writes.push(args)},formatDuration:String,getExtension:()=>'.jpg',isMobileLayout:()=>true,syncRenderedSelectionState:()=>syncs++,updateSelectionSummary:()=>{},renderGrid:()=>{renders++;ctx.api.cancelGallerySearchTimer();ctx.api.refreshPageNavigationControls();state.filteredMedia=ctx.api.getFilteredMedia();},showToast:(...a)=>toasts.push(a),mobileThreadKey:()=> 'selection',mobileStorageWrite:async (...a)=>{writes.push(a);return true;},getDurationCacheKey:()=> 'duration'};
    vm.runInNewContext(between(gallery,'    function getAllMedia()','    function reorderForColumns(')+between(controls,'    function getValidGallerySort(','    function focusGallerySearch(')+between(controls,'    function selectionChangeRequiresGridRender(','    function syncRenderedSelectionState(')+between(controls,'    function commitBulkSelection(','    function selectByPredicate(')+controls.slice(controls.indexOf('    function invalidateMediaCaches()'))+between(mobile,'    async function mobileSaveSelection()','    function mobileRestoreSelection()')+between(scanner,'    function saveCachedVideoDuration(','    function formatDuration(')+'\nglobalThis.api={getFilteredMedia,getSortedMedia,getGalleryPages,refreshPageNavigationControls,setGallerySearch,cancelGallerySearchTimer,resetGalleryFilters,selectVisibleMedia,deselectVisibleMedia,invalidateMediaCaches,invalidateSelectionCaches,mobileSaveSelection,saveCachedVideoDuration};',ctx);
    return {state,mobileUX,pageSelect,count,timers,writes,toasts,api:ctx.api,get renders(){return renders;},get syncs(){return syncs;},flush(){for(const [id,fn] of [...timers]){timers.delete(id);fn();}}};
}
test('5000-item search reuses one sorted catalog and coalesces input',()=>{
    const f=fixture(), a=f.api, sorted=a.getSortedMedia('likes-desc');
    assert.equal(sorted.length,5000);assert.equal(sorted[0].id,'m0');
    for(const text of ['item-','item-4','item-49','item-4999']) a.setGallerySearch(text);
    assert.equal(f.timers.size,1);assert.equal(f.renders,0);assert.equal(f.count.textContent,'Updating results…');
    f.flush();assert.equal(f.renders,1);assert.equal(f.state.filteredMedia.length,1);assert.equal(f.state.filteredMedia[0].id,'m4999');assert.equal(a.getSortedMedia('likes-desc'),sorted);
});
test('page options keep identity when only media metadata changes; vanished page resets',()=>{
    const f=fixture(),a=f.api; a.refreshPageNavigationControls();const pages=a.getGalleryPages();assert.equal(pages.length,100);assert.equal(f.pageSelect.replacements,1);
    a.invalidateMediaCaches();a.refreshPageNavigationControls();assert.equal(a.getGalleryPages(),pages);assert.equal(f.pageSelect.replacements,1);
    f.state.pageFilter='100';for(let i=4950;i<5000;i++)f.state.mediaById.delete(`m${i}`);a.invalidateMediaCaches();a.refreshPageNavigationControls();assert.equal(f.state.pageFilter,'all');assert.equal(f.pageSelect.replacements,2);
});
test('bulk select and deselect use latest query, not stale rendered items',()=>{
    const f=fixture(),a=f.api;f.state.filteredMedia=a.getFilteredMedia();a.setGallerySearch('item-4999');a.selectVisibleMedia();assert.deepEqual([...f.state.selectedMediaIds],['m4999']);assert.equal(f.timers.size,0);assert.equal(f.renders,1);
    a.setGallerySearch('item-0.jpg');a.deselectVisibleMedia();assert.deepEqual([...f.state.selectedMediaIds],['m4999']);a.setGallerySearch('item-4999');a.deselectVisibleMedia();assert.equal(f.state.selectedMediaIds.size,0);
});
test('selected-only and selected sort invalidate correctly without changing normal sort catalog',()=>{
    const f=fixture(),a=f.api;const sorted=a.getSortedMedia('likes-desc');f.state.selectedOnly=true;assert.equal(a.getFilteredMedia().length,0);f.state.selectedMediaIds.add('m3');a.invalidateSelectionCaches();assert.equal(a.getFilteredMedia()[0].id,'m3');assert.equal(a.getSortedMedia('likes-desc'),sorted);
    f.state.selectedOnly=false;f.state.gallerySort='selected';assert.equal(a.getFilteredMedia()[0].id,'m3');f.state.selectedMediaIds.clear();f.state.selectedMediaIds.add('m4');a.invalidateSelectionCaches();assert.equal(a.getFilteredMedia()[0].id,'m4');
});
test('duration updates invalidate sorted metadata and query indexes; filters reset atomically',()=>{
    const f=fixture(),a=f.api;f.state.gallerySort='duration-desc';assert.equal(a.getFilteredMedia()[0].id,'m4999');a.saveCachedVideoDuration(f.state.mediaById.get('m1'),10000);assert.equal(a.getFilteredMedia()[0].id,'m1');
    f.state.selectedOnly=true;f.state.groupByPage=true;f.state.pageFilter='2';f.mobileUX.favoritesOnly=true;a.setGallerySearch('zz');a.resetGalleryFilters();assert.equal(f.renders,1);assert.equal(f.timers.size,0);assert.equal(f.state.filteredMedia.length,5000);assert.equal(f.state.gallerySort,'scan');assert.equal(f.state.selectedOnly,false);assert.equal(f.state.groupByPage,false);assert.equal(f.mobileUX.favoritesOnly,false);
});
test('saved selection over capacity is refused without truncating existing persisted data',async()=>{
    const f=fixture(),a=f.api;f.state.selectedMediaIds=new Set(f.state.mediaById.keys());await a.mobileSaveSelection();assert.equal(f.writes.length,1);assert.equal(f.writes[0][1].length,5000);f.state.selectedMediaIds.add('extra');await a.mobileSaveSelection();assert.equal(f.writes.length,1);assert.match(f.toasts.at(-1)[1],/5,000/);
});
