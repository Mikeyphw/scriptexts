/* Extension-owned preferences and recovery records, schema v1. Never store raw media URLs here. */
(() => {
    'use strict';
    const prefix = 'lpsg:v1:';
    const globalKeys = Object.freeze(['pg_debug_level','pg_zip_part_size_mib','pg_zip_grouping','pg_gallery_card_size','pg_gallery_sort','pg_chrome_collapsed','pg_desktop_details_open','pg_keep_temp_cache_v3','pg_mf_data_saver','pg_mf_session_favorites','pg_mf_retention_days']);
    const scopedKeys = Object.freeze(['favorites','selection','pending-zip','zip-history']);
    const marker = scope => prefix + 'migrated:' + scope;
    const keyFor = key => prefix + key;
    const isScope = value => typeof value === 'string' && /^(?:thread:[0-9]{1,32}|page:[0-9a-f]{64})$/.test(value);
    // A synchronous SHA-256 keeps scanner identity deterministic without an async task per card.
    const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    function sha256(text) {
        const bytes = new TextEncoder().encode(text), data = new Uint8Array(Math.ceil((bytes.length+9)/64)*64);
        data.set(bytes); data[bytes.length] = 128;
        const view = new DataView(data.buffer); view.setUint32(data.length-4, bytes.length*8);
        const h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
        const r = (x,n) => (x>>>n)|(x<<(32-n)); const w = new Uint32Array(64);
        for(let o=0;o<data.length;o+=64){
            for(let i=0;i<16;i++) w[i]=view.getUint32(o+i*4);
            for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=(w[i-16]+(r(a,7)^r(a,18)^(a>>>3))+w[i-7]+(r(b,17)^r(b,19)^(b>>>10)))>>>0;}
            let [a,b,c,d,e,f,g,j]=h;
            for(let i=0;i<64;i++){const t=(j+(r(e,6)^r(e,11)^r(e,25))+((e&f)^(~e&g))+K[i]+w[i])>>>0;const u=((r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c)))>>>0;[a,b,c,d,e,f,g,j]=[(t+u)>>>0,a,b,c,(d+t)>>>0,e,f,g];}
            [a,b,c,d,e,f,g,j].forEach((x,i)=>{h[i]=(h[i]+x)>>>0;});
        }
        return h.map(x=>x.toString(16).padStart(8,'0')).join('');
    }
    function mediaId(value) { return 'm:'+sha256(value); }
    function scopeFor(value) {
        const u = new URL(value);
        const match = /^\/threads\/[^/]+\.([0-9]{1,32})(?:\/|$)/.exec(u.pathname);
        return match ? 'thread:'+match[1] : 'page:'+sha256(u.origin+u.pathname);
    }
    const idPattern = /^m:[0-9a-f]{64}$/;
    function normalizeId(value, legacy) {
        if (typeof value !== 'string' || value.length > 4096) return null;
        if (idPattern.test(value)) return value;
        // Only IDs produced by the old stable-media-ID algorithm are eligible for migration.
        return legacy && /^(?:image|video|video-poster):[^\x00-\x1f\x7f]+$/.test(value) ? mediaId(value) : null;
    }
    function ids(value, limit, legacy) {
        if (!Array.isArray(value) || value.length > limit) return null;
        const result = value.map(v=>normalizeId(v,legacy));
        return result.every(Boolean) ? [...new Set(result)] : null;
    }
    function finite(n){return typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER;}
    const states = ['running','complete','completed','completed-with-errors','failed','cancelled','interrupted'];
    function checkpoint(value, scope, legacy, ttl, now) {
        if (!value || value.version!==1 || value.thread!==scope || !states.includes(value.status) || !finite(value.createdAt) || value.createdAt>now+60000 || now-value.createdAt>ttl*86400000) return null;
        const sourceIds=ids(value.sourceIds,5000,legacy), delivered=ids(value.deliveredIds,5000,legacy), confirmed=ids(value.confirmedIds??[],5000,legacy);
        if(!sourceIds||!delivered||!confirmed||!Array.isArray(value.parts)||value.parts.length>5000) return null;
        const source = new Set(sourceIds), parts=[], deliveredSet=new Set(), confirmedSet=new Set(), filenames=new Set();
        let total=0;
        for(const p of value.parts){
            if(!p||typeof p.fileName!=='string'||!p.fileName||p.fileName.length>512||/[\\/:\x00-\x1f\x7f]/.test(p.fileName)||!finite(p.size)||!finite(p.savedAt)||p.savedAt>now+60000||!['prepared','download-triggered','user-confirmed'].includes(p.state)) return null;
            const itemIds=ids(p.itemIds??[],5000,legacy);
            if(!itemIds||!itemIds.length||itemIds.some(id=>!source.has(id)||deliveredSet.has(id))||(total+=itemIds.length)>5000||filenames.has(p.fileName)) return null;
            filenames.add(p.fileName);
            itemIds.forEach(id=>{deliveredSet.add(id);if(p.state==='user-confirmed')confirmedSet.add(id);});
            parts.push({fileName:p.fileName,size:p.size,itemIds,savedAt:p.savedAt,state:p.state});
        }
        if(delivered.some(id=>!deliveredSet.has(id))||confirmed.some(id=>!confirmedSet.has(id)))return null;
        const results=Object.create(null);
        if(value.results!=null){
            if(typeof value.results!=='object'||Array.isArray(value.results)||Object.keys(value.results).length>5000)return null;
            for(const [id,v] of Object.entries(value.results)){const normalized=normalizeId(id,legacy);if(!normalized||!source.has(normalized)||!v||!['archived','failed','download-triggered'].includes(v.status)||!finite(v.bytes))return null;results[normalized]={status:v.status,bytes:v.bytes};}
        }
        const metadata={};
        // Optional X07 job identity; legacy X03–X06 records remain readable.
        if(value.jobId!==undefined){if(typeof value.jobId!=="string"||!/^zip-[0-9]{10,16}-[a-z0-9]{1,16}$/.test(value.jobId))return null;metadata.jobId=value.jobId;}
        if(value.grouping!==undefined){if(!['page','selection'].includes(value.grouping))return null;metadata.grouping=value.grouping;}
        if(value.partSerial!==undefined){if(!Number.isSafeInteger(value.partSerial)||value.partSerial<parts.length||value.partSerial>1000000)return null;metadata.partSerial=value.partSerial;}
        return {version:1,thread:scope,createdAt:value.createdAt,status:value.status,sourceIds,deliveredIds:[...deliveredSet],confirmedIds:[...confirmedSet],results,parts,...metadata};
    }
    function keys(scope, includeSummary=true){return [...globalKeys,...(isScope(scope)?scopedKeys.map(k=>'pg_mf_'+k+'_'+scope):[]),...(isScope(scope)&&includeSummary?['pg_zip_job_summary_v1_'+scope]:[])];}
    function sanitize(key, raw, scope, {legacy=false, ttl=7, now=Date.now()}={}) {
        if(typeof raw!=='string'||raw.length>4*1024*1024||!keys(scope).includes(key))return null;
        if(['pg_chrome_collapsed','pg_desktop_details_open','pg_keep_temp_cache_v3'].includes(key))return ['0','1'].includes(raw)?raw:null;
        const allowed={pg_debug_level:['summary','verbose','trace'],pg_zip_part_size_mib:['0','32','64','96','256','512'],pg_zip_grouping:['page','selection'],pg_gallery_card_size:['compact','comfortable','large','xlarge'],pg_gallery_sort:['scan','page','type','likes-desc','likes-asc','duration-desc','duration-asc','selected'],pg_mf_data_saver:['true','false'],pg_mf_session_favorites:['true','false'],pg_mf_retention_days:['1','7','30']};
        if(Object.hasOwn(allowed,key))return allowed[key].includes(raw)?raw:null;
        try{
            const value=JSON.parse(raw);let clean=null;
            if(key==='pg_mf_favorites_'+scope) clean=ids(value,2000,legacy);
            else if(key==='pg_mf_selection_'+scope)clean=ids(value,5000,legacy);
            else if(key==='pg_mf_pending-zip_'+scope)clean=checkpoint(value,scope,legacy,ttl,now);
            else if(key==='pg_mf_zip-history_'+scope&&Array.isArray(value)&&value.length<=5)clean=value.map(v=>checkpoint(v,scope,legacy,ttl,now)).filter(Boolean);
            else if(key==='pg_zip_job_summary_v1_'+scope&&value&&states.includes(value.status)&&finite(value.updatedAt)&&value.updatedAt<=now+60000&&now-value.updatedAt<=ttl*86400000){
                clean={status:value.status,updatedAt:value.updatedAt};for(const k of ['completed','total','failed','parts','archivedBytes'])if(finite(value[k]))clean[k]=value[k];
            }
            return clean===null?null:JSON.stringify(clean);
        }catch{return null;}
    }
    function readLegacy(storage, scope, trusted=false){
        const output=Object.create(null);
        // Old non-thread keys used a 32-bit hash; do not import ambiguous page records.
        for(const key of keys(scope,false)){
            if(key.includes('_page:')||(!trusted&&!globalKeys.includes(key)&&!key.startsWith('pg_mf_favorites_')&&!key.startsWith('pg_mf_selection_')))continue;
            try{const raw=storage.getItem(key);const safe=sanitize(key,raw,scope,{legacy:true,ttl:30});if(safe!==null)output[key]=safe;}catch{/* legacy access denied */}
        }
        return output;
    }
    async function loadGlobal(area){
        const data=await area.get(globalKeys.map(keyFor)), values={};
        for(const key of globalKeys){const safe=sanitize(key,data[keyFor(key)],null);if(safe!==null)values[key]=safe;}
        return values;
    }
    function service(area, now=()=>Date.now()){
        let tail=Promise.resolve();
        function serial(fn){const next=tail.then(fn);tail=next.catch(()=>{});return next;}
        async function getScope(scope){
            if(!isScope(scope))throw Error('invalid-storage-scope');
            const list=keys(scope), data=await area.get([...list.map(keyFor),marker('global'),marker(scope)]);
            return {list,data};
        }
        function valuesOf(list,data,scope){const ttl=Number(data[keyFor('pg_mf_retention_days')])||7,values={};for(const key of list){const v=sanitize(key,data[keyFor(key)],scope,{ttl:[1,7,30].includes(ttl)?ttl:7,now:now()});if(v!==null)values[key]=v;}return values;}
        async function init(scope, trusted, legacySource){return serial(async()=>{
            const {list,data}=await getScope(scope), updates={};
            const missingGlobal=data[marker('global')]!==true, missingScope=data[marker(scope)]!==true;
            const legacy=missingGlobal||missingScope?await legacySource():{};
            // Existing extension records always win. Never copy website ZIP status or raw URLs.
            for(const key of list){
                if(Object.hasOwn(data,keyFor(key))||!(globalKeys.includes(key)?missingGlobal:missingScope))continue;
                const candidate=sanitize(key,trusted?.[key],scope,{legacy:true,ttl:30,now:now()})??((globalKeys.includes(key)||key.startsWith('pg_mf_favorites_')||key.startsWith('pg_mf_selection_'))?sanitize(key,legacy?.[key],scope,{legacy:true,ttl:30,now:now()}):null);
                if(candidate!==null)updates[keyFor(key)]=candidate;
            }
            if(missingGlobal)updates[marker('global')]=true;
            if(missingScope)updates[marker(scope)]=true;
            const combined={...data,...updates};
            const values=valuesOf(list,combined,scope);
            const remove=[];
            for(const key of list){if(globalKeys.includes(key))continue;if(key==='pg_mf_favorites_'+scope&&values.pg_mf_session_favorites==='true')delete values[key];
                if(Object.hasOwn(combined,keyFor(key))){if(!Object.hasOwn(values,key)){delete updates[keyFor(key)];remove.push(keyFor(key));}else if(values[key]!==combined[keyFor(key)])updates[keyFor(key)]=values[key];}}
            // Remove expired or invalid records before committing migration markers. Retry safely on failure.
            if(remove.length)await area.remove(remove);
            if(Object.keys(updates).length)await area.set(updates);
            return values;
        });}
        async function write(scope,key,raw,expected){return serial(async()=>{
            if(!isScope(scope)||!keys(scope).includes(key))throw Error('invalid-storage-key');
            const data=await area.get([keyFor(key),keyFor('pg_mf_retention_days'),keyFor('pg_mf_session_favorites')]), current=data[keyFor(key)]??null;
            if(!globalKeys.includes(key)&&current!==expected)throw Error('storage-conflict');
            const ttl=Number(data[keyFor('pg_mf_retention_days')])||7;
            if(raw===null){await area.remove(keyFor(key));return null;}
            const safe=sanitize(key,raw,scope,{ttl:[1,7,30].includes(ttl)?ttl:7,now:now()});
            if(safe===null)throw Error('invalid-storage-value');
            if(key==='pg_mf_favorites_'+scope&&data[keyFor('pg_mf_session_favorites')]==='true')throw Error('session-only-favorites');
            await area.set({[keyFor(key)]:safe});
            return safe;
        });}
        return Object.freeze({init,write});
    }
    function client(initial, scope, write, onError=()=>{}, initialHealthy=true){
        const cache=new Map(Object.entries(initial||{})), committed=new Map(cache), pending=new Map(), transient=new Map();
        let tail=Promise.resolve(), healthy=initialHealthy;
        function change(key,raw){
            // URL and duration lookup caches are session-only, bounded and never sent to extension storage.
            if(key.startsWith('pg_working_url:')||key.startsWith('pg_video_duration:')){if(raw===null)transient.delete(key);else{transient.delete(key);transient.set(key,raw);if(transient.size>2048)transient.delete(transient.keys().next().value);}return Promise.resolve(true);}
            if(!keys(scope).includes(key))return Promise.resolve(false);
            const safe=raw===null?null:sanitize(key,raw,scope,{ttl:Number(cache.get('pg_mf_retention_days'))||7});
            if(raw!==null&&safe===null){healthy=false;onError('invalid-storage-value');return Promise.resolve(false);}
            if(safe===null)cache.delete(key);else cache.set(key,safe);
            // Coalesce pending progress updates for a key; retain ordering across different keys.
            const existing=pending.get(key);if(existing){existing.value=safe;return existing.promise;}
            const entry={value:safe,promise:null};pending.set(key,entry);
            entry.promise=tail.then(async()=>{
                pending.delete(key);
                try{const saved=await write(key,entry.value,committed.get(key)??null);if(saved===null)committed.delete(key);else committed.set(key,saved);if(!pending.has(key)){if(saved===null)cache.delete(key);else cache.set(key,saved);}return true;}
                catch(error){healthy=false;onError(error?.message||'storage-unavailable');return false;}
            });tail=entry.promise;return entry.promise;
        }
        return Object.freeze({getItem:key=>cache.get(key)??transient.get(key)??null,setItem:(key,value)=>change(key,String(value)),removeItem:key=>change(key,null),refreshGlobals:values=>{for(const key of globalKeys){if(Object.hasOwn(values,key)){cache.set(key,values[key]);committed.set(key,values[key]);}else{cache.delete(key);committed.delete(key);}}},flush:async()=>{let observed;do{observed=tail;await observed;}while(observed!==tail);return healthy;},get healthy(){return healthy;}});
    }
    globalThis.LPSG_STORAGE=Object.freeze({sha256,mediaId,scopeFor,keys,keyFor,marker,sanitize,readLegacy,loadGlobal,service,client});
})();
