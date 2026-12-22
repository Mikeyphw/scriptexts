/* Narrow, versioned handoff of media metadata; no document HTML or credentials. */
(() => {
    'use strict';
    const HOST = 'www.lpsg.com';
    const TOKEN = /^[0-9a-f]{32}$/;
    const BATCH = 128;
    function mediaUrl(value) {
        if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u0020\u007f]/.test(value)) return '';
        try {
            const url = new URL(value);
            if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
            return url.href;
        } catch { return ''; }
    }
    function siteUrl(value) {
        const safe = mediaUrl(value);
        return safe && new URL(safe).hostname === HOST ? safe : '';
    }
    function documentUrl(value) {
        const safe = siteUrl(value);
        return safe ? safe.split('#')[0] : '';
    }
    function number(value, max = Number.MAX_SAFE_INTEGER) {
        return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, max) : 0;
    }
    function item(value) {
        if (!value || !['image', 'video'].includes(value.type)) return null;
        const src = mediaUrl(value.src);
        if (!src) return null;
        return {
            type: value.type, subType: value.subType === 'gif' ? 'gif' : value.type === 'image' ? 'img' : '', src,
            sources: Array.isArray(value.sources) ? [...new Set(value.sources.slice(0, 16).map(mediaUrl).filter(Boolean))] : [],
            poster: mediaUrl(value.poster), posterRank: number(value.posterRank, 4), thumb: mediaUrl(value.thumb), postUrl: siteUrl(value.postUrl),
            width: number(value.width, 100000), height: number(value.height, 100000), pageNumber: number(value.pageNumber, 100000),
            postId: typeof value.postId === 'string' && /^[0-9]{1,32}$/.test(value.postId) ? value.postId : '',
            likeCount: value.likeCount == null ? null : number(value.likeCount), likeCountReliable: value.likeCountReliable === true,
            durationSeconds: value.durationSeconds == null ? null : number(value.durationSeconds), size: number(value.size),
            orderIndex: number(value.orderIndex), el: null,
        };
    }
    function newToken() {
        return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    }
    function binding(value) {
        if (!value || !Number.isSafeInteger(value.tabId) || value.tabId < 0 || typeof value.token !== 'string' || !TOKEN.test(value.token)) return null;
        return { tabId: value.tabId, token: value.token };
    }
    function galleryUrl(base, value) {
        const b = binding(value);
        if (!b) throw new Error('invalid-gallery-binding');
        return `${base}#${b.tabId}:${b.token}`;
    }
    function parseGalleryUrl(base, value) {
        if (typeof value !== 'string' || !value.startsWith(`${base}#`)) return null;
        const m = /^([0-9]+):([0-9a-f]{32})$/.exec(value.slice(base.length + 1));
        return m ? binding({tabId: Number(m[1]), token: m[2]}) : null;
    }
    function redactDiagnostic(value) {
        return String(value ?? '').replace(/(?:https?|moz-extension|blob):[^\s"'<>]+/gi, '[URL redacted]')
            .replace(/("(?:authorization|cookie|password|token|credentials)"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[redacted]"');
    }
    function validEnvelope(raw) {
        return raw?.protocol === 'scriptexts-extension' && raw.version === 2 &&
            typeof raw.requestId === 'string' && /^[a-zA-Z0-9:_-]{1,128}$/.test(raw.requestId) &&
            typeof raw.action === 'string' && /^LPSG_[A-Z_]+$/.test(raw.action) &&
            raw.payload && Object.prototype.toString.call(raw.payload) === '[object Object]';
    }
    function refuse(raw) { return Promise.resolve({protocol:'scriptexts-extension',version:2,requestId:typeof raw?.requestId==='string'?raw.requestId.slice(0,128):null,ok:false,error:'invalid-envelope'}); }
    async function request(send, action, payload = {}, timeout = 15000) {
        const envelope = EXT_PROTOCOL_V2.createRequest(action, payload);
        const reply = await EXT_PROTOCOL_V2.withTimeout(send(envelope), timeout, action);
        if (reply?.protocol !== 'scriptexts-extension' || reply?.version !== 2 || reply?.requestId !== envelope.requestId || reply.ok !== true) {
            throw new Error(typeof reply?.error === 'string' ? reply.error : 'gallery-bridge-unavailable');
        }
        return reply.value;
    }
    globalThis.LPSG_BRIDGE = Object.freeze({BATCH, TOKEN, mediaUrl, siteUrl, documentUrl, item, newToken, binding, galleryUrl, parseGalleryUrl, request, validEnvelope, refuse, redactDiagnostic});
})();
