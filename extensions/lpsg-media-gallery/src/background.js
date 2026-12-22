/* Firefox background event page. All bindings can be reconstructed after suspension. */
(() => {
    'use strict';
    const bridge = LPSG_BRIDGE;
    const page = browser.runtime.getURL('gallery.html');
    const inflight = new Map();
    const storage = LPSG_STORAGE.service(browser.storage.local);
    const downloads = LPSG_DOWNLOAD_QUEUE.service(browser.storage.local, browser.storage.session, browser.downloads);
    const bindingKey = tabId => "lpsg-binding:" + tabId;
    function sourceRequest(id, action, payload = {}) {
        return bridge.request(message => browser.tabs.sendMessage(id, message, {frameId: 0}), action, payload);
    }
    async function describe(id, token) {
        const info = await sourceRequest(id, 'LPSG_SOURCE_DESCRIBE', token ? {token} : {});
        if (!bridge.documentUrl(info?.url) || !bridge.TOKEN.test(info?.token || '') || (token && info.token !== token)) throw new Error('source-document-changed');
        return info;
    }
    async function open(tab) {
        if (!Number.isSafeInteger(tab?.id) || !bridge.siteUrl(tab.url)) throw new Error('source-tab-not-allowed');
        if (inflight.has(tab.id)) return inflight.get(tab.id);
        const operation = (async () => {
            const info = await describe(tab.id);
            if (bridge.documentUrl(tab.url) !== info.url) throw new Error('source-document-changed');
            const url = bridge.galleryUrl(page, {tabId: tab.id, token: info.token});
            const existing = (await browser.runtime.getContexts({contextTypes: ["TAB"], documentUrls: [url], frameIds: [0]})).find(t => t.documentUrl === url && Number.isSafeInteger(t.tabId) && t.tabId >= 0);
            // Recheck the document after the async tab query, before opening/focusing.
            await describe(tab.id, info.token);
            const gallery = existing ? await browser.tabs.update(existing.tabId, {active: true}) : await browser.tabs.create({url, active: true, ...(Number.isSafeInteger(tab.windowId) ? {windowId: tab.windowId} : {})});
            return {opened: true, tabId: gallery.id};
        })();
        inflight.set(tab.id, operation);
        try { return await operation; } finally { inflight.delete(tab.id); }
    }
    const handle = EXT_PROTOCOL_V2.adaptPromiseListener(async (message, sender) => {
        if (sender.id !== browser.runtime.id || sender.frameId !== 0 || !Number.isSafeInteger(sender.tab?.id)) throw new Error('sender-not-allowed');
        if (message.type === 'LPSG_OPEN_GALLERY') {
            if (!bridge.siteUrl(sender.url) || bridge.documentUrl(sender.url) !== bridge.documentUrl(sender.tab.url)) throw new Error('sender-not-allowed');
            return open(sender.tab);
        }
        const bound = bridge.parseGalleryUrl(page, sender.url);
        if (!bound || (sender.tab.url && sender.tab.url !== sender.url) || bound.tabId === sender.tab.id) throw new Error('sender-not-allowed');
        // Do not allow a caller to supply a destination tab or URL: derive it from the extension page binding.
        switch (message.type) {
            case 'LPSG_GALLERY_STORAGE_INIT': {
                const info = await describe(bound.tabId, bound.token);
                const scope = LPSG_STORAGE.scopeFor(info.url);
                if (info.private === true || sender.tab.incognito === true) {
                    // Never admit private-document records to disk-backed extension storage.
                    await browser.storage.session.remove(bindingKey(sender.tab.id));
                    return {private: true, values: {}};
                }
                const values = await storage.init(scope, message.legacy, async () => {
                    const result = await sourceRequest(bound.tabId, 'LPSG_SOURCE_STORAGE_LEGACY', {token: bound.token});
                    await describe(bound.tabId, bound.token);
                    return result;
                });
                await browser.storage.session.set({[bindingKey(sender.tab.id)]: {scope, url: LPSG_STORAGE.sha256(sender.url)}});
                return {private: false, values};
            }
            case 'LPSG_GALLERY_DOWNLOAD_QUEUE': {
                // Only a gallery with an established non-private storage binding can read or mutate its queue.
                if (sender.tab.incognito === true) throw new Error('private-download-queue-disabled');
                const stored = await browser.storage.session.get(bindingKey(sender.tab.id));
                const binding = stored[bindingKey(sender.tab.id)];
                if (binding?.url !== LPSG_STORAGE.sha256(sender.url) || !binding.scope) throw new Error('storage-binding-unavailable');
                return downloads.request(binding.scope, message.action, message.payload);
            }
            case 'LPSG_GALLERY_STORAGE_WRITE': {
                if (sender.tab.incognito === true) throw new Error('private-storage-disabled');
                // Scope comes from the bound source URL at initialization, never from caller input.
                // A disconnected gallery can still persist its own already-bound records: validate
                // against the extension's session-scoped binding established by its INIT handshake.
                const stored = await browser.storage.session.get(bindingKey(sender.tab.id));
                const binding = stored[bindingKey(sender.tab.id)];
                if (binding?.url !== LPSG_STORAGE.sha256(sender.url)) throw new Error('storage-binding-unavailable');
                const scope = binding.scope;
                if (!scope) throw new Error('storage-binding-unavailable');
                return storage.write(scope, message.key, message.value, message.expected);
            }
            case 'LPSG_GALLERY_DESCRIBE': return describe(bound.tabId, bound.token);
            case 'LPSG_GALLERY_SNAPSHOT': return sourceRequest(bound.tabId, 'LPSG_SOURCE_SNAPSHOT', {token: bound.token, offset: message.offset, revision: message.revision});
            case 'LPSG_GALLERY_SCAN': return sourceRequest(bound.tabId, 'LPSG_SOURCE_SCAN', {token: bound.token, mode: message.mode});
            case 'LPSG_GALLERY_CANCEL': return sourceRequest(bound.tabId, 'LPSG_SOURCE_CANCEL', {token: bound.token});
            case 'LPSG_GALLERY_RETURN':
                await describe(bound.tabId, bound.token);
                await browser.tabs.update(bound.tabId, {active: true});
                return {returned: true};
            case 'LPSG_GALLERY_CLOSE':
                // A closed or changed source must not redirect the user to a different page.
                try { await describe(bound.tabId, bound.token); await browser.tabs.update(bound.tabId, {active: true}); } catch { /* source gone */ }
                await browser.storage.session.remove(bindingKey(sender.tab.id)).catch(() => {});
                await browser.tabs.remove(sender.tab.id);
                return {closed: true};
            default: throw new Error('unknown-action');
        }
    });
    browser.runtime.onMessage.addListener((raw, sender) => {
        if (raw?.protocol !== 'scriptexts-extension') return undefined;
        return bridge.validEnvelope(raw) ? handle(raw, sender) : bridge.refuse(raw);
    });
    if (downloads.capabilities.native) {
        const wake = event => { void downloads.wake(typeof event === "number" ? event : event?.downloadId).catch(() => {}); };
        browser.downloads.onChanged.addListener(wake);
        browser.downloads.onErased?.addListener(wake);
        browser.runtime.onStartup?.addListener(wake);
    }
    browser.tabs.onRemoved.addListener(tabId => { void browser.storage.session.remove(bindingKey(tabId)).catch(() => {}); });
    browser.browserAction.onClicked.addListener(async tab => {
        if (!Number.isSafeInteger(tab?.id) || !bridge.siteUrl(tab.url)) return;
        try {
            await open(tab);
            await browser.browserAction.setTitle({tabId: tab.id, title: 'Open LPSG gallery'});
        } catch {
            await browser.browserAction.setTitle({tabId: tab.id, title: 'Gallery unavailable — reload the LPSG page'}).catch(() => {});
        }
    });
})();
