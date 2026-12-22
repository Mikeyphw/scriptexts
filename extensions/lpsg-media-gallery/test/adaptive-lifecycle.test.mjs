import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = name => fs.readFileSync(new URL(`../src/${name}.part.js`, import.meta.url), 'utf8');
const integration = read('50-integration-init');
const scanner = read('10-xenforo-scanner-cache');
const piece = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));
function harness() {
    let seq = 0, saver = false, responses = [], pending = null;
    const timers = new Map(), calls = [], ui = [], media = [];
    const status = {textContent: '', hidden: true};
    const state = {scanRunning: false, zipRunning: false, container: null};
    const ctx = {
        isAndroid:false, isThreadPage:()=>true, state, document: {visibilityState: 'visible', getElementById: () => status},
        navigator: {deviceMemory: 8, connection: {effectiveType: '4g'}},
        mobileStorageRead: () => saver, LPSG_BRIDGE: {BATCH: 128, item: x => x},
        galleryContext: {call: async (type, args) => {
            calls.push([type, args]);
            if (type === 'LPSG_GALLERY_SCAN') return {accepted:true};
            const answer = responses.shift();
            if (answer instanceof Error) throw answer;
            return typeof answer === 'function' ? answer(args) : answer;
        }},
        addMediaItems: items => media.push(...items),
        setActionButtonsDisabled: value => ui.push(['disabled',value]),
        setCancelButtonVisible: value => ui.push(['cancel',value]),
        setProgress: (...args) => ui.push(['progress',...args]),
        clearProgress: () => ui.push(['clear']),
        setTimeout: (fn, delay) => {timers.set(++seq,{fn,delay}); return seq;},
        clearTimeout: id => timers.delete(id),
    };
    const code = piece(integration,'    let galleryRevision =','    function sourceRefreshCurrent(') +
        piece(integration,'    function gallerySourceStatus(', '    async function galleryCloseTab(');
    const api = vm.runInNewContext(code + '\n;({galleryRefresh,scheduleGalleryPoll,galleryPollDelay,galleryConstrainedPolling,galleryRequestScan,get revision(){return galleryRevision},get quiet(){return galleryIdlePolls},get connected(){return gallerySourceConnected}})',ctx);
    return {api,ctx,ui,media,calls,timers,setSaver:v=>saver=v, enqueue:(...r)=>responses.push(...r), async tick() {assert.equal(timers.size,1); const [id,t] = timers.entries().next().value;timers.delete(id);await t.fn();},get delay(){assert.equal(timers.size,1);return timers.values().next().value.delay;}};
}
const snapshot = (revision, fields={}) => ({revision,total:0,lastPage:1,scanning:false,scanStarted:true,failed:0,progress:{message:'',current:0,total:0},items:[],next:null,...fields});
test('visible idle polling backs off within source lease, avoids redundant controls, and accelerates on changed data', async () => {
    const h=harness();h.enqueue(snapshot(1));await h.api.galleryRefresh();h.api.scheduleGalleryPoll();assert.equal(h.delay,2000);const writes=h.ui.length;
    for(const delay of [4000,8000,16000,30000,30000]){h.enqueue(snapshot(1,{unchanged:true}));await h.tick();assert.equal(h.delay,delay);assert.equal(h.ui.length,writes);}
    h.enqueue(snapshot(2,{items:[{id:'one'}],total:1}));await h.tick();assert.equal(h.delay,2000);assert.equal(h.media.length,1);assert.equal(h.ui.length,writes);
    h.enqueue(snapshot(2,{scanning:true,progress:{message:'Scanning',current:1,total:5}}));await h.tick();assert.equal(h.delay,2000);assert.equal(h.ui.at(-1)[0],'progress');
    const n=h.ui.length;h.enqueue(snapshot(2,{scanning:true,progress:{message:'Scanning',current:1,total:5}}));await h.tick();assert.equal(h.ui.length,n);assert.equal(h.delay,2000);
});
test('network hints and explicit data saver slow only idle polling; active scan remains responsive',()=>{
    const h=harness();assert.equal(h.api.galleryConstrainedPolling(),false);h.ctx.navigator.connection.effectiveType='3g';assert.equal(h.api.galleryConstrainedPolling(),true);assert.equal(h.api.galleryPollDelay(false,0,true),4000);assert.equal(h.api.galleryPollDelay(true,4,true),2000);h.ctx.navigator.connection.effectiveType='4g';h.ctx.navigator.deviceMemory=2;assert.equal(h.api.galleryConstrainedPolling(),true);h.ctx.navigator.deviceMemory=8;h.setSaver(true);assert.equal(h.api.galleryConstrainedPolling(),true);
});
test('hidden in-flight snapshot stops at batch boundary and visible refresh restarts without losing items',async()=>{
    const h=harness();h.enqueue(()=>{h.ctx.document.visibilityState='hidden';return snapshot(4,{items:[{id:'first'}],total:2,next:1});});await h.api.galleryRefresh();assert.equal(h.calls.length,1);assert.equal(h.api.revision,-1);h.api.scheduleGalleryPoll();assert.equal(h.timers.size,0);
    h.ctx.document.visibilityState='visible';h.enqueue(snapshot(4,{items:[{id:'first'}],total:2,next:1}),snapshot(4,{items:[{id:'second'}],total:2}));await h.api.galleryRefresh();assert.equal(h.calls[1][1].offset,0);assert.equal(h.calls[1][1].revision,-1);assert.equal(h.calls[2][1].offset,1);assert.equal(h.api.revision,4);assert.equal(h.media.at(-1).id,'second');
});
test('poll timer firing after hide does not contact source, and explicit scan resets idle wait',async()=>{
    const h=harness();h.enqueue(snapshot(1));await h.api.galleryRefresh();h.api.scheduleGalleryPoll();h.ctx.document.visibilityState='hidden';await h.tick();assert.equal(h.calls.length,1);assert.equal(h.timers.size,0);
    h.ctx.document.visibilityState='visible';h.enqueue(snapshot(1));await h.api.galleryRefresh();h.api.scheduleGalleryPoll();assert.equal(h.delay,4000);h.enqueue(snapshot(1,{scanning:true}));await h.api.galleryRequestScan('all');assert.equal(h.delay,2000);assert.equal(h.calls.at(-2)[0],'LPSG_GALLERY_SCAN');
});
test('source failure backs off without repeatedly resetting controls, then restores status on reconnection',async()=>{
    const h=harness();h.enqueue(snapshot(1));await h.api.galleryRefresh();h.api.scheduleGalleryPoll();h.enqueue(new Error('closed'));await h.tick();assert.equal(h.api.connected,false);assert.equal(h.delay,4000);const writes=h.ui.length;h.enqueue(new Error('closed'));await h.tick();assert.equal(h.ui.length,writes);assert.equal(h.delay,8000);h.enqueue(snapshot(1));await h.tick();assert.equal(h.api.connected,true);assert.equal(h.delay,2000);assert.equal(h.ctx.document.getElementById().textContent,'');
});
test('mutation batching has a fixed deadline and skips detached roots',()=>{
    const pending=new Set(),timers=new Map(),roots=[];let seq=0;
    const ctx={state:{pendingRoots:pending,debounceTimer:null,lastKnownPage:1},config:{observerDebounceMs:250},isSourceDocument:true,sourceDocumentStillBound:()=>true,getThreadInfo:()=>({currentPage:1}),scanMedia:root=>{roots.push(root);return[];},addMediaItems:()=>0,setTimeout:fn=>{timers.set(++seq,fn);return seq;}};
    const schedule=vm.runInNewContext(piece(integration,'    function schedulePagetualScan(', '    function startPagetualObserver(')+'\n;schedulePagetualScan',ctx);
    const a={isConnected:true},b={isConnected:false};schedule([a]);const id=ctx.state.debounceTimer;for(let i=0;i<30;i++)schedule([a,b]);assert.equal(ctx.state.debounceTimer,id);assert.equal(timers.size,1);timers.get(id)();assert.equal(ctx.state.debounceTimer,null);assert.deepEqual(roots,[a]);assert.equal(pending.size,0);schedule([a]);assert.notEqual(ctx.state.debounceTimer,id);
});
test('speculative duration probing stops at next item on background or slow network, explicit request survives',async()=>{
    const videos=Array.from({length:3},(_,i)=>({id:i,type:'video'}));const probes=[];let waiting, saver=false;
    const ctx={document:{visibilityState:'visible'},navigator:{connection:{effectiveType:'4g'},deviceMemory:8},state:{},mobileStorageRead:()=>saver,getAllMedia:()=>videos,loadCachedVideoDuration:()=>null,HTMLVideoElement:class {},probeVideoDuration:async item=>{probes.push(item.id);if(item.id===0&&!waiting)await new Promise(r=>waiting=r);return 3;},saveCachedVideoDuration:(item,n)=>item.durationSeconds=n,updateDesktopStatus(){},updateSelectionSummary(){},updateDesktopOverview(){},addDebugLog(){},scheduleThreadMetadataCacheSave(){},setTimeout:fn=>fn()};
    const hydrate=vm.runInNewContext(piece(scanner,'    async function hydrateVideoDurations(', '    function getBlobCacheKey(')+'\n;hydrateVideoDurations',ctx);
    const first=hydrate('sort');assert.deepEqual(probes,[0]);ctx.document.visibilityState='hidden';await hydrate('button');assert.equal(ctx.state.videoDurationHydrationQueued,'manual');waiting();await first;for(let i=0;i<12;i++)await Promise.resolve();assert.deepEqual(probes,[0,1,2]);assert.equal(ctx.state.videoDurationHydrationRunning,false);
    videos.forEach(v=>delete v.durationSeconds);ctx.document.visibilityState='visible';ctx.navigator.connection.effectiveType='2g';await hydrate('sort');assert.equal(probes.length,3);await hydrate('manual');assert.equal(probes.length,6);
});

const mobile = read('45-mobile-first');
const archive = read('40-download-archive-network');
function zipFixture(){
    const state={zipRunning:true,zipPaused:true,zipAbortController:new AbortController()};
    const ctx={state,DOMException,setZipControlButtonsVisible(){},showToast(){},buildZipToastActions:()=>[],addDebugLog(){}};
    const code=piece(mobile,'    const mobileUX =','    function mobileStorageRead(')+
        piece(mobile,'    async function mobileWaitForPartSaved(', '    async function mobileSaveSelection(')+
        piece(archive,'    async function waitIfZipPaused(', '    async function fetchFirstAvailableBlob(')+
        piece(archive,'    function toggleZipPause(', '    function cancelZipDownload(');
    const api=vm.runInNewContext(code+'\n;({mobileUX,zipWaiters,notifyZipLifecycle,waitForZipCondition,mobileWaitForPartSaved,waitIfZipPaused,toggleZipPause})',ctx);
    return {api,state};
}
test('paused ZIP wakes only when explicitly resumed or cancelled, without interval timers',async()=>{
    const {api,state}=zipFixture();let done=false;
    const wait=api.waitIfZipPaused().then(()=>done=true);assert.equal(api.zipWaiters.size,1);api.notifyZipLifecycle();await Promise.resolve();assert.equal(done,false);
    api.toggleZipPause();await wait;assert.equal(done,true);assert.equal(api.zipWaiters.size,0);
    api.toggleZipPause();const cancelled=api.waitIfZipPaused();state.zipAbortController.abort();await assert.rejects(cancelled,{name:'AbortError'});assert.equal(api.zipWaiters.size,0);await assert.rejects(api.waitIfZipPaused(),{name:'AbortError'});
});
test('save-confirmation wait requires the committed confirmation and completion of the confirmation transaction',async()=>{
    const {api,state}=zipFixture();const part={fileName:'test.zip',state:'download-triggered'};api.mobileUX.currentJob={parts:[part]};let done=false;
    const wait=api.mobileWaitForPartSaved(part,state.zipAbortController.signal).then(()=>done=true);assert.equal(api.zipWaiters.size,1);api.mobileUX.confirmingPart=true;part.state='user-confirmed';api.notifyZipLifecycle();await Promise.resolve();assert.equal(done,false);
    api.mobileUX.confirmingPart=false;api.notifyZipLifecycle();await wait;assert.equal(api.zipWaiters.size,0);assert.equal(done,true);
    part.state='download-triggered';const cancelled=api.mobileWaitForPartSaved(part,state.zipAbortController.signal);state.zipAbortController.abort();await assert.rejects(cancelled,{name:'AbortError'});assert.equal(api.zipWaiters.size,0);
});

test('source catalog preserves transferred metadata without retaining DOM nodes',()=>{
    const ctx={isSourceDocument:true,state:{mediaById:new Map(),autoSelectNewMedia:false},getStableMediaId:item=>item.src,loadCachedWorkingUrl:()=>null,buildMediaSearchText:item=>item.src,getUniqueVideoUrls:urls=>[...new Set(urls)],invalidateMediaCaches(){},scheduleThreadMetadataCacheSave(){},updateFloatingButtonLabel(){}};
    const add=vm.runInNewContext(piece(scanner,'    function addMediaItems(', '    function unlockVideos(')+'\n;addMediaItems',ctx);
    const item={src:'https://fixture.invalid/image.jpg',thumb:'thumb',el:{ownerDocument:{}}};assert.equal(add([item]),1);const stored=ctx.state.mediaById.get(item.src);assert.equal(stored.el,null);assert.equal(stored.thumb,'thumb');add([{...item,poster:'poster'}]);assert.equal(stored.el,null);assert.equal(stored.poster,'poster');assert.ok(item.el.ownerDocument);
    ctx.isSourceDocument=false;const other={src:'other',el:{}};add([other]);assert.equal(ctx.state.mediaById.get(other.src).el,other.el);
});

test('source video initialization is independent of gallery lease; dynamic posters are batched and teardown cancels pending work',()=>{
    const timers=new Map(), hydrated=[];let seq=0, observe, disconnected=false;
    const posterParent={isConnected:true,closest:()=>null,querySelectorAll:()=>[]};
    const poster={isConnected:true,parentElement:posterParent,closest:()=>poster,querySelectorAll:()=>[]};
    const body={isConnected:true,closest:()=>null,querySelectorAll:()=>[poster]};
    class Element {}
    const added=Object.assign(new Element(),{isConnected:true,closest:()=>poster,querySelectorAll:()=>[]});
    const ctx={document:{body},HTMLElement:Element,sourceDocumentStillBound:()=>true,getThreadInfo:()=>({currentPage:3}),unlockVideos:(node,page)=>hydrated.push([node,page]),setTimeout:fn=>{timers.set(++seq,fn);return seq;},clearTimeout:id=>timers.delete(id),MutationObserver:class{constructor(fn){observe=fn;}observe(){}disconnect(){disconnected=true;}}};
    const api=vm.runInNewContext(piece(integration,'    let sourceVideoObserver =','    // Snapshot deltas')+'\n;({startSourceVideoObserver,stopSourceVideoObserver})',ctx);
    const flush=()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn();};
    api.startSourceVideoObserver();assert.equal(timers.size,1);flush();assert.deepEqual(hydrated,[[posterParent,3]]);
    observe([{type:'childList',addedNodes:[added,added]}]);assert.equal(timers.size,1);flush();assert.equal(hydrated.length,2);
    observe([{type:'attributes',target:added}]);api.stopSourceVideoObserver();assert.equal(timers.size,0);assert.equal(disconnected,true);
});

test('mobile source snapshots transfer deltas and finish a pinned revision despite concurrent additions',()=>{
    const items=Array.from({length:5},(_,id)=>({id,sourceRevision:1}));const state={mediaRevision:1,lastKnownPage:2,scanPageFailures:new Map()};
    const ctx={state,sourceSnapshot:null,sourceProgress:{},getAllMedia:()=>items,LPSG_BRIDGE:{BATCH:2,item:x=>x}};
    const read=vm.runInNewContext(piece(integration,'    function readSourceSnapshot(','    function installSourceIntegration(')+'\n;readSourceSnapshot',ctx);
    const first=read(0,-1);assert.equal(first.next,2);
    items.push({id:5,sourceRevision:2});items[0].sourceRevision=2;state.mediaRevision=2;
    const middle=read(2,1);assert.equal(middle.revision,1);assert.equal(middle.next,4);
    const last=read(4,1);assert.equal(last.revision,1);assert.equal(last.next,null);
    const delta=read(0,1);assert.deepEqual(Array.from(delta.items,x=>x.id),[0,5]);assert.equal(delta.revision,2);
    assert.equal(read(0,2).unchanged,true);assert.equal(read(2,2).restart,true);
});

test('thread scanner expands the queue from relative next links past page 2; retains bounded worker window and deduplicates',async()=>{
    const origin='https://synthetic.invalid',thread=origin+'/threads/demo.123/';
    const makeDoc=links=>({title:'Fixture',querySelectorAll:()=>links.map(href=>({getAttribute:()=>href,textContent:'Next'})),querySelector:()=>null});
    const docs=[makeDoc(['page-2']),makeDoc(['page-3',origin+'/threads/other.999/page-999']),makeDoc(['page-4','page-2']),makeDoc([])];
    const state={scanPageFailures:new Map(),mediaById:new Map(),lastKnownPage:1};
    const requests=[],windows=[],logs=[];
    const ctx={sourceLocation:new URL(thread),URL,document:docs[0],galleryContext:null,state,config:{maxPages:10,scanConcurrency:2,scanBatchPages:2,pageScanTailRevalidateCount:2},AbortController,DOMException,
        assertNotAborted:signal=>{if(signal.aborted)throw new DOMException('cancelled','AbortError')},
        setActionButtonsDisabled(){},setCancelButtonVisible(){},setProgress:(...p)=>logs.push(p),clearProgress(){},showToast(){},addDebugLog(){},scheduleThreadMetadataCacheSave(){},updateCacheStats(){},renderGrid(){},yieldToUi:async()=>{},
        runConcurrent:async(queue,n,fn)=>{windows.push(queue.length);await Promise.all(queue.map(fn));},
        loadPageScanCache:async()=>null,savePageScanCache:async()=>{},fingerprintThreadPage:()=>'',fetchThreadDocument:async(url,signal,page)=>{requests.push(page);return {document:docs[page-1]};},
        scanMedia:(doc,page)=>[{id:page,el:doc}],addMediaItems:batch=>{for(const item of batch){assert.equal(item.el,null);state.mediaById.set(item.id,item);}return batch.length;}};
    const code=piece(scanner,'    function normalizeUrl(','    function isAttachmentUrl(')+piece(scanner,'    function shouldRevalidateCachedPage(','    async function scanAllThreadPages(')+scanner.slice(scanner.indexOf('    async function scanAllThreadPages('));
    // Only the scanner entry is exposed; all browser APIs are bounded synthetic stubs.
    const scan=vm.runInNewContext(code+'\n;scanAllThreadPages',ctx);
    await scan();assert.deepEqual(requests,[2,3,4]);assert.equal(state.mediaById.size,4);assert.equal(state.lastKnownPage,4);assert.ok(windows.every(n=>n<=2));assert.equal(state.scanRunning,false);assert.equal(state.scanPageFailures.size,0);
});

test('request timeout aborts a stalled fetch, retries and does not mistake deadline for user cancellation',async()=>{
    let attempts=0;const timers=new Map();let seq=0;
    const ctx={galleryContext:null,config:{scanFetchMaxAttempts:2,scanRetryBaseMs:0,scanRetryMaxMs:0},state:{scanPageFailures:new Map()},AbortController,DOMException,TypeError,Date,
        getPageNumberFromUrl:()=>2,assertNotAborted:signal=>{if(signal.aborted)throw new DOMException('cancelled','AbortError')},
        fetch:(url,{signal})=>{attempts++;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true}));},
        setTimeout:fn=>{const id=++seq;timers.set(id,fn);queueMicrotask(()=>{if(timers.delete(id))fn();});return id;},clearTimeout:id=>timers.delete(id),
        abortableDelay:async()=>{},setProgress(){},addDebugLog(){},stringifyDebugValue:e=>String(e)};
    const fetchPage=vm.runInNewContext(piece(scanner,'    function parseRetryAfterMs(','    function getPageScanCacheKey(')+'\n;fetchThreadDocument',ctx);
    await assert.rejects(fetchPage('https://synthetic.invalid/threads/demo.123/page-2',new AbortController().signal,2),/timed out/);assert.equal(attempts,2);assert.equal(timers.size,0);
});

test('query-style navigation preserves advertised next URL and validates same thread',()=>{
    const origin='https://synthetic.invalid', root=origin+'/threads/demo.123/';
    const ctx={sourceLocation:new URL(root+'?page=2'), URL,config:{maxPages:10}};
    const code=piece(scanner,'    function normalizeUrl(','    function isAttachmentUrl(');
    const api=vm.runInNewContext(code+'\n;({getThreadInfo,discoverThreadPageUrls,isCurrentDocumentUrl})',ctx);
    const doc={title:'Fixture',querySelectorAll:()=>['?page=3','/threads/other.999/page-9'].map(href=>({getAttribute:()=>href})),querySelector:()=>null};
    const info=api.getThreadInfo();assert.equal(info.currentPage,2);
    assert.equal(api.isCurrentDocumentUrl(root+'page-2',info),true);
    const found=api.discoverThreadPageUrls(doc,info,root+'?page=2');
    assert.equal(found.length,3);assert.equal(found[2],root+'?page=3');
});

test('video identity is source-owned even when posters match; local sources exclude siblings and CDN paths are not duplicated',()=>{
    const origin='https://synthetic.invalid';
    const ctx={sourceLocation:new URL(origin),URL,config:{formats:['mp4','mov','m4v']}};
    const code=piece(scanner,'    function normalizeUrl(','    function isAttachmentUrl(')+piece(scanner,'    function isVideoCandidateUrl(','    function getVideoMimeType(')+piece(scanner,'    function getCanonicalVideoAssetId(','    function addMediaItems(');
    const api=vm.runInNewContext(code+'\n;({getVideoUrlsNearElement,collectVideoUrlsInScope,getLegacyStableMediaId})',ctx);
    const a={attributes:[{value:'/video/first.mp4'}],querySelectorAll:()=>[],closest:()=>wrapper};
    const b={attributes:[{value:'https://cdn.synthetic.invalid/video/second.mp4'}],querySelectorAll:()=>[],closest:()=>wrapper};
    const wrapper={attributes:[],querySelectorAll:()=>[a,b]};
    assert.deepEqual(Array.from(api.getVideoUrlsNearElement(a)),[origin+'/video/first.mp4']);
    assert.deepEqual(Array.from(api.getVideoUrlsNearElement(b)),['https://cdn.synthetic.invalid/video/second.mp4']);
    const empty={attributes:[],querySelectorAll:()=>[],closest:()=>wrapper};
    assert.equal(api.getVideoUrlsNearElement(empty).length,0);
    const item={type:'video',poster:origin+'/attachments/posters/default.png',src:origin+'/video/first.mp4'};
    assert.notEqual(api.getLegacyStableMediaId(item),api.getLegacyStableMediaId({...item,src:origin+'/video/second.mp4'}));
    assert.equal(api.getLegacyStableMediaId({...item,sources:[origin+'/video/1/unrelated.mp4']}),api.getLegacyStableMediaId(item));
});

test('optional page cache stops blocking scans after a deadline and rejects legacy poisoned metadata',async()=>{
    let timeout,cleared=0,calls=0;
    const ctx={setTimeout:f=>{timeout=f;return 1;},clearTimeout:()=>cleared++,
        getCacheRecord:async()=>{calls++;return {kind:'pageScan',items:[{}]};},getPageScanCacheKey:()=>'',addDebugLog(){},stringifyDebugValue:String};
    const api=vm.runInNewContext(piece(scanner,'    let scanCacheUnavailable =','    async function savePageScanCache(')+'\n;({withScanCacheDeadline,loadPageScanCache})',ctx);
    assert.equal(await api.loadPageScanCache(1),null);assert.equal(calls,1);
    const stalled=api.withScanCacheDeadline(()=>new Promise(()=>{}));timeout();
    await assert.rejects(stalled,/deadline/);
    assert.equal(await api.withScanCacheDeadline(()=>{throw new Error('must not be called');}),null);
    assert.equal(cleared,2);
});

test('hidden source yields using a message task rather than a throttled background timer',async()=>{
    let closed=0;
    const ctx={isSourceDocument:true,document:{visibilityState:'hidden'},setTimeout(){throw Error('background timer');},
        MessageChannel:class {constructor(){this.port1={close:()=>closed++};this.port2={close:()=>closed++,postMessage:()=>queueMicrotask(()=>this.port1.onmessage())};}}};
    const run=vm.runInNewContext(piece(scanner,'    function yieldToUi(','    function assertNotAborted(')+'\n;yieldToUi',ctx);
    await run();assert.equal(closed,2);
});

test('Android gallery owns the scan and does not send background source scan requests', async()=>{
    const h=harness();h.ctx.isAndroid=true;
    const scans=[];
    h.ctx.scanAllThreadPages=async(mode,foreground)=>{scans.push([mode,foreground]);await h.api.galleryRefresh();};
    h.enqueue(snapshot(1));await h.api.galleryRefresh();
    const calls=h.calls.length;
    await h.api.galleryRequestScan('all');
    assert.deepEqual(scans,[['all',true]]);
    assert.equal(h.calls.length,calls); // no relay or source polling while scanning
    assert.equal(h.delay,2000);
});
test('foreground page seed uses only the bound thread and preserves advertised query URLs',()=>{
    const sourceLocation=new URL('https://synthetic.invalid/threads/demo.123/');
    const ctx={sourceLocation,URL,config:{maxPages:10}};
    const api=vm.runInNewContext(piece(scanner,'    function normalizeUrl(','    function isAttachmentUrl(')+'\n;({getThreadInfo,foregroundThreadPageUrls})',ctx);
    const urls=api.foregroundThreadPageUrls(api.getThreadInfo(),[
        sourceLocation.href+'?page=2','https://other.invalid/threads/demo.123/page-9',
        'https://synthetic.invalid/threads/other.999/page-8'
    ],3,new Map());
    assert.deepEqual(Array.from(urls),[sourceLocation.href,sourceLocation.href+'?page=2',sourceLocation.href+'page-3']);
});
test('lazy video poster beats an unrelated loaded frame; duplicate display is attributed only to matching source',()=>{
    const origin='https://synthetic.invalid';
    const ctx={sourceLocation:new URL(origin),URL,config:{formats:['mp4','mov','m4v']},
        state:{mediaRevision:1,mediaById:new Map()}};
    const renderer=read('30-media-renderer-lightbox');
    const code=piece(scanner,'    function normalizeUrl(','    function isAttachmentUrl(')+
        piece(scanner,'    function isAttachmentUrl(','    function isCrossOriginCdnUrl(')+
        piece(scanner,'    function isVideoCandidateUrl(','    function getUrlLikeValues(')+
        piece(scanner,'    function buildVideoCandidatesFromPoster(','    function getPostRootForElement(')+
        piece(renderer,'    function getAllMedia(','    function buildMediaSearchText(');
    const api=vm.runInNewContext(code+'\n;({readVideoPoster,getDisplayVideoPoster})',ctx);
    const wrong=origin+'/attachments/posters/first.jpg', right=origin+'/attachments/posters/second.jpg';
    const first={id:'first',type:'video',src:origin+'/video/first.mp4',poster:wrong};
    const second={id:'second',type:'video',src:origin+'/video/second.mp4',poster:wrong};
    const image={currentSrc:wrong,getAttribute:name=>({'src':wrong,'data-src':right})[name]||null};
    const preview=api.readVideoPoster(null,image,[second.src]);assert.equal(preview.poster,right);assert.equal(preview.posterRank,4);
    ctx.state.mediaById.set(first.id,first);ctx.state.mediaById.set(second.id,second);
    assert.equal(api.getDisplayVideoPoster(first),wrong);
    assert.equal(api.getDisplayVideoPoster(second),'');
    second.poster=right;ctx.state.mediaRevision++;assert.equal(api.getDisplayVideoPoster(second),right);
});

test('foreground scanner discovers page 3 without contacting the original tab or scanning gallery DOM',async()=>{
    const base='https://synthetic.invalid/threads/demo.123/';
    const makeDoc=links=>({title:'Fixture',querySelectorAll:()=>links.map(href=>({getAttribute:()=>href,textContent:'Next'})),querySelector:()=>null});
    const state={scanPageFailures:new Map(),mediaById:new Map([[1,{id:1}]]),lastKnownPage:2};
    const requests=[];
    const ctx={sourceLocation:new URL(base),URL,document:{},galleryContext:{descriptor:{pageUrls:[base,base+'?page=2']}},galleryForegroundResult:null,state,
        config:{maxPages:10,scanConcurrency:2,pageScanTailRevalidateCount:2},AbortController,DOMException,
        assertNotAborted:s=>{if(s.aborted)throw new DOMException('cancelled','AbortError')},
        setActionButtonsDisabled(){},setCancelButtonVisible(){},setProgress(){},clearProgress(){},showToast(){},addDebugLog(){},scheduleThreadMetadataCacheSave(){},updateCacheStats(){},renderGrid(){},yieldToUi:async()=>{},
        runConcurrent:async(queue,n,fn)=>{await Promise.all(queue.map(fn));},loadPageScanCache:async()=>null,savePageScanCache:async()=>{},fingerprintThreadPage:()=>'',
        fetchThreadDocument:async(url,signal,page)=>{requests.push(url);return {document:makeDoc(page===2?['?page=3']:[]),url};},
        scanMedia:(doc,page)=>{assert.notEqual(doc,ctx.document);return [{id:page}]},addMediaItems:batch=>{for(const item of batch)state.mediaById.set(item.id,item);return batch.length;}};
    const code=piece(scanner,'    function normalizeUrl(','    function isAttachmentUrl(')+piece(scanner,'    function shouldRevalidateCachedPage(','    async function scanAllThreadPages(')+scanner.slice(scanner.indexOf('    async function scanAllThreadPages('));
    await vm.runInNewContext(code+'\n;scanAllThreadPages',ctx)('all',true);
    assert.deepEqual(requests,[base+'?page=2',base+'?page=3']);assert.equal(state.mediaById.size,3);
    assert.equal(ctx.galleryForegroundResult.failed,0);assert.equal(state.scanRunning,false);
});
