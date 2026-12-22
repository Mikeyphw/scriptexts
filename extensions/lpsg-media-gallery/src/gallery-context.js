/* Runs only in the extension-owned document. No arbitrary destination from messages. */
(() => {
    'use strict';
    const call = (action, payload) => LPSG_BRIDGE.request(message => browser.runtime.sendMessage(message), action, payload);
    globalThis.LPSG_GALLERY_CONTEXT = (async () => {
        const bound = LPSG_BRIDGE.parseGalleryUrl(browser.runtime.getURL('gallery.html'), location.href);
        if (!bound) throw new Error('invalid-gallery-binding');
        const descriptor = await call('LPSG_GALLERY_DESCRIBE');
        if (descriptor?.token !== bound.token || !LPSG_BRIDGE.documentUrl(descriptor.url)) throw new Error('source-document-changed');
        return Object.freeze({descriptor, call});
    })().catch(() => {
        document.getElementById('lpsg-startup-status').textContent = 'The original page is unavailable or has changed. Open Gallery from the current LPSG page.';
        const retry = document.getElementById('lpsg-startup-retry');
        retry.hidden = false;
        retry.addEventListener('click', () => location.reload());
        return null;
    });
})();
