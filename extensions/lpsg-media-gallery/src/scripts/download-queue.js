/* X06: durable, URL-free job ledger; browser-managed downloads where supported.
 * Session storage contains transient launch URLs only; never replay an ambiguous launch. */
(() => {
    'use strict';
    const KEY = 'lpsg:v1:download-queue';
    const LIMIT = 500, BATCH = 128, DAY = 86400000;
    const digest = LPSG_STORAGE.sha256;
    const scopeOK = s => typeof s === 'string' && /^(?:thread:[0-9]{1,32}|page:[0-9a-f]{64})$/.test(s);
    const hashOK = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
    const mediaOK = s => typeof s === 'string' && /^m:[0-9a-f]{64}$/.test(s);
    const states = new Set(['queued','starting','active','paused','interrupted','complete','failed','uncertain','needs-source','manual','attempted','confirmed','canceled','missing']);
    const terminal = new Set(['complete','failed','confirmed','canceled','missing']);
    const nativeOwned = new Set(['active','paused','interrupted','complete']);
    const integer = v => Number.isSafeInteger(v) && v >= 0;
    const extOK = s => typeof s === 'string' && /^(?:jpg|jpeg|png|gif|webp|avif|bmp|mp4|webm|mov|m4v|mkv|bin)$/.test(s);
    const filename = (id, ext) => `lpsg_media_${id.slice(0, 20)}.${ext}`;
    const key = id => 'lpsg-download-launch:'+id;
    const jobId = (scope,media) => digest(scope+'\n'+media);
    function cleanJob(j) {
        if (!j || !scopeOK(j.scope) || !mediaOK(j.media) || j.id !== jobId(j.scope,j.media) || !hashOK(j.urlHash) || !extOK(j.ext) || !states.has(j.status) || !integer(j.createdAt) || !integer(j.updatedAt) || !integer(j.bytes) || !integer(j.total) || !(j.downloadId===null || integer(j.downloadId))) throw Error('invalid-download-ledger');
        if (nativeOwned.has(j.status) && j.downloadId===null) throw Error('invalid-download-ledger');
        return {id:j.id,scope:j.scope,media:j.media,urlHash:j.urlHash,ext:j.ext,status:j.status,createdAt:j.createdAt,updatedAt:j.updatedAt,bytes:j.bytes,total:j.total,downloadId:j.downloadId};
    }
    function service(local, session, api, now=()=>Date.now()) {
        let tail=Promise.resolve();
        const serial = fn => {const next=tail.then(fn);tail=next.catch(()=>{});return next;};
        const native=Boolean(api && typeof api.download==='function' && typeof api.search==='function' && api.onChanged?.addListener);
        const capabilities={native,pause:native&&typeof api.pause==='function',resume:native&&typeof api.resume==='function',cancel:native&&typeof api.cancel==='function'};
        async function load() {
            const data=await local.get([KEY,LPSG_STORAGE.keyFor('pg_mf_retention_days')]);
            const stored=data[KEY];
            if (stored!==undefined && (!stored || stored.version!==1 || !Array.isArray(stored.jobs) || stored.jobs.length>LIMIT)) throw Error('invalid-download-ledger');
            const jobs=(stored?.jobs||[]).map(cleanJob);
            if (new Set(jobs.map(j=>j.id)).size!==jobs.length) throw Error('invalid-download-ledger');
            const days=Number(data[LPSG_STORAGE.keyFor('pg_mf_retention_days')]);
            const ttl=([1,7,30].includes(days)?days:7)*DAY;
            const retained=jobs.filter(j=>!terminal.has(j.status)||now()-j.updatedAt<=ttl);
            if(retained.length!==jobs.length) await save(retained);
            return retained;
        }
        const save = jobs => local.set({[KEY]:{version:1,jobs:jobs.map(cleanJob)}});
        function status(j,value) { if(j.status!==value){j.status=value;j.updatedAt=now();} }
        async function source(j) {
            const url=(await session.get(key(j.id)))[key(j.id)];
            return LPSG_BRIDGE.mediaUrl(url)===url && digest(url)===j.urlHash ? url : '';
        }
        async function removeSource(j) { await session.remove(key(j.id)).catch(()=>{}); }
        async function findNative(j) {
            if(!native||j.downloadId===null) return null;
            const results=await api.search({id:j.downloadId});
            return results.find(d=>d.id===j.downloadId && d.incognito!==true && typeof d.url==='string' && digest(d.url)===j.urlHash)||null;
        }
        async function reconcile(jobs, checkCompletedScope = null, eventId = null) {
            let changed=false;
            for(const j of jobs){
                const before=JSON.stringify(j);
                // A prior event page may have terminated after calling download(), before recording the id.
                if(j.status==='starting'){status(j,'uncertain');await removeSource(j);}
                else if(!native && j.status==='queued'){status(j,'manual');await removeSource(j);}
                else if(native && nativeOwned.has(j.status) && (j.status!=='complete'||j.scope===checkCompletedScope||j.downloadId===eventId)){
                    // API rejection is not evidence that a browser record disappeared.
                    let d; try {d=await findNative(j);} catch {continue;}
                    if(!d)status(j,j.status==='complete'?'missing':'uncertain');
                    else {
                        if(integer(d.bytesReceived))j.bytes=d.bytesReceived;
                        if(integer(d.totalBytes))j.total=d.totalBytes;
                        if(d.state==='complete')status(j,d.exists===false?'missing':'complete');
                        else if(d.state==='interrupted')status(j,'interrupted');
                        else if(d.state==='in_progress')status(j,d.paused?'paused':'active');
                    }
                }
                if(JSON.stringify(j)!==before)changed=true;
            }
            if(changed)await save(jobs);
        }
        async function pump(jobs) {
            if(!native || jobs.some(j=>['active','paused','starting','uncertain'].includes(j.status)))return;
            for(const j of jobs.filter(j=>j.status==='queued')){
                const url=await source(j);
                if(!url){status(j,'needs-source');await save(jobs);continue;}
                // Write-ahead launch intent. A failed save must not launch a transfer.
                status(j,'starting');await save(jobs);
                let id;
                try{id=await api.download({url,filename:filename(j.id,j.ext),conflictAction:'uniquify',saveAs:false});}
                catch{status(j,'uncertain');await save(jobs);await removeSource(j);return;}
                if(!integer(id)){status(j,'uncertain');await save(jobs);await removeSource(j);return;}
                j.downloadId=id;status(j,'active');await save(jobs);await removeSource(j);
                // Handle transfers that completed before download() resolved and before the event was received.
                await reconcile(jobs);
                if(j.status==='active'||j.status==='paused')return;
            }
        }
        function view(jobs,scope) {return {capabilities,blocked:jobs.some(j=>j.status==='uncertain'),jobs:jobs.filter(j=>j.scope===scope).map(({scope,urlHash,...j})=>({...j,filename:filename(j.id,j.ext)}))};}
        function validateEntry(v,scope){
            if(!v||!mediaOK(v.media)||!extOK(v.ext))throw Error('invalid-download-entry');
            const url=LPSG_BRIDGE.mediaUrl(v.url);if(!url)throw Error('invalid-download-url');
            return {id:jobId(scope,v.media),media:v.media,url,urlHash:digest(url),ext:v.ext};
        }
        function request(scope,action,payload={}){return serial(async()=>{
            if(!scopeOK(scope))throw Error('invalid-download-scope');
            const jobs=await load();await reconcile(jobs,action==='list'?scope:null);
            if(action==='list'){await pump(jobs);return view(jobs,scope);}
            if(action==='enqueue'){
                if(!Array.isArray(payload.items)||!payload.items.length||payload.items.length>BATCH)throw Error('invalid-download-batch');
                const entries=[...new Map(payload.items.map(v=>{const e=validateEntry(v,scope);return [e.id,e];})).values()];
                const fresh=entries.filter(e=>!jobs.some(j=>j.id===e.id));
                if(jobs.length+fresh.length>LIMIT)throw Error('download-queue-full');
                // Store source URLs in session only, before the durable queue is committed.
                if(native&&fresh.length)await session.set(Object.fromEntries(fresh.map(e=>[key(e.id),e.url])));
                for(const e of fresh)jobs.push({id:e.id,scope,media:e.media,urlHash:e.urlHash,ext:e.ext,status:native?'queued':'manual',createdAt:now(),updatedAt:now(),bytes:0,total:0,downloadId:null});
                if(fresh.length)try{await save(jobs);}catch(error){await Promise.all(fresh.map(removeSource));throw error;}
                await pump(jobs);return view(jobs,scope);
            }
            const j=jobs.find(j=>j.id===payload.id&&j.scope===scope);if(!j)throw Error('download-job-not-found');
            if(action==='attempt'){
                if(!['manual','attempted','needs-source'].includes(j.status)||j.downloadId!==null)throw Error('download-state-conflict');
                const e=validateEntry(payload.item,scope);if(e.id!==j.id)throw Error('download-source-mismatch');
                j.urlHash=e.urlHash;status(j,'attempted');
            }else if(action==='confirm'){
                if(j.status!=='attempted')throw Error('download-state-conflict');status(j,'confirmed');
            }else if(action==='retry'){
                if(!['failed','missing','needs-source','uncertain','canceled','interrupted'].includes(j.status))throw Error('download-state-conflict');
                const e=validateEntry(payload.item,scope);if(e.id!==j.id)throw Error('download-source-mismatch');
                if(j.status==='uncertain'&&payload.acknowledge!==true)throw Error('ambiguous-launch-requires-confirmation');
                if(j.status==='interrupted' && (!native || (await findNative(j))?.state!=='interrupted'))throw Error('download-state-conflict');
                if(native)await session.set({[key(j.id)]:e.url});
                j.urlHash=e.urlHash;j.downloadId=null;j.bytes=0;j.total=0;status(j,native?'queued':'manual');
            }else if(action==='cancel'){
                if(['queued','manual','needs-source','attempted'].includes(j.status)){status(j,'canceled');await removeSource(j);}
                else if(['active','paused','interrupted'].includes(j.status)&&capabilities.cancel){const d=await findNative(j);if(!d)throw Error('download-record-missing');if(d.state!=='interrupted')await api.cancel(j.downloadId);status(j,'canceled');}
                else throw Error('download-state-conflict');
            }else if(action==='pause'||action==='resume'){
                if(!capabilities[action] || !(action==='pause'?j.status==='active':['paused','interrupted'].includes(j.status)))throw Error('download-state-conflict');
                if(!await findNative(j))throw Error('download-record-missing');
                if(action==='resume'&&jobs.some(other=>other!==j&&['active','paused','starting','uncertain'].includes(other.status)))throw Error('another-download-active');
                // Never mark paused/resumed before the browser acknowledges the operation.
                await api[action](j.downloadId);status(j,action==='pause'?'paused':'active');
            }else if(action==='forget'){
                if(!terminal.has(j.status))throw Error('download-state-conflict');jobs.splice(jobs.indexOf(j),1);
            }else if(action==='acknowledge'){
                if(j.status!=='uncertain'||payload.acknowledge!==true)throw Error('download-state-conflict');status(j,'failed');
            }else throw Error('unknown-download-action');
            await save(jobs);await pump(jobs);return view(jobs,scope);
        });}
        const wake=(id=null)=>serial(async()=>{const jobs=await load();await reconcile(jobs,null,integer(id)?id:null);await pump(jobs);});
        return Object.freeze({request,wake,capabilities});
    }
    globalThis.LPSG_DOWNLOAD_QUEUE=Object.freeze({service,KEY,LIMIT,BATCH});
})();
