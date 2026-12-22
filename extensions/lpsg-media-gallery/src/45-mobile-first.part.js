    /* LPSG mobile-first controls. Same IIFE, no external bridge or global exports. */
    const mobileUX = {
        favorites: new Set(), recent: new Set(), favoritesOnly: false, recentOnly: false,
        searchOpen: false, currentJob: null, currentThread: "", suppressGridClickUntil: 0,
        livePartLinks: new Map(), livePartReleases: new Map(), preparedShare: null, sourceIdSet: new Set(), sourceIndex: new Map(), resultCount: 0,
        confirmingPart: false, partCommitBusy: false, retryPreparing: false,
    };

    const zipWaiters = new Set();
    function notifyZipLifecycle() { for (const wake of zipWaiters) wake(); }
    async function waitForZipCondition(ready, signal) {
        const cancelled = () => new DOMException("ZIP cancelled.", "AbortError");
        if (signal?.aborted) throw cancelled();
        if (!ready()) await new Promise((resolve, reject) => {
            const clean = () => { zipWaiters.delete(wake); signal?.removeEventListener("abort", abort); };
            const wake = () => { if (ready()) { clean(); resolve(); } };
            const abort = () => { clean(); reject(cancelled()); };
            zipWaiters.add(wake);
            signal?.addEventListener("abort", abort, {once:true});
        });
        if (signal?.aborted) throw cancelled();
    }

    function mobileStorageRead(key, fallback = null) {
        try { return JSON.parse(preferences.getItem(key) || "null") ?? fallback; }
        catch { return fallback; }
    }
    function mobileStorageWrite(key, value) {
        try { return preferences.setItem(key, JSON.stringify(value)) ?? true; }
        catch { return false; }
    }
    function mobileThreadKey(suffix) {
        return `pg_mf_${suffix}_${getThreadCacheId()}`;
    }
    function mobileLoadCollections() {
        const thread = getThreadCacheId();
        if (mobileUX.currentThread !== thread) mobileUX.recent.clear();
        mobileUX.currentThread = thread;
        const saved = mobileStorageRead(mobileThreadKey("favorites"), []);
        mobileUX.favorites = mobileStorageRead("pg_mf_session_favorites", false) ? new Set() :
            new Set(Array.isArray(saved) ? saved.filter(x => typeof x === "string").slice(0, 2000) : []);
        state.filteredMediaCache = null;
    }
    async function mobileToggleFavorite(item) {
        if (!item?.id) return;
        if (mobileUX.favorites.has(item.id)) mobileUX.favorites.delete(item.id);
        else {
            mobileUX.favorites.add(item.id);
            if (mobileUX.favorites.size > 2000) mobileUX.favorites.delete(mobileUX.favorites.values().next().value);
        }
        const saved = mobileStorageRead("pg_mf_session_favorites", false) ? true : mobileStorageWrite(mobileThreadKey("favorites"), [...mobileUX.favorites].slice(-2000));
        refreshMobileLightboxActions();
        if (mobileUX.favoritesOnly) { state.filteredMediaCache = null; renderGrid(); }
        if (!(await saved)) {
            showToast("mf-storage", "Storage unavailable; favorite retained for this session.", { level: "warn", timeout: 3500 });
        }
    }
    function mobileMarkViewed(item) {
        if (!item?.id) return;
        if (mobileUX.preparedShare?.id !== item.id) mobileUX.preparedShare = null;
        mobileUX.recent.delete(item.id);
        mobileUX.recent.add(item.id);
        if (mobileUX.recentOnly) state.filteredMediaCache = null;
        if (mobileUX.recent.size > 200) mobileUX.recent.delete(mobileUX.recent.values().next().value);
    }
    function mobileRefreshFavoritesView() {
        state.filteredMediaCache = null;
        renderGrid();
    }
    // Keep the gallery inside the visible browser area without altering the host page's
    // viewport meta tag, disabling browser zoom, or moving desktop UI.
    function mobileInstallViewport(container) {
        const style = document.createElement("style");
        style.textContent = `
            #pg-container.pg-mobile-profile.pg-mf-viewport:not(.pg-debug-only) {
                box-sizing: border-box;
                inset: auto;
                top: var(--pg-mf-vp-top, 0px); left: var(--pg-mf-vp-left, 0px);
                width: var(--pg-mf-vp-width, 100%);
                height: var(--pg-mf-vp-height, 100vh);
                padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
                min-width: 0; min-height: 0;
            }
            @supports (height: 100dvh) {
                #pg-container.pg-mobile-profile.pg-mf-viewport:not(.pg-debug-only) { height: var(--pg-mf-vp-height, 100dvh); }
            }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-gallery-scroll { flex: 1 1 0; min-height: 0; }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-mf-sheet {
                box-sizing: border-box;
                left: env(safe-area-inset-left, 0px); right: env(safe-area-inset-right, 0px);
                max-height: min(89%, calc(100% - env(safe-area-inset-top, 0px)));
                min-height: 0; min-width: 0;
                scroll-padding-block: 12px;
            }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-mf-sheet > * { flex-shrink: 0; min-width: 0; }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-mf-sheet:focus-within {
                max-height: calc(100% - env(safe-area-inset-top, 0px));
            }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-sheet-backdrop { position: absolute; }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-bottom-sheet {
                position: absolute; box-sizing: border-box;
                left: calc(14px + env(safe-area-inset-left, 0px)); right: calc(14px + env(safe-area-inset-right, 0px));
                width: auto; max-width: 720px; margin-inline: auto; transform: none;
                max-height: min(89%, calc(100% - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)));
            }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-sheet-body { min-height: 0; }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-shortcut-panel {
                position: absolute; box-sizing: border-box; top: auto;
                left: calc(14px + env(safe-area-inset-left, 0px)); right: calc(14px + env(safe-area-inset-right, 0px));
                bottom: calc(12px + env(safe-area-inset-bottom, 0px));
                width: auto; max-width: 620px; margin-inline: auto; transform: none;
                max-height: min(89%, calc(100% - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)));
            }
            #pg-container.pg-mobile-profile.pg-mf-viewport .pg-shortcut-body { min-height: 0; }
            #pg-container.pg-mobile-profile.pg-mf-viewport #pg-lightbox { position: absolute; inset: 0; }
        `;
        container.appendChild(style);
        const viewport = window.visualViewport;
        const properties = ["--pg-mf-vp-top", "--pg-mf-vp-left", "--pg-mf-vp-width", "--pg-mf-vp-height"];
        let frame = null, disposed = false, layoutWidth = null, baselineScale = null;
        let keepFocusedVisible = false;
        function clear() {
            properties.forEach(name => container.style.removeProperty(name));
            container.classList.remove("pg-mf-viewport");
            layoutWidth = null; baselineScale = null;
        }
        function revealFocused() {
            const target = document.activeElement;
            const sheet = target?.closest?.(".pg-mf-sheet:not([hidden])");
            if (!sheet || !container.contains(sheet)) return;
            const bounds = sheet.getBoundingClientRect(), field = target.getBoundingClientRect();
            const top = bounds.top + 12, bottom = bounds.bottom - 12;
            if (field.top < top) sheet.scrollTop += field.top - top;
            else if (field.bottom > bottom) sheet.scrollTop += field.bottom - bottom;
        }
        function update() {
            frame = null;
            if (disposed) return;
            if (!container.isConnected) { dispose(); return; }
            if (!container.classList.contains("pg-mobile-profile") || container.classList.contains("pg-debug-only")) {
                mobileCloseSearch(false); mobileHideDownloads(false);
                if (container.classList.contains("pg-mf-viewport")) mobileResetZoom();
                clear(); keepFocusedVisible = false; return;
            }
            container.classList.add("pg-mf-viewport");
            // A desktop-width mobile browsing mode can start below scale 1. Keep its
            // initial scale, but do not chase intentional browser pinch-zoom events.
            if (layoutWidth !== window.innerWidth) {
                layoutWidth = window.innerWidth; baselineScale = null;
            }
            if (viewport) {
                const { width, height, offsetLeft, offsetTop, scale } = viewport;
                if ([width, height, offsetLeft, offsetTop, scale].every(Number.isFinite) && width > 0 && height > 0 && scale > 0) {
                    if (baselineScale === null) baselineScale = scale;
                    if (Math.abs(scale - baselineScale) <= Math.max(0.01, baselineScale * 0.02)) {
                        const values = [Math.max(0, offsetTop), Math.max(0, offsetLeft), width, height];
                        values.forEach((value, index) => {
                            const css = `${Math.round(value * 100) / 100}px`;
                            if (container.style.getPropertyValue(properties[index]) !== css) container.style.setProperty(properties[index], css);
                        });
                    } else { keepFocusedVisible = false; return; }
                } else properties.forEach(name => container.style.removeProperty(name));
            }
            if (state.lightboxZoomed && container.querySelector("#pg-lightbox.active")) mobileRenderZoom();
            if (keepFocusedVisible) revealFocused();
            keepFocusedVisible = false;
        }
        function schedule(reveal = false) {
            if (disposed) return;
            keepFocusedVisible ||= reveal;
            if (frame === null) frame = window.requestAnimationFrame(update);
        }
        const onResize = () => schedule(true);
        const onScroll = () => schedule();
        const onFocus = () => schedule(true);
        const onOrientation = () => { baselineScale = null; schedule(true); };
        const observer = new MutationObserver(records => {
            if (!container.isConnected) { dispose(); return; }
            // The gallery fades out before its DOM removal. Release an editable
            // focus immediately rather than leaving the keyboard open during that fade.
            if (records.some(record => record.target === container && record.type === "attributes" &&
                (record.oldValue || "").split(/\s+/).includes("pg-visible") &&
                !container.classList.contains("pg-visible"))) {
                mobileCloseSearch(false); mobileHideDownloads(false);
            }
            // Only profile/debug transitions affect the viewport; our own class
            // changes must not create an endless animation-frame loop.
            if (records.some(record => record.target === container && record.type === "attributes" &&
                ["pg-mobile-profile", "pg-debug-only"].some(name =>
                    (record.oldValue || "").split(/\s+/).includes(name) !== container.classList.contains(name)))) schedule(true);
        });
        function dispose() {
            if (disposed) return;
            disposed = true;
            observer.disconnect();
            if (frame !== null) window.cancelAnimationFrame(frame);
            window.removeEventListener("resize", onResize);
            window.removeEventListener("orientationchange", onOrientation);
            viewport?.removeEventListener("resize", onResize);
            viewport?.removeEventListener("scroll", onScroll);
            container.removeEventListener("focusin", onFocus);
            container.removeEventListener("focusout", onFocus);
            clear(); style.remove();
        }
        window.addEventListener("resize", onResize, { passive: true });
        window.addEventListener("orientationchange", onOrientation, { passive: true });
        viewport?.addEventListener("resize", onResize, { passive: true });
        viewport?.addEventListener("scroll", onScroll, { passive: true });
        container.addEventListener("focusin", onFocus);
        container.addEventListener("focusout", onFocus);
        observer.observe(container, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
        observer.observe(document.body, { childList: true });
        update();
    }

    function mobileOpenSearch() {
        const dialog = document.getElementById("pg-mf-search");
        if (!dialog) return;
        mobileHideDownloads(false);
        if (state.galleryMoreOpen) closeGalleryMoreSheet(false);
        mobileUX.searchOpen = true;
        dialog.hidden = false;
        dialog.setAttribute("aria-hidden", "false");
        dialog.classList.add("visible");
        globalThis.LPSG_A11Y?.sync();
        const input = dialog.querySelector("#pg-mf-query");
        if (input) input.value = state.gallerySearch || "";
        // Opening filters must not summon the keyboard. The search field remains
        // immediately available by tapping it or using keyboard navigation.
        dialog.querySelector("[data-mf-close=search]")?.focus({ preventScroll: true });
        const sort = dialog.querySelector("#pg-mf-sort");
        if (sort) sort.value = state.gallerySort;
        mobileRefreshSearch();
    }
    function mobileCloseSearch(restoreFocus = true) {
        const dialog = document.getElementById("pg-mf-search");
        mobileUX.searchOpen = false;
        if (!dialog || dialog.hidden) return;
        if (dialog.contains(document.activeElement)) document.activeElement.blur();
        dialog.hidden = true;
        dialog.setAttribute("aria-hidden", "true");
        dialog.classList.remove("visible");
        globalThis.LPSG_A11Y?.sync();
        if (state.gallerySearchTimer != null) renderGrid();
        if (restoreFocus) document.querySelector(state.selectionMode ? "#pg-mf-nav button[data-mf='more']" : "#pg-mf-nav button[data-mf='search']")?.focus({ preventScroll: true });
    }
    function mobileRefreshSearch() {
        const dialog = document.getElementById("pg-mf-search");
        if (!dialog || dialog.hidden) return;
        const page = dialog.querySelector("#pg-mf-page");
        if (page) refreshPageSelect(page);
        const sort = dialog.querySelector("#pg-mf-sort");
        if (sort) sort.value = state.gallerySort;
        dialog.querySelectorAll("[data-mf-filter]").forEach(btn => {
            const selected = btn.dataset.mfFilter === state.filter;
            btn.setAttribute("aria-pressed", String(selected));
        });
        const selectedOnly = dialog.querySelector("#pg-mf-selected-only");
        if (selectedOnly) selectedOnly.checked = state.selectedOnly;
        const grouped = dialog.querySelector("#pg-mf-group-by-page");
        if (grouped) grouped.checked = state.groupByPage;
        const favorites = dialog.querySelector("#pg-mf-favorites");
        if (favorites) favorites.setAttribute("aria-pressed", String(mobileUX.favoritesOnly));
        const recent = dialog.querySelector("#pg-mf-recent");
        if (recent) recent.setAttribute("aria-pressed", String(mobileUX.recentOnly));
        const count = dialog.querySelector("#pg-mf-result-count");
        if (count) count.textContent = state.gallerySearchTimer != null ? "Updating results…" : `${getFilteredMedia().length} matching items`;
    }
    function mobileSetDataSaver(enabled, persist = true) {
        const saved = Boolean(enabled);
        if (persist) mobileStorageWrite("pg_mf_data_saver", saved);
        const lowMemory = Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 2;
        const slowNetwork = /(?:^|[^0-9])(?:slow-2g|2g|3g)/i.test(navigator.connection?.effectiveType || "");
        const batch = saved || (isMobileProfile && (lowMemory || slowNetwork)) ? 1 : (isMobileProfile ? 2 : 4);
        config.fetchConcurrency = batch;
        config.scanConcurrency = batch;
        config.zipConcurrency = batch;
        config.maxRetries = saved ? 1 : (isMobileProfile ? 2 : 3);
        const input = document.getElementById("pg-mf-data-saver");
        if (input) input.checked = saved;
        const container = document.getElementById("pg-container");
        container?.classList.toggle("pg-mf-data-saver", saved);
        if (saved) stopActivePreviewVideo();
        scheduleMobileThumbnails();
    }
    function mobileUpdateDock() {
        const dock = document.getElementById("pg-mf-nav");
        if (!dock) return;
        const selected = state.selectedMediaIds.size;
        const editing = Boolean(state.selectionMode);
        const count = selected > 999 ? "999+" : String(selected);
        const focused = document.activeElement;
        for (const button of dock.querySelectorAll("[data-mf-mode]")) {
            button.hidden = button.dataset.mfMode !== (editing ? "selection" : "gallery");
        }
        for (const summary of dock.querySelectorAll("[data-mf-count]")) summary.textContent = count;
        const select = dock.querySelector("[data-mf='select']");
        const done = dock.querySelector("[data-mf='done']");
        select.setAttribute("aria-label", `Edit selection, ${selected} selected`);
        done.setAttribute("aria-label", `Done editing, ${selected} selected`);
        dock.querySelector("[data-mf='visible']").disabled = state.filteredMedia.length === 0;
        dock.querySelector("[data-mf='clear']").disabled = selected === 0;
        const zipButton = dock.querySelector("[data-mf='zip']");
        zipButton.disabled = state.zipRunning || selected === 0;
        zipButton.setAttribute("aria-label", state.zipRunning ? "ZIP already running" : `Download ZIP, ${selected} selected`);
        const status = dock.querySelector("#pg-mf-download-status");
        if (status) status.textContent = state.zipRunning ? (state.zipPaused ? "Paused" : "Running") : "Downloads";
        const dl = dock.querySelector("[data-mf='downloads']");
        if (dl) dl.setAttribute("aria-label", state.zipRunning ? (state.zipPaused ? "ZIP paused, download controls" : "ZIP running, download controls") : "Downloads and recovery");
        // Preserve keyboard focus when the contextual controls replace a focused button.
        if (focused && dock.contains(focused) && (focused.hidden || focused.disabled)) {
            (editing ? done : select).focus({ preventScroll: true });
        }
    }
    // X06: the individual-file queue is independent of the existing ZIP checkpoint.
    const downloadQueueUI = {result: null, busy: false, timer: null, page: 0};
    function downloadQueueAvailable() {
        return Boolean(galleryContext && !privateGallery && !galleryContext.descriptor.private && !storageError);
    }
    function downloadQueueEntry(item) {
        if (!item || !/^m:[0-9a-f]{64}$/.test(item.id)) return null;
        const url = LPSG_BRIDGE.mediaUrl(getDownloadSources(item)[0]);
        if (!url) return null;
        const ext = (getExtension(url) || "bin").toLowerCase();
        return {media: item.id, url, ext: /^(?:jpg|jpeg|png|gif|webp|avif|bmp|mp4|webm|mov|m4v|mkv|bin)$/.test(ext) ? ext : "bin"};
    }
    function downloadQueueStopPoll() { if (downloadQueueUI.timer !== null) clearTimeout(downloadQueueUI.timer); downloadQueueUI.timer = null; }
    function downloadQueueSchedule() {
        downloadQueueStopPoll();
        const root = document.getElementById("pg-mf-downloads");
        if (!root || root.hidden || document.visibilityState !== "visible" || !downloadQueueUI.result?.jobs.some(j => ["queued", "active", "paused"].includes(j.status))) return;
        downloadQueueUI.timer = setTimeout(() => { void downloadQueueAction("list"); }, mobileStorageRead("pg_mf_data_saver", false) ? 5000 : 2500);
    }
    function downloadQueueRender() {
        const panel = document.getElementById("pg-mf-native-queue");
        if (!panel || panel.hidden) return;
        const result = downloadQueueUI.result;
        const status = panel.querySelector("#pg-mf-queue-status");
        const list = panel.querySelector("#pg-mf-queue-jobs");
        const ready = downloadQueueAvailable();
        panel.querySelector("#pg-mf-queue-selected").disabled = !ready || downloadQueueUI.busy;
        panel.querySelector("#pg-mf-queue-refresh").disabled = !ready || downloadQueueUI.busy;
        if (!ready) { status.textContent = "Persistent file queue unavailable in private galleries or when storage is unavailable. Direct and ZIP downloads remain separate."; list.replaceChildren(); return; }
        if (!result) { status.textContent = "Refresh to read the persistent file queue."; panel.querySelector("#pg-mf-queue-prev").disabled = true; panel.querySelector("#pg-mf-queue-next").disabled = true; return; }
        const cap = result.capabilities;
        status.textContent = `${result.jobs.length} file job(s). ${cap.native ? "Browser download tracking available." : "Browser tracking unavailable. Use Open/save and confirm only after checking your Downloads."}${result.blocked ? " Resolve an uncertain launch before new native files can start." : ""}`;
        const pages = Math.max(1, Math.ceil(result.jobs.length / 25));
        downloadQueueUI.page = Math.min(downloadQueueUI.page, pages - 1);
        const old = document.activeElement;
        const focusKey = old?.closest("[data-queue-job]")?.dataset.queueJob;
        const focusAction = old?.dataset.queueAction;
        const fragment = document.createDocumentFragment();
        for (const job of result.jobs.slice().reverse().slice(downloadQueueUI.page * 25, (downloadQueueUI.page + 1) * 25)) {
            const row = document.createElement("div"); row.className = "pg-mf-queue-row"; row.dataset.queueJob = job.id;
            const label = document.createElement("p");
            const description = {complete:"Browser reported complete", confirmed:"User confirmed saved", attempted:"Save opened — not confirmed", missing:"Browser record unavailable or file missing", uncertain:"Launch uncertain — check browser Downloads", "needs-source":"Needs current source", manual:"Ready for manual save"}[job.status] || job.status;
            label.textContent = `${job.filename} · ${description}${job.total ? ` · ${formatBytes(job.bytes)} / ${formatBytes(job.total)}` : job.bytes ? ` · ${formatBytes(job.bytes)}` : ""}`;
            row.appendChild(label);
            const controls = document.createElement("div"); controls.className = "pg-mf-sheet-foot";
            const item = state.mediaById.get(job.media);
            const entry = item ? downloadQueueEntry(item) : null;
            const button = (action, text) => {const b = document.createElement("button"); b.type = "button"; b.dataset.queueAction = action; b.textContent = text; b.disabled = downloadQueueUI.busy; controls.appendChild(b);};
            if (["manual", "attempted"].includes(job.status) || (!cap.native && job.status === "needs-source")) {
                if (entry && !downloadQueueUI.busy) {
                    const link = document.createElement("a"); link.href = entry.url; link.download = job.filename; link.target = "_blank"; link.rel = "noopener noreferrer"; link.dataset.queueAction = "attempt"; link.textContent = "Open/save file"; controls.appendChild(link);
                } else if (!entry) {const hint = document.createElement("p"); hint.textContent = "Scan the source to locate this file again."; controls.appendChild(hint);}
            }
            if (job.status === "attempted") button("confirm", "Confirm saved");
            if (["failed", "missing", "needs-source", "uncertain", "canceled", "interrupted"].includes(job.status) && entry) button("retry", "Retry with current source");
            if (job.status === "uncertain") button("acknowledge", "Resolve uncertain launch");
            if (job.status === "active" && cap.pause) button("pause", "Pause file");
            if (["paused", "interrupted"].includes(job.status) && cap.resume) button("resume", "Resume file");
            if (["queued", "manual", "needs-source", "attempted"].includes(job.status) || (["active", "paused", "interrupted"].includes(job.status) && cap.cancel)) button("cancel", "Cancel job");
            if (["complete", "failed", "confirmed", "canceled", "missing"].includes(job.status)) button("forget", "Forget record");
            row.appendChild(controls); fragment.appendChild(row);
        }
        list.replaceChildren(fragment);
        panel.querySelector("#pg-mf-queue-page").textContent = `${downloadQueueUI.page + 1}/${pages}`;
        panel.querySelector("#pg-mf-queue-prev").disabled = downloadQueueUI.page === 0;
        panel.querySelector("#pg-mf-queue-next").disabled = downloadQueueUI.page + 1 >= pages;
        if (focusKey && focusAction) [...list.querySelectorAll("[data-queue-action]")].find(el => el.dataset.queueAction === focusAction && el.closest("[data-queue-job]")?.dataset.queueJob === focusKey)?.focus({preventScroll:true});
    }
    async function downloadQueueAction(action, payload = {}) {
        if (!downloadQueueAvailable() || downloadQueueUI.busy) return null;
        downloadQueueUI.busy = true; downloadQueueStopPoll();
        document.querySelectorAll("#pg-mf-native-queue button").forEach(button => { button.disabled = true; });
        // Keep the current DOM during a manual anchor click so the browser can perform its default action.
        try {
            const result = await galleryContext.call("LPSG_GALLERY_DOWNLOAD_QUEUE", {action, payload});
            if (!result || !Array.isArray(result.jobs) || !result.capabilities) throw Error("download-queue-unavailable");
            downloadQueueUI.result = result;
            return result;
        } catch {
            showToast("mf-file-queue", "File queue action was not acknowledged. Refresh and check browser Downloads before retrying.", {level:"warn", timeout:5000});
            return null;
        } finally {
            downloadQueueUI.busy = false;
            const panel = document.getElementById("pg-mf-native-queue");
            if (panel?.isConnected && !panel.closest("[hidden]")) downloadQueueRender();
            downloadQueueSchedule();
        }
    }
    async function downloadQueueSelected(items = getSelectedMedia()) {
        if (!items.length || items.length > 128) { showToast("mf-file-queue", "Select between 1 and 128 files per queue batch.", {level:"warn",timeout:4500}); return null; }
        const entries = items.map(downloadQueueEntry);
        if (entries.some(entry => !entry)) { showToast("mf-file-queue", "Some selected files have no safe download source. Adjust the selection.", {level:"warn",timeout:4500}); return null; }
        const result = await downloadQueueAction("enqueue", {items:entries});
        if (result) showToast("mf-file-queue", "File queue updated. Check Downloads for actual status.", {timeout:3000});
        return result;
    }
    function downloadQueueInstall(container, downloads) {
        if (!galleryContext) return;
        const panel = downloads.querySelector("#pg-mf-native-queue"); panel.hidden = false;
        const more = container.querySelector("#pg-more-file-queue"); if (more) more.hidden = false;
        panel.addEventListener("click", event => {
            const target = event.target.closest("button, a[data-queue-action]"); if (!target) return;
            if (target.id === "pg-mf-queue-selected") { void downloadQueueSelected(); return; }
            if (target.id === "pg-mf-queue-refresh") { void downloadQueueAction("list"); return; }
            if (["pg-mf-queue-prev", "pg-mf-queue-next"].includes(target.id)) {downloadQueueUI.page += target.id.endsWith("next") ? 1 : -1; downloadQueueRender(); return;}
            const action = target.dataset.queueAction, id = target.closest("[data-queue-job]")?.dataset.queueJob;
            const job = downloadQueueUI.result?.jobs.find(j => j.id === id);
            if (!job || !action) return;
            if (!downloadQueueAvailable()) {event.preventDefault();return;}
            if (downloadQueueUI.busy) {event.preventDefault(); return;}
            const payload = {id};
            if (["attempt", "retry"].includes(action)) {
                payload.item = downloadQueueEntry(state.mediaById.get(job.media));
                if (!payload.item || (action === "attempt" && target.href !== payload.item.url)) {event.preventDefault();return;}
            }
            if (action === "confirm" && !confirm(`Confirm ${job.filename} is saved in your Downloads?`)) return;
            if ((action === "retry" && job.status === "uncertain") || action === "acknowledge") {
                if (!confirm("Check browser Downloads first. An earlier launch may already have saved a file. Continue?")) return;
                payload.acknowledge = true;
            }
            void downloadQueueAction(action, payload);
        });
        container.querySelector("#pg-download-current")?.addEventListener("click", event => {
            if (!downloadQueueAvailable() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            const item = state.filteredMedia[state.currentIndex]; if (!item) return;
            event.preventDefault();
            void downloadQueueSelected([item]).then(result => {if(result && !result.capabilities.native && state.container === container){closeLightbox();mobileShowDownloads();}});
        });
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible" && downloads.isConnected) {
                mobileUpdateDock();
                if (!downloads.hidden) { mobileRenderDownloads(); void downloadQueueAction("list"); }
            } else downloadQueueStopPoll();
        });
        window.addEventListener("pagehide", downloadQueueStopPoll, {passive:true});
    }
    function mobileShowDownloads() {
        const dlg = document.getElementById("pg-mf-downloads");
        if (!dlg) return;
        if (mobileUX.searchOpen) mobileCloseSearch(false);
        if (state.galleryMoreOpen) closeGalleryMoreSheet(false);
        dlg.hidden = false;
        mobileRenderDownloads();
        dlg.classList.add("visible");
        dlg.setAttribute("aria-hidden", "false");
        globalThis.LPSG_A11Y?.sync();
        dlg.querySelector("button")?.focus({ preventScroll: true });
        if (typeof galleryContext !== "undefined" && galleryContext) { downloadQueueRender(); void downloadQueueAction("list"); }
    }
    function mobileHideDownloads(restoreFocus = true) {
        const dlg = document.getElementById("pg-mf-downloads");
        if (!dlg || dlg.hidden) return;
        if (typeof downloadQueueStopPoll === "function") downloadQueueStopPoll();
        if (dlg.contains(document.activeElement)) document.activeElement.blur();
        dlg.hidden = true;
        dlg.classList.remove("visible");
        dlg.setAttribute("aria-hidden", "true");
        globalThis.LPSG_A11Y?.sync();
        if (restoreFocus) {
            const dock = document.querySelector("#pg-mf-nav button[data-mf='downloads']");
            const target = dock?.getClientRects?.().length === 0 ? document.querySelector("#pg-desktop-more") : dock;
            target?.focus({ preventScroll: true });
        }
    }
    function mobileLoadCheckpoint() {
        const record = mobileStorageRead(mobileThreadKey("pending-zip"));
        if (!record || record.version !== 1 || record.thread !== getThreadCacheId()) return null;
        const ttlDays = mobileStorageRead("pg_mf_retention_days", 7);
        const ttl = [1, 7, 30].includes(ttlDays) ? ttlDays : 7;
        if (!Number.isFinite(record.createdAt) || Date.now() - record.createdAt > ttl * 86400000 || record.createdAt > Date.now() + 60000) return null;
        for (const key of ["sourceIds", "deliveredIds", "parts"]) {
            if (!Array.isArray(record[key]) || record[key].length > 5000) return null;
        }
        if (!record.sourceIds.every(id => typeof id === "string" && id.length <= 512)) return null;
        if (!record.deliveredIds.every(id => typeof id === "string" && id.length <= 512)) return null;
        if (!record.parts.every(p => p && typeof p === "object" && typeof p.fileName === "string" && p.fileName.length <= 512 && Number.isFinite(p.size) && p.size >= 0 &&
            (!p.itemIds || (Array.isArray(p.itemIds) && p.itemIds.length <= 5000 && p.itemIds.every(id => typeof id === "string" && id.length <= 512))))) return null;
        if (!Array.isArray(record.confirmedIds)) record.confirmedIds = [];
        if (!record.confirmedIds.every(id => typeof id === "string" && id.length <= 512)) return null;
        if (!record.results || typeof record.results !== "object" || Array.isArray(record.results)) record.results = {};
        if (Object.keys(record.results).length > 5000) return null;
        for (const [id, value] of Object.entries(record.results)) {
            if (id.length > 512 || !value || typeof value !== "object" ||
                !["archived", "failed", "download-triggered"].includes(value.status) ||
                !Number.isFinite(value.bytes) || value.bytes < 0) return null;
        }
        return record;
    }
    function mobileReleaseZipPartLinks(fileName = null) {
        for (const [name, href] of mobileUX.livePartLinks) {
            if (fileName && name !== fileName) continue;
            URL.revokeObjectURL(href);
            mobileUX.livePartLinks.delete(name);
            const release = mobileUX.livePartReleases.get(name);
            mobileUX.livePartReleases.delete(name);
            if (release) void release().catch(() => {});
            document.querySelectorAll?.("#pg-toast-zip a").forEach(link => { if (link.href === href) link.remove(); });
        }
    }
    function mobileSetCurrentZipJob(record) {
        mobileUX.currentJob = record;
        mobileUX.sourceIdSet = new Set(record?.sourceIds || []);
        mobileUX.sourceIndex = new Map((record?.sourceIds || []).map((id,index) => [id,index]));
        mobileUX.resultCount = Object.keys(record?.results || {}).length;
        notifyZipLifecycle();
    }
    async function mobilePersistZipJob(record) {
        if (!(await mobileStorageWrite(mobileThreadKey("pending-zip"), record))) return false;
        mobileSetCurrentZipJob(record);
        return true;
    }
    async function mobileDownloadCheckpoint(items, resumeJob = null, options = {}) {
        const previous = mobileUX.currentJob || mobileLoadCheckpoint();
        if (!items.length || items.length > 5000 || new Set(items.map(item => item.id)).size !== items.length) return false;
        if (resumeJob && (resumeJob !== previous || resumeJob.thread !== getThreadCacheId())) return false;
        const confirmed = new Set(resumeJob?.confirmedIds || []);
        const record = {
            version: 1, thread: getThreadCacheId(), createdAt: resumeJob?.createdAt || Date.now(), status: "running",
            jobId: options.jobId, grouping: options.grouping, partSerial: resumeJob?.partSerial || resumeJob?.parts?.length || 0,
            sourceIds: resumeJob ? [...resumeJob.sourceIds] : items.map(item => item.id),
            deliveredIds: [...confirmed], confirmedIds: [...confirmed], results: {},
            parts: (resumeJob?.parts || []).filter(part => part.state === "user-confirmed"),
        };
        if (resumeJob && (items.some(item => !record.sourceIds.includes(item.id) || confirmed.has(item.id)) ||
            items.length !== record.sourceIds.length - confirmed.size)) return false;
        for (const id of confirmed) if (resumeJob.results?.[id]) record.results[id] = resumeJob.results[id];
        // Preserve the prior attempts before replacing a checkpoint; never drop a
        // confirmed part on resume. An unconfirmed attempt is not an OS save receipt.
        if (previous?.parts?.length && (!resumeJob || previous.parts.some(part => part.state !== "user-confirmed"))) {
            const history = mobileStorageRead(mobileThreadKey("zip-history"), []);
            const entries = Array.isArray(history) ? history.slice(0, 4) : [];
            entries.unshift(previous);
            if (!(await mobileStorageWrite(mobileThreadKey("zip-history"), entries))) return false;
        }
        if (!(await mobilePersistZipJob(record))) return false;
        mobileReleaseZipPartLinks();
        return true;
    }
    async function mobileSaveDeliveredPart(entries, fileName, size, partSerial) {
        const job = mobileUX.currentJob;
        if (!job || mobileUX.partCommitBusy || mobileUX.confirmingPart) throw new Error("ZIP checkpoint is busy.");
        const trackedIds = entries.map(e => e.item?.id);
        const previousIds = new Set(job.deliveredIds);
        if (!trackedIds.length || new Set(trackedIds).size !== trackedIds.length ||
            trackedIds.some(id => !mobileUX.sourceIdSet.has(id) || previousIds.has(id)) ||
            !Number.isSafeInteger(partSerial) || partSerial !== (job.partSerial || 0) + 1 ||
            job.parts.some(part => part.state !== "user-confirmed" || part.fileName === fileName)) throw new Error("Invalid or unconfirmed prior ZIP part.");
        mobileUX.partCommitBusy = true;
        try {
            const part = {fileName, size, itemIds: trackedIds, savedAt: Date.now(), state: "prepared"};
            const record = {...job, partSerial, parts: [...job.parts, part], deliveredIds: [...job.deliveredIds, ...trackedIds]};
            if (!(await mobilePersistZipJob(record))) throw new Error("Final ZIP checkpoint could not be saved; download not triggered.");
            mobileRenderDownloads();
            return part;
        } finally { mobileUX.partCommitBusy = false; mobileRenderDownloads(); }
    }
    async function mobileMarkPartAttempt(part) {
        const job = mobileUX.currentJob;
        mobileUX.partCommitBusy = true;
        try {
            const record = {...job, parts: job.parts.map(p => p.fileName === part.fileName ? {...p, state: "download-triggered"} : p), results: {...job.results}};
            for (const id of part.itemIds) record.results[id] = {status: "download-triggered", bytes: job.results[id]?.bytes || 0};
            if (!(await mobilePersistZipJob(record))) throw new Error("Save requested but attempt checkpoint not acknowledged. Check Downloads before retrying.");
            mobileRenderDownloads();
        } finally { mobileUX.partCommitBusy = false; mobileRenderDownloads(); }
    }
    function mobileRecordItemResult(item, status, bytes = 0) {
        const job = mobileUX.currentJob;
        if (!job || !item?.id || !mobileUX.sourceIdSet.has(item.id)) return;
        if (!job.results || typeof job.results !== "object") job.results = Object.create(null);
        if (item.id === "__proto__" || item.id === "prototype" || item.id === "constructor") return;
        const isNew = !Object.prototype.hasOwnProperty.call(job.results, item.id);
        job.results[item.id] = {status, bytes: Math.max(0, Number(bytes) || 0)};
        if (isNew) mobileUX.resultCount += 1;
        // Unclosed writer contents are intentionally not durable delivery evidence.
        // Persist results at finalized-part and terminal checkpoints only.
    }
    async function mobileConfirmPartSaved(partIndex) {
        if (mobileUX.confirmingPart || mobileUX.partCommitBusy || mobileUX.retryPreparing) return;
        const job = mobileUX.currentJob || mobileLoadCheckpoint();
        const index = Number(partIndex);
        if (!job || !Number.isInteger(index) || index < 0 || index >= job.parts.length) return;
        const part = job.parts[index];
        if (part.state === "user-confirmed" || !confirm(`Confirm ${part.fileName} finished downloading and opens correctly?`)) return;
        mobileUX.confirmingPart = true;
        try {
            const ids = new Set(job.confirmedIds || []);
            (part.itemIds || []).forEach(id => ids.add(id));
            const record = {...job, confirmedIds: [...ids], parts: job.parts.map((p,i) => i === index ? {...p, state: "user-confirmed"} : p)};
            if (!(await mobilePersistZipJob(record))) {
                showToast("mf-storage", "Save confirmation could not be persisted. Retry confirmation before continuing.", {level: "warn", timeout: 4500});
                return;
            }
            mobileReleaseZipPartLinks(part.fileName);
        } finally { mobileUX.confirmingPart = false; notifyZipLifecycle(); mobileRenderDownloads(); }
    }
    async function mobileWaitForPartSaved(part, signal) {
        await waitForZipCondition(() => !mobileUX.confirmingPart && mobileUX.currentJob?.parts.some(p => p.fileName === part.fileName && p.state === "user-confirmed"), signal);
    }
    async function mobileSaveSelection() {
        if (state.selectedMediaIds.size > 5000) {
            showToast("mf-selection", "Cannot save more than 5,000 selected items. Narrow the selection first.", { level: "warn", timeout: 4500 });
            return;
        }
        const ids = [...state.selectedMediaIds];
        if (!(await mobileStorageWrite(mobileThreadKey("selection"), ids))) {
            showToast("mf-selection", "Unable to save selection: browser storage unavailable.", { level: "warn", timeout: 4500 });
        } else showToast("mf-selection", `Saved ${ids.length} selected media for this ${typeof privateGallery !== "undefined" && privateGallery ? "session" : "thread"}.`, { level: "ok", timeout: 2500 });
    }
    function mobileRestoreSelection() {
        const ids = mobileStorageRead(mobileThreadKey("selection"), []);
        if (!Array.isArray(ids) || ids.length > 5000) return;
        const available = ids.filter(id => typeof id === "string" && state.mediaById.has(id));
        state.selectedMediaIds = new Set(available);
        state.autoSelectNewMedia = false;
        setSelectionMode(available.length > 0);
        commitBulkSelection();
        showToast("mf-selection", `Restored ${available.length} selected items. Rescan for missing media.`, { level: "info", timeout: 2500 });
    }
    function mobileScanWithScope(mode) {
        const info = getThreadInfo();
        if (!info && !galleryContext) { addMediaItems(scanMedia(document, 1)); renderGrid(); return; }
        const count = galleryContext ? state.lastKnownPage : discoverThreadPageUrls(document, info).length;
        const estimate = mode === "recent" ? Math.min(5, count) : count;
        if (estimate > 40 && !confirm(`Scan up to ${estimate} thread pages? Mobile data and time may be significant.`)) return;
        mobileHideDownloads();
        void scanAllThreadPages(mode);
    }
    async function mobileFinishDownload(status) {
        if (!mobileUX.currentJob) return false;
        await waitForZipCondition(() => !mobileUX.confirmingPart);
        mobileUX.partCommitBusy = true;
        try { return await mobilePersistZipJob({...mobileUX.currentJob, status}); }
        finally { mobileUX.partCommitBusy = false; mobileRenderDownloads(); }
    }
    function mobileRenderDownloads() {
        const root = document.getElementById("pg-mf-downloads");
        // Checkpoint writes and explicit save actions are independent of this view.
        if (!root || root.hidden) return;
        const job = mobileUX.currentJob || mobileLoadCheckpoint();
        const info = root.querySelector("#pg-mf-job-text");
        const action = root.querySelector("#pg-mf-resume");
        const parts = root.querySelector("#pg-mf-parts");
        const summary = state.zipJobSummary;
        const statuses = Object.values(job?.results || {});
        const errors = statuses.filter(item => item?.status === "failed").length;
        if (info) info.textContent = state.zipRunning
            ? `${state.zipPaused ? "Paused" : "Running"}: ${summary?.completed || 0}/${summary?.total || 0} processed · ${formatBytes(summary?.archivedBytes || 0)} archived · ${errors} failed`
            : job ? `${job.status}: ${job.deliveredIds?.length || 0}/${job.sourceIds?.length || 0} items in completed ZIP parts · ${errors} failed. Download-triggered does not confirm a saved file.`
                  : "No saved download checkpoint.";
        if (parts) {
            parts.replaceChildren();
            const allParts = job?.parts || [];
            const visibleParts = allParts.map((part,index) => ({part,index})).filter(x => x.part.state !== "user-confirmed").slice(0, 12);
            if (visibleParts.length < 12) visibleParts.push(...allParts.map((part,index) => ({part,index})).filter(x => x.part.state === "user-confirmed").slice(-(12-visibleParts.length)));
            visibleParts.forEach(({part,index}) => {
                const row = document.createElement("div");
                row.textContent = `${part.fileName} · ${formatBytes(part.size)} · ${part.state === "user-confirmed" ? "user confirmed saved" : part.state === "prepared" ? "prepared; save not verified" : "save not verified"}`;
                if (part.state !== "user-confirmed") {
                    const confirmButton = document.createElement("button");
                    confirmButton.type = "button";
                    confirmButton.dataset.mfConfirm = String(index);
                    confirmButton.textContent = "Mark saved";
                    confirmButton.disabled = mobileUX.partCommitBusy || mobileUX.confirmingPart || mobileUX.retryPreparing;
                    row.appendChild(confirmButton);
                }
                const liveUrl = mobileUX.livePartLinks.get(part.fileName);
                if (liveUrl) {
                    const link = document.createElement("a");
                    link.href = liveUrl; link.download = part.fileName;
                    link.textContent = "Download part";
                    link.setAttribute("aria-label", `Download ${part.fileName} again`);
                    row.appendChild(link);
                }
                parts.appendChild(row);
            });
            const history = mobileStorageRead(mobileThreadKey("zip-history"), []);
            if (Array.isArray(history)) history.filter(old => old && typeof old === "object").slice(0, 4).forEach(old => {
                const row = document.createElement("div");
                row.textContent = `Earlier ${old.status || "interrupted"}: ${old.parts?.length || 0} part save attempts`;
                parts.appendChild(row);
            });
        }
        if (action) {
            const confirmed = new Set(job?.confirmedIds || []);
            const remaining = job?.sourceIds?.filter(id => !confirmed.has(id)) || [];
            action.hidden = state.zipRunning || remaining.length === 0;
            action.textContent = `Resume / retry remaining (${remaining.length})`;
        }
        root.querySelector("#pg-mf-retry-all")?.toggleAttribute("hidden", state.zipRunning || !job?.sourceIds?.length);
        const clear = root.querySelector("#pg-mf-clear-history");
        if (clear) clear.disabled = state.zipRunning;
        root.querySelector("#pg-mf-pause")?.toggleAttribute("hidden", !state.zipRunning);
        root.querySelector("#pg-mf-cancel")?.toggleAttribute("hidden", !state.zipRunning);
        const pause = root.querySelector("#pg-mf-pause");
        if (pause) pause.textContent = state.zipPaused ? "Resume current ZIP" : "Pause current ZIP";
    }
    async function mobileRetryRemaining(retryAll = false) {
        if (state.zipRunning || mobileUX.confirmingPart || mobileUX.retryPreparing) return;
        const job = mobileUX.currentJob || mobileLoadCheckpoint();
        if (!job || job.thread !== getThreadCacheId()) return;
        mobileUX.retryPreparing = true;
        try {
            const unconfirmed = job.parts.some(part => part.state !== "user-confirmed");
            if ((retryAll || unconfirmed) && !confirm(retryAll ? "Create a new archive including previously saved items?" : "Check Downloads and mark any saved parts first. Unconfirmed parts may already exist. Regenerate unresolved items?")) return;
            await loadThreadMetadataCache();
            if (state.zipRunning || (mobileUX.currentJob && mobileUX.currentJob !== job)) return;
            const completed = new Set(job.confirmedIds || []);
            const missingIds = job.sourceIds.filter(id => retryAll || !completed.has(id));
            const items = missingIds.map(id => state.mediaById.get(id)).filter(Boolean);
            if (!items.length || items.length !== missingIds.length) {
                showToast("mf-resume", `${missingIds.length-items.length} required items unavailable. Scan the thread again before retrying; no recovery IDs were dropped.`, {level: "warn", timeout: 4500});
                return;
            }
            mobileHideDownloads();
            state.lastZipItems = items;
            state.debugRunId += 1;
            // Same checkpoint on resume; confirmed entries and original file indices survive.
            // Retrying all explicitly starts a different job, leaving the old checkpoint in history.
            void runZipDownloadInBackground(items, state.debugRunId, retryAll ? null : job);
        } finally { mobileUX.retryPreparing = false; }
    }
    function mobileClearHistory() {
        if (state.zipRunning || mobileUX.confirmingPart || mobileUX.retryPreparing) { showToast("mf-privacy", "Cancel the active ZIP before clearing its recovery checkpoint.", { level: "warn" }); return; }
        mobileUX.recent.clear();
        mobileUX.favorites.clear();
        mobileUX.currentJob = null;
        state.zipJobSummary = null;
        if (globalThis.LPSG_STORAGE) preferences.removeItem("pg_zip_job_summary_v1_" + getThreadCacheId());
        mobileUX.sourceIdSet.clear();
        mobileUX.sourceIndex.clear();
        mobileUX.resultCount = 0;
        mobileReleaseZipPartLinks();
        mobileUX.preparedShare = null;
        for (const key of ["favorites", "pending-zip", "zip-history", "selection"]) {
            try { preferences.removeItem(mobileThreadKey(key)); } catch {}
        }
        mobileUX.favoritesOnly = false;
        mobileUX.recentOnly = false;
        mobileRefreshFavoritesView();
        mobileRenderDownloads();
    }
    async function mobileShareCurrent() {
        const item = state.filteredMedia[state.currentIndex];
        if (!item) return;
        const url = item.src;
        if (typeof navigator.share === "function") {
            try { await navigator.share({ title: "LPSG media", url }); return; }
            catch (error) { if (error?.name === "AbortError") return; }
        }
        showToast("mf-share", "Native sharing unavailable. Use Open media or Download.", { level: "warn", timeout: 4000 });
    }
    async function mobileFetchBoundedShareBlob(item, maxBytes) {
        // Independent, bounded read: never use an unbounded response.blob() for sharing.
        // Site-authenticated requests follow the existing download origin policy.
        for (const sourceUrl of getDownloadSources(item).slice(0, 8)) {
            const abort = new AbortController();
            const timeout = setTimeout(() => abort.abort(), Math.min(config.zipItemTimeoutMs, 60000));
            try {
                const response = await fetch(sourceUrl, {
                    credentials: "include", cache: "no-store",
                    ...(galleryContext ? { referrerPolicy: "no-referrer" } : { referrer: item.postUrl || sourceLocation.href }),
                    signal: abort.signal,
                    headers: { Accept: item.type === "video" ? "video/*,*/*;q=0.8" : "image/*,*/*;q=0.8" },
                });
                if (!response.ok || !response.body?.getReader) continue;
                const length = Number(response.headers.get("content-length")) || 0;
                if (length > maxBytes) throw new Error("Share file too large");
                const reader = response.body.getReader();
                const chunks = [];
                let bytes = 0;
                try {
                    while (true) {
                        const next = await reader.read();
                        if (next.done) break;
                        bytes += next.value.byteLength;
                        if (bytes > maxBytes) throw new Error("Share file too large");
                        chunks.push(next.value);
                    }
                } catch (error) { await reader.cancel().catch(() => {}); throw error; }
                if (!bytes) throw new Error("Empty media file");
                return new Blob(chunks, { type: response.headers.get("content-type") || "application/octet-stream" });
            } catch (error) {
                if (String(error?.message || "").includes("too large")) throw error;
                // Try the next source without persisting or exposing the private URL.
            } finally { clearTimeout(timeout); abort.abort(); }
        }
        throw new Error("No shareable media source");
    }
    async function mobileShareFileCurrent() {
        const item = state.filteredMedia[state.currentIndex];
        if (!item) return;
        if (typeof navigator.share !== "function" || typeof File !== "function") {
            showToast("mf-share-file", "File sharing is unavailable here. Use Share link or Download.", { level: "warn" });
            return;
        }
        if (mobileUX.preparedShare?.id === item.id) {
            const file = mobileUX.preparedShare.file;
            if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
                try { await navigator.share({ title: "LPSG media", files: [file] }); }
                catch (error) { if (error?.name !== "AbortError") showToast("mf-share-file", "Native file sharing was declined. Use Download.", { level: "warn" }); }
            } else showToast("mf-share-file", "Browser cannot share this file. Use Download.", { level: "warn" });
            return;
        }
        const maxBytes = 24 * 1024 * 1024;
        if (Number(item.size) > maxBytes) {
            showToast("mf-share-file", "File is over 24 MiB; use Download instead.", { level: "warn" });
            return;
        }
        showToast("mf-share-file", "Preparing file locally. Tap Share file again when ready.", { level: "info", timeout: 4500 });
        try {
            const blob = await mobileFetchBoundedShareBlob(item, maxBytes);
            const current = state.filteredMedia[state.currentIndex];
            if (current?.id !== item.id) return;
            if (blob.size > maxBytes) {
                showToast("mf-share-file", "File exceeds the safe mobile share budget; use Download.", { level: "warn" });
                return;
            }
            const file = new File([blob], buildFileName(item, state.currentIndex), {
                type: blob.type || "application/octet-stream",
            });
            if (typeof navigator.canShare !== "function" || !navigator.canShare({ files: [file] })) {
                showToast("mf-share-file", "Native file sharing unsupported for this file. Use Download.", { level: "warn" });
                return;
            }
            mobileUX.preparedShare = { id: item.id, file };
            showToast("mf-share-file", "File ready. Tap Share file again to open the Android share sheet.", { level: "ok", timeout: 5000 });
        } catch {
            showToast("mf-share-file", "Could not prepare file. Use Share link or Download.", { level: "warn" });
        }
    }
    function refreshMobileLightboxActions() {
        const item = state.filteredMedia[state.currentIndex];
        const fav = document.getElementById("pg-mf-favorite-action");
        const shareFile = document.getElementById("pg-mf-share-file-action");
        if (shareFile) shareFile.textContent = mobileUX.preparedShare?.id === item?.id ? "Share file" : "Prepare file";
        if (fav) {
            fav.textContent = item?.id && mobileUX.favorites.has(item.id) ? "★ Favorite" : "☆ Favorite";
            fav.setAttribute("aria-pressed", String(Boolean(item?.id && mobileUX.favorites.has(item.id))));
        }
    }
    function mobileInstallLightboxActions(container) {
        const controls = container.querySelector("#pg-lightbox .pg-lb-controls");
        if (!controls || controls.querySelector("#pg-mf-favorite-action")) return;
        const fav = document.createElement("button");
        fav.type = "button";
        fav.id = "pg-mf-favorite-action";
        fav.className = "pg-ctrl-btn";
        fav.textContent = "☆ Favorite";
        fav.setAttribute("aria-label", "Toggle favorite media");
        fav.onclick = () => mobileToggleFavorite(state.filteredMedia[state.currentIndex]);
        const share = document.createElement("button");
        share.type = "button";
        share.id = "pg-mf-share-action";
        share.className = "pg-ctrl-btn";
        share.textContent = "Share link";
        share.onclick = () => { void mobileShareCurrent(); };
        const shareFile = document.createElement("button");
        shareFile.type = "button";
        shareFile.id = "pg-mf-share-file-action";
        shareFile.className = "pg-ctrl-btn";
        shareFile.textContent = "Prepare file";
        shareFile.setAttribute("aria-label", "Prepare or share current media file");
        shareFile.onclick = () => { void mobileShareFileCurrent(); };
        controls.append(fav, share, shareFile);
    }
    function installMobileUX() {
        const container = document.getElementById("pg-container");
        if (!container || container.querySelector("#pg-mf-nav")) return;
        mobileLoadCollections();
        const dock = document.createElement("nav");
        dock.id = "pg-mf-nav";
        dock.className = "pg-mf-nav";
        dock.setAttribute("aria-label", "Mobile gallery navigation");
        dock.innerHTML = `
            <button type="button" data-mf="gallery" data-mf-mode="gallery" aria-label="Gallery"><i aria-hidden="true">▦</i><span>Gallery</span></button>
            <button type="button" data-mf="search" data-mf-mode="gallery" aria-label="Search and filters"><i aria-hidden="true">⌕</i><span>Search</span></button>
            <button type="button" data-mf="select" data-mf-mode="gallery" aria-label="Edit selection"><i aria-hidden="true">✓</i><span>Select <b id="pg-mf-selected" data-mf-count>0</b></span></button>
            <button type="button" data-mf="done" data-mf-mode="selection" hidden aria-label="Done editing selection"><i aria-hidden="true">✓</i><span>Done <b data-mf-count>0</b></span></button>
            <button type="button" data-mf="visible" data-mf-mode="selection" hidden aria-label="Select all matching media"><i aria-hidden="true">☑</i><span>Visible</span></button>
            <button type="button" data-mf="clear" data-mf-mode="selection" hidden aria-label="Clear selection and keep editing"><i aria-hidden="true">×</i><span>Clear</span></button>
            <button type="button" data-mf="zip" aria-label="Download ZIP" disabled><i aria-hidden="true">↓</i><span>ZIP</span></button>
            <button type="button" data-mf="downloads" aria-label="Downloads and recovery"><i aria-hidden="true">≡</i><span id="pg-mf-download-status">Downloads</span></button>
            <button type="button" data-mf="more" aria-label="More actions"><i aria-hidden="true">⋯</i><span>More</span></button>`;
        container.appendChild(dock);
        dock.addEventListener("click", event => {
            const button = event.target.closest("button[data-mf]");
            if (!button || button.hidden || button.disabled) return;
            const command = button.dataset.mf;
            if (command === "gallery") { mobileCloseSearch(false); mobileHideDownloads(false); closeGalleryMoreSheet(false); setSelectionMode(false); }
            else if (command === "search") mobileOpenSearch();
            else if (command === "select") { setSelectionMode(true); dock.querySelector("[data-mf='done']")?.focus({ preventScroll: true }); }
            else if (command === "done") { setSelectionMode(false); dock.querySelector("[data-mf='select']")?.focus({ preventScroll: true }); }
            else if (command === "visible") selectVisibleMedia();
            else if (command === "clear") deselectAllMedia(true);
            else if (command === "zip") void downloadAllAsZip();
            else if (command === "downloads") mobileShowDownloads();
            else if (command === "more") openGalleryMoreSheet();
        });
        const search = document.createElement("section");
        search.id = "pg-mf-search";
        search.className = "pg-mf-sheet";
        search.hidden = true;
        search.setAttribute("role", "dialog");
        search.setAttribute("aria-modal", "true");
        search.setAttribute("aria-hidden", "true");
        search.setAttribute("aria-label", "Mobile media search and filters");
        search.innerHTML = `<div class="pg-mf-sheet-head"><strong>Find media</strong><button type="button" data-mf-close="search" aria-label="Close search">×</button></div>
          <label>Search<input type="search" id="pg-mf-query" placeholder="Post, page, type, URL…" autocomplete="off"></label>
          <div class="pg-mf-chips" aria-label="Media types">
            <button type="button" data-mf-filter="all">All</button><button type="button" data-mf-filter="image">Images</button><button type="button" data-mf-filter="video">Videos</button>
          </div>
          <div class="pg-mf-chips"><button type="button" id="pg-mf-favorites" aria-pressed="false">★ Favorites</button><button type="button" id="pg-mf-recent" aria-pressed="false">Recently viewed</button></div>
          <label>Page<select id="pg-mf-page"><option value="all">All pages</option></select></label>
          <label>Sort<select id="pg-mf-sort"><option value="scan">Scan order</option><option value="page">Page</option><option value="type">Type</option><option value="likes-desc">Most liked</option><option value="likes-asc">Least liked</option><option value="duration-desc">Longest videos</option><option value="duration-asc">Shortest videos</option><option value="selected">Selected first</option></select></label>
          <label><input type="checkbox" id="pg-mf-selected-only"> Selected only</label>
          <label><input type="checkbox" id="pg-mf-group-by-page"> Group by page</label>
          <div class="pg-mf-sheet-foot"><span id="pg-mf-result-count" role="status"></span><button type="button" id="pg-mf-clear-filter">Clear filters</button><button type="button" id="pg-mf-show-results">Show results</button></div>`;
        container.appendChild(search);
        search.addEventListener("click", event => {
            const target = event.target.closest("button");
            if (!target) return;
            if (target.dataset.mfClose === "search" || target.id === "pg-mf-show-results") { mobileCloseSearch(); return; }
            if (target.dataset.mfFilter) {
                state.filter = target.dataset.mfFilter;
                container.querySelectorAll(".pg-filter-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.filter === state.filter));
                state.filteredMediaCache = null; renderGrid(); mobileRefreshSearch(); return;
            }
            if (target.id === "pg-mf-favorites") { mobileUX.favoritesOnly = !mobileUX.favoritesOnly; mobileUX.recentOnly = false; mobileRefreshFavoritesView(); mobileRefreshSearch(); return; }
            if (target.id === "pg-mf-recent") { mobileUX.recentOnly = !mobileUX.recentOnly; mobileUX.favoritesOnly = false; mobileRefreshFavoritesView(); mobileRefreshSearch(); return; }
            if (target.id === "pg-mf-clear-filter") resetGalleryFilters();
        });
        search.querySelector("#pg-mf-query").addEventListener("input", event => setGallerySearch(event.target.value));
        search.querySelector("#pg-mf-sort").addEventListener("change", event => setGallerySort(event.target.value));
        search.querySelector("#pg-mf-page").addEventListener("change", event => setPageFilter(event.target.value));
        search.querySelector("#pg-mf-selected-only").addEventListener("change", event => setSelectedOnly(event.target.checked));
        search.querySelector("#pg-mf-group-by-page").addEventListener("change", event => setGroupByPage(event.target.checked));
        const downloads = document.createElement("section");
        downloads.id = "pg-mf-downloads";
        downloads.className = "pg-mf-sheet";
        downloads.hidden = true;
        downloads.setAttribute("role", "dialog");
        downloads.setAttribute("aria-modal", "true");
        downloads.setAttribute("aria-hidden", "true");
        downloads.setAttribute("aria-label", "Downloads and recovery");
        downloads.innerHTML = `<div class="pg-mf-sheet-head"><strong>Downloads</strong><button type="button" id="pg-mf-downloads-close" aria-label="Close downloads">×</button></div>
          <section id="pg-mf-native-queue" hidden aria-label="Individual file queue">
          <h3>Individual file queue</h3><p id="pg-mf-queue-status" role="status">Refresh to read file jobs.</p>
          <div class="pg-mf-sheet-foot"><button type="button" id="pg-mf-queue-selected">Queue selected files (max 128)</button><button type="button" id="pg-mf-queue-refresh">Refresh file status</button></div>
          <div id="pg-mf-queue-jobs"></div>
          <div class="pg-mf-sheet-foot"><button type="button" id="pg-mf-queue-prev">Previous</button><span id="pg-mf-queue-page">1/1</span><button type="button" id="pg-mf-queue-next">Next</button></div>
          </section>
          <h3>ZIP jobs</h3><p id="pg-mf-job-text" role="status">No download started</p>
          <div class="pg-mf-sheet-foot"><button type="button" id="pg-mf-export-urls">Export URLs</button></div>
          <div id="pg-mf-parts" aria-label="Completed ZIP part save attempts"></div>
          <div class="pg-mf-sheet-foot"><button type="button" id="pg-mf-pause">Pause</button><button type="button" id="pg-mf-cancel">Cancel</button><button type="button" id="pg-mf-resume">Retry remaining</button><button type="button" id="pg-mf-retry-all">Retry all</button></div>
          <p id="pg-mf-storage-status" role="status" aria-live="polite" hidden></p>
          <label><input type="checkbox" id="pg-mf-data-saver"> Data saver (sequential downloads and scans)</label>
          <p>ZIP creation runs only while the browser keeps this page alive. A browser download being triggered is not confirmation it was saved.</p>
          <div class="pg-mf-sheet-foot"><button type="button" id="pg-mf-scan-current">Scan current page</button><button type="button" id="pg-mf-scan-recent">Last 5 pages</button><button type="button" id="pg-mf-scan-new">Uncached pages</button><button type="button" id="pg-mf-scan-all">All pages</button></div>
          <div class="pg-mf-sheet-foot"><button type="button" id="pg-mf-save-selection">Save selection</button><button type="button" id="pg-mf-restore-selection">Restore selection</button></div>
          <label><input type="checkbox" id="pg-mf-session-favorites"> Keep favorites only this session</label>
          <label>Recovery checkpoint retention<select id="pg-mf-retention"><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></label>
          <button type="button" id="pg-mf-clear-history">Clear favorites, selections, and ZIP recovery history for this thread</button>`;
        container.appendChild(downloads);
        downloadQueueInstall(container, downloads);
        downloads.addEventListener("click", event => {
            const clicked = event.target.closest("button");
            if (clicked?.dataset.mfConfirm !== undefined) { mobileConfirmPartSaved(clicked.dataset.mfConfirm); return; }
            const id = clicked?.id;
            if (id === "pg-mf-downloads-close") mobileHideDownloads();
            if (id === "pg-mf-export-urls") exportUrls();
            if (id === "pg-mf-pause") toggleZipPause();
            if (id === "pg-mf-cancel") cancelZipDownload();
            if (id === "pg-mf-resume") void mobileRetryRemaining();
            if (id === "pg-mf-save-selection") mobileSaveSelection();
            if (id === "pg-mf-restore-selection") mobileRestoreSelection();
            if (id === "pg-mf-retry-all") void mobileRetryRemaining(true);
            if (id === "pg-mf-clear-history") {
                if (confirm("Clear thread favorites and saved recovery checkpoints?")) mobileClearHistory();
            }
            if (id === "pg-mf-scan-current") { if (galleryContext) void galleryRequestScan("current"); else { addMediaItems(scanMedia(document, getThreadInfo()?.currentPage || 1)); renderGrid(); } mobileHideDownloads(); }
            if (["pg-mf-scan-recent", "pg-mf-scan-new", "pg-mf-scan-all"].includes(id)) {
                const mode = id === "pg-mf-scan-recent" ? "recent" : id === "pg-mf-scan-new" ? "uncached" : "all";
                mobileScanWithScope(mode);
            }
        });
        downloads.querySelector("#pg-mf-data-saver").addEventListener("change", event => mobileSetDataSaver(event.target.checked));
        const sessionFavorites = downloads.querySelector("#pg-mf-session-favorites");
        sessionFavorites.checked = Boolean(mobileStorageRead("pg_mf_session_favorites", false));
        sessionFavorites.addEventListener("change", event => {
            mobileStorageWrite("pg_mf_session_favorites", Boolean(event.target.checked));
            if (event.target.checked) { try { preferences.removeItem(mobileThreadKey("favorites")); } catch {} }
        });
        if (typeof privateGallery !== "undefined" && privateGallery) {
            const status = downloads.querySelector("#pg-mf-storage-status");
            status.hidden = false;
            status.textContent = "Private gallery: settings, selections and recovery records are held only in this tab.";
        }
        const retention = downloads.querySelector("#pg-mf-retention");
        retention.value = String(mobileStorageRead("pg_mf_retention_days", 7));
        retention.addEventListener("change", event => mobileStorageWrite("pg_mf_retention_days", Number(event.target.value)));
        mobileInstallLightboxActions(container);
        mobileInstallKeyboardAndLifecycle(container);
        mobileInstallViewport(container);
        mobileSetDataSaver(Boolean(mobileStorageRead("pg_mf_data_saver", navigator.connection?.saveData || false)), false);
        mobileSetCurrentZipJob(mobileLoadCheckpoint());
        if (mobileUX.currentJob?.status === "running" && !state.zipRunning) {
            mobileUX.currentJob.status = "interrupted";
            // Display interruption locally. Do not overwrite a checkpoint owned by another open gallery.
        }
        mobileUpdateDock();
        // Updates stay bounded: observe only the existing progress text, never the dock itself.
        const progressText = container.querySelector("#pg-progress-text");
        if (progressText) new MutationObserver(() => {
            if (document.visibilityState === "hidden" || !container.isConnected) return;
            mobileUpdateDock(); mobileRenderDownloads();
        })
            .observe(progressText, { childList: true, characterData: true, subtree: true });
    }

    // One touch owner on mobile. A sequence that ever pinched cannot become a swipe or tap.
    const mobileZoom = { scale: 1, x: 0, y: 0, cancelGesture: null };
    function mobileResetZoom() {
        mobileZoom.cancelGesture?.();
        mobileZoom.scale = 1; mobileZoom.x = 0; mobileZoom.y = 0;
        const img = document.querySelector("#pg-lb-stage img.pg-lb-media");
        if (img) { img.style.transform = ""; img.style.transformOrigin = ""; img.classList.remove("pg-zoomed"); }
        state.lightboxZoomed = false;
    }
    function mobileZoomBounds(width, height, stageWidth, stageHeight, scale) {
        return { x: Math.max(0, (width * scale - stageWidth) / 2), y: Math.max(0, (height * scale - stageHeight) / 2) };
    }
    function mobileZoomAnchor(scale, x, y, next, from, to, center) {
        const ratio = next / scale;
        return { x: to.x - center.x - (from.x - center.x - x) * ratio,
            y: to.y - center.y - (from.y - center.y - y) * ratio };
    }
    function mobileRenderZoom() {
        const img = document.querySelector("#pg-lb-stage img.pg-lb-media");
        const stage = document.getElementById("pg-lb-stage");
        if (!img || !stage) return;
        const { x: boundX, y: boundY } = mobileZoomBounds(img.clientWidth, img.clientHeight, stage.clientWidth, stage.clientHeight, mobileZoom.scale);
        mobileZoom.x = Math.max(-boundX, Math.min(boundX, mobileZoom.x));
        mobileZoom.y = Math.max(-boundY, Math.min(boundY, mobileZoom.y));
        img.style.transform = mobileZoom.scale === 1 ? "" : `translate3d(${mobileZoom.x}px, ${mobileZoom.y}px, 0) scale(${mobileZoom.scale})`;
        img.style.transformOrigin = "center center";
        img.classList.toggle("pg-zoomed", mobileZoom.scale > 1.05);
        state.lightboxZoomed = mobileZoom.scale > 1.05;
    }
    function mobileSetZoom(next, from, to = from) {
        const img = document.querySelector("#pg-lb-stage img.pg-lb-media");
        if (!img || !img.clientWidth || !img.clientHeight) return;
        const rect = img.getBoundingClientRect();
        const center = { x: (rect.left + rect.right) / 2 - mobileZoom.x, y: (rect.top + rect.bottom) / 2 - mobileZoom.y };
        next = Math.max(1, Math.min(4, next));
        const offset = mobileZoomAnchor(mobileZoom.scale, mobileZoom.x, mobileZoom.y, next, from, to, center);
        mobileZoom.scale = next;
        mobileZoom.x = mobileZoom.scale === 1 ? 0 : offset.x;
        mobileZoom.y = mobileZoom.scale === 1 ? 0 : offset.y;
        mobileRenderZoom();
    }
    function mobileInstallZoom(container) {
        const stage = container.querySelector("#pg-lb-stage");
        if (!stage || stage.dataset.pgMfZoom) return;
        stage.dataset.pgMfZoom = "1";
        let gesture = null, tap = null, timer = null, suppressUntil = 0;
        const active = () => isMobileLayout() && container.isConnected && !document.hidden && container.querySelector("#pg-lightbox").classList.contains("active");
        const eligible = event => active() && !event.target.closest("video, button, a, .pg-ios-play-btn") &&
            !container.querySelector("#pg-lightbox").classList.contains("pg-video-open");
        const point = t => ({ x: t.clientX, y: t.clientY });
        const midpoint = (a, b) => ({ x: (a.clientX+b.clientX)/2, y: (a.clientY+b.clientY)/2 });
        const distance = (a, b) => Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
        const cancelTap = () => { if (timer !== null) clearTimeout(timer); timer = null; tap = null; };
        const cancel = () => { gesture = null; cancelTap(); };
        mobileZoom.cancelGesture = cancel;
        const suppress = () => { suppressUntil = performance.now() + 700; };
        function beginPinch(touches) {
            const a = touches[0], b = touches[1];
            gesture.pinched = true; gesture.moved = true; cancelTap();
            gesture.pair = [a.identifier, b.identifier]; gesture.distance = distance(a,b); gesture.mid = midpoint(a,b);
        }
        stage.addEventListener("touchstart", event => {
            if (!eligible(event)) { cancel(); return; }
            if (!event.touches.length) return;
            suppress();
            if (!gesture) {
                const finger = event.touches[0];
                gesture = { id: finger.identifier, start: point(finger), last: point(finger), moved: false, pinched: false, pair: null,
                    wasZoomed: state.lightboxZoomed };
            }
            if (event.touches.length === 2) beginPinch(event.touches);
            else if (event.touches.length > 2) { gesture.pinched = true; gesture.moved = true; gesture.pair = null; cancelTap(); }
        }, { passive: true });
        stage.addEventListener("touchmove", event => {
            if (!eligible(event) || !gesture) return;
            suppress();
            if (event.touches.length >= 2) {
                if (event.cancelable) event.preventDefault();
                if (event.touches.length !== 2) { gesture.pair = null; gesture.pinched = true; gesture.moved = true; return; }
                const fingers = Array.from(event.touches);
                const a = fingers.find(t => t.identifier === gesture.pair?.[0]), b = fingers.find(t => t.identifier === gesture.pair?.[1]);
                if (!a || !b) { beginPinch(fingers); return; }
                const d = distance(a,b), mid = midpoint(a,b);
                if (gesture.distance > 0 && d > 0) mobileSetZoom(mobileZoom.scale * d / gesture.distance, gesture.mid, mid);
                gesture.distance = d; gesture.mid = mid;
                return;
            }
            const finger = Array.from(event.touches).find(t => t.identifier === gesture.id);
            if (!finger) return;
            const current = point(finger), dx = current.x - gesture.start.x, dy = current.y - gesture.start.y;
            if (Math.hypot(dx,dy) > 12) { gesture.moved = true; cancelTap(); }
            if (state.lightboxZoomed) {
                mobileZoom.x += current.x - gesture.last.x; mobileZoom.y += current.y - gesture.last.y; mobileRenderZoom();
            }
            if ((gesture.moved || gesture.pinched || state.lightboxZoomed) && event.cancelable) event.preventDefault();
            gesture.last = current;
        }, { passive: false });
        stage.addEventListener("touchend", event => {
            if (!gesture) return;
            suppress();
            if (!eligible(event)) { cancel(); return; }
            if (event.touches.length) {
                gesture.pinched = true; gesture.moved = true; gesture.pair = null;
                const finger = event.touches[0]; gesture.id = finger.identifier; gesture.last = point(finger);
                return;
            }
            const finished = gesture; gesture = null;
            if (finished.pinched || finished.wasZoomed && finished.moved) {
                if (mobileZoom.scale <= 1.05) { mobileZoom.scale = 1; mobileZoom.x = mobileZoom.y = 0; mobileRenderZoom(); }
                return;
            }
            const finger = Array.from(event.changedTouches).find(t => t.identifier === finished.id);
            if (!finger) return;
            const current = point(finger), dx = current.x - finished.start.x, dy = current.y - finished.start.y;
            if (!state.lightboxZoomed && dy > 90 && Math.abs(dy) > Math.abs(dx)*1.2) { cancelTap(); closeLightbox(); return; }
            if (!state.lightboxZoomed && Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy)*1.15) { cancelTap(); navLightbox(dx < 0 ? 1 : -1); return; }
            if (finished.moved || Math.hypot(dx,dy)>12) return;
            if (tap && performance.now()-tap.at <= 300 && Math.hypot(current.x-tap.x,current.y-tap.y) <= 40) {
                cancelTap(); mobileSetZoom(state.lightboxZoomed ? 1 : 2,current); return;
            }
            cancelTap(); tap = { ...current, at: performance.now() };
            timer = setTimeout(() => { cancelTap(); if (active()) toggleLightboxControls(); }, 300);
        }, { passive: true });
        stage.addEventListener("touchcancel", () => {
            if (!gesture && !tap) return;
            suppress(); cancel();
            if (mobileZoom.scale <= 1.05) { mobileZoom.scale = 1; mobileZoom.x = mobileZoom.y = 0; mobileRenderZoom(); }
        }, { passive: true });
        stage.addEventListener("click", event => {
            if (!eligible(event)) return;
            if (performance.now() < suppressUntil) { event.preventDefault(); return; }
            if (event.detail > 1) return;
            cancelTap(); timer = setTimeout(() => { cancelTap(); if (active()) toggleLightboxControls(); }, 300);
        });
        stage.addEventListener("dblclick", event => {
            if (!eligible(event) || performance.now() < suppressUntil) return;
            cancelTap(); event.preventDefault(); mobileSetZoom(state.lightboxZoomed ? 1 : 2, point(event));
        });
    }
    function mobileInstallSwipeSelection(container) {
        const grid = container.querySelector("#pg-grid");
        if (!grid || grid.dataset.pgMfSwipe) return;
        grid.dataset.pgMfSwipe = "1";
        let pointer = null;
        grid.addEventListener("click", event => {
            if (performance.now() < mobileUX.suppressGridClickUntil) {
                event.preventDefault(); event.stopImmediatePropagation();
                mobileUX.suppressGridClickUntil = 0;
            }
        }, true);
        const apply = (item, gesture) => {
            if (!item || !state.mediaById.has(item.id) || gesture.seen.has(item.id)) return false;
            gesture.seen.add(item.id);
            if (state.selectedMediaIds.has(item.id) === gesture.select) return false;
            if (gesture.select) state.selectedMediaIds.add(item.id);
            else {
                state.selectedMediaIds.delete(item.id);
                state.autoSelectNewMedia = false;
            }
            gesture.changed = true;
            invalidateSelectionCaches();
            return true;
        };
        grid.addEventListener("pointerdown", event => {
            if (!isMobileLayout() || !event.isPrimary) return;
            mobileUX.suppressGridClickUntil = 0;
            if (event.pointerType !== "touch" || event.target.closest("button, a, input, label")) return;
            const item = getMediaFromCard(event.target.closest(".pg-item[data-media-id]"));
            if (!item) return;
            pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, anchor: item, editing: state.selectionMode, select: !state.selectedMediaIds.has(item.id), horizontal: false, changed: false, seen: new Set() };
        }, { capture: true, passive: true });
        grid.addEventListener("pointermove", event => {
            if (!pointer || event.pointerId !== pointer.id) return;
            const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
            if (Math.hypot(dx, dy) > 10 && state.cardLongPressTimer) {
                clearTimeout(state.cardLongPressTimer);
                state.cardLongPressTimer = null;
            }
            if (!state.selectionMode || !pointer.editing) return;
            let changed = false;
            if (!pointer.horizontal && Math.abs(dy) > 20 && Math.abs(dy) > Math.abs(dx) * 1.2) { pointer = null; return; }
            if (!pointer.horizontal && Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                pointer.horizontal = true;
                changed = apply(pointer.anchor, pointer);
                // Keep receiving moves even if the pointer crosses an unmounted row.
                try { grid.setPointerCapture(event.pointerId); } catch {}
            }
            if (!pointer.horizontal) return;
            mobileUX.suppressGridClickUntil = performance.now() + 650;
            if (event.cancelable) event.preventDefault();
            const card = document.elementFromPoint(event.clientX, event.clientY)?.closest(".pg-item[data-media-id]");
            if (card && grid.contains(card)) changed = apply(getMediaFromCard(card), pointer) || changed;
            if (changed) { syncRenderedSelectionState(); updateSelectionSummary(); }
        }, { capture: true, passive: false });
        const finish = event => {
            if (!pointer || pointer.id !== event.pointerId) return;
            // Transferring implicit capture from a descendant to the grid emits
            // a bubbling lostpointercapture before subsequent captured moves.
            if (event.type === "lostpointercapture" && event.target !== grid && grid.hasPointerCapture?.(event.pointerId)) return;
            const gesture = pointer;
            pointer = null;
            if (gesture.horizontal) mobileUX.suppressGridClickUntil = performance.now() + 650;
            if (gesture.changed) commitBulkSelection();
        };
        ["pointerup", "pointercancel", "lostpointercapture"].forEach(name => grid.addEventListener(name, finish, { passive: true }));
    }
    function mobileInstallKeyboardAndLifecycle(container) {
        container.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                if (mobileUX.searchOpen) { event.preventDefault(); event.stopPropagation(); mobileCloseSearch(); }
                else if (!document.getElementById("pg-mf-downloads")?.hidden) { event.preventDefault(); event.stopPropagation(); mobileHideDownloads(); }
            }
        }, true);
        mobileInstallSwipeSelection(container);
        mobileInstallZoom(container);
    }
