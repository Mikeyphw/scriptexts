/* Gallery-only accessibility controller. Dialog changes are synchronized before focus moves. */
(() => {
    'use strict';
    let root, active, opener, lifecycle;
    const selectors = ['#pg-shortcut-panel.visible','#pg-gallery-more-sheet.visible','#pg-mf-search:not([hidden])','#pg-mf-downloads:not([hidden])','#pg-lightbox.active'];
    const visible = el => el && !el.disabled && !el.closest('[hidden],[inert],[aria-hidden="true"]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const focusable = el => [...el.querySelectorAll('button,input,select,textarea,a[href],video[controls],[tabindex]')].filter(n => n.tabIndex >= 0 && visible(n));
    const focus = el => { if (visible(el)) el.focus({preventScroll:true}); };
    function modal() { return selectors.map(selector => root?.querySelector(selector)).find(el => el && el.getClientRects().length); }
    function sync() {
        if (!root) return;
        const next = modal(), previous = active;
        if (next && !previous) opener = document.activeElement;
        // Move focus away before hiding/inerting the previous subtree.
        if (previous !== next && previous?.contains(document.activeElement)) document.activeElement.blur();
        active = next;
        const lightbox = root.querySelector('#pg-lightbox');
        for (const child of root.children) child.inert = Boolean(next && child !== next && child.id !== 'pg-sheet-backdrop');
        if (lightbox) {
            lightbox.inert = next !== lightbox;
            lightbox.setAttribute('aria-hidden', String(next !== lightbox));
            const hidden = lightbox.classList.contains('pg-controls-hidden');
            for (const part of lightbox.querySelectorAll('.pg-lb-header,.pg-lb-controls,.pg-lb-filmstrip')) part.inert = hidden;
            if (next === lightbox && (previous !== next || !visible(document.activeElement) || !lightbox.contains(document.activeElement))) {
                focus(lightbox.querySelector(hidden ? '#pg-lb-stage' : '#pg-grid-view'));
            }
        }
        if (next && next !== lightbox && (next !== previous || !next.contains(document.activeElement))) {
            focus(focusable(next)[0] || next);
        } else if (!next && previous) { focus(opener); opener = null; }
        updateTriggers(root);
    }
    function dispose() {
        lifecycle?.abort(); lifecycle = root = active = opener = null;
    }
    function install(container) {
        dispose(); lifecycle = new AbortController();
        root = container; active = opener = null;
        const lightbox = root.querySelector('#pg-lightbox');
        lightbox.setAttribute('role','dialog'); lightbox.setAttribute('aria-modal','true'); lightbox.setAttribute('aria-label','Media viewer');
        root.querySelector('#pg-lb-stage').tabIndex = 0;
        root.querySelector('#pg-lb-stage').setAttribute('aria-label','Media preview');
        root.querySelector('.pg-lb-counter').setAttribute('aria-live','polite');
        root.querySelector('.pg-filter-segment').setAttribute('role','group');
        document.addEventListener('keydown', event => {
            if (event.key !== 'Tab' || !active || !root.isConnected) return;
            if (active === lightbox && lightbox.classList.contains('pg-controls-hidden')) {
                // Keyboard users must always have a route to restore the controls.
                lightbox.dispatchEvent(new CustomEvent('pg-reveal-controls'));
                sync();
            }
            const nodes = focusable(active), index = nodes.indexOf(document.activeElement);
            if (!nodes.length) { event.preventDefault(); return; }
            if (index < 0 || (event.shiftKey ? index === 0 : index === nodes.length - 1)) {
                event.preventDefault(); focus(nodes[event.shiftKey ? nodes.length-1 : 0]);
            }
        }, {capture:true,signal:lifecycle.signal});
        sync();
    }
    function card(card) {
        const selected = card.classList.contains('pg-selected');
        card.setAttribute('role','group');
        const name = `${card.title.split(' · Enter')[0]} · Item ${Number(card.dataset.index)+1} · ${selected?'Selected':'Not selected'}`;
        if (card.getAttribute('aria-label') !== name) card.setAttribute('aria-label',name);
        const wrap = card.querySelector('.pg-select-wrap');
        if (wrap) wrap.inert = Boolean(card.closest('.pg-mobile-profile:not(.pg-selection-mode)'));
    }
    function updateTriggers(container) {
        for (const btn of container.querySelectorAll('[data-mf="search"],[data-mf="downloads"],[data-mf="more"]')) {
            const id = {search:'pg-mf-search',downloads:'pg-mf-downloads',more:'pg-gallery-more-sheet'}[btn.dataset.mf];
            btn.setAttribute('aria-haspopup','dialog'); btn.setAttribute('aria-controls',id);
            btn.setAttribute('aria-expanded',String(active?.id===id));
        }
    }
    function update(container) {
        if (!container) return;
        for (const btn of container.querySelectorAll('.pg-filter-btn')) btn.setAttribute('aria-pressed',String(btn.classList.contains('active')));
        for (const node of container.querySelectorAll('#pg-grid .pg-item')) card(node);
        updateTriggers(container);
    }
    globalThis.LPSG_A11Y = Object.freeze({install,dispose,sync,card,update,modal});
})();
