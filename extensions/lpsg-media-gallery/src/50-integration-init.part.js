    function getPagetualRoots(mutations) {
        const roots = [];

        mutations.forEach(mutation => {
            mutation.addedNodes.forEach(node => {
                if (!(node instanceof HTMLElement)) {
                    return;
                }

                const mightContainMedia =
                    node.matches?.(
                        ".message, .message--post, .block-body, .js-replyNewMessageContainer, " +
                        ".video-easter-egg-poster, a[href*='/attachments/'], img[src*='/attachments/']"
                    ) ||
                    node.querySelector?.(
                        ".message-cell--main, .message--post, .video-easter-egg-poster, " +
                        "a[href*='/attachments/'], a[href*='/data/attachments/'], " +
                        "img[src*='/attachments/'], img[src*='/data/attachments/'], " +
                        "video, source[src]"
                    );

                if (mightContainMedia) {
                    roots.push(node);
                }
            });
        });

        return roots;
    }

    function schedulePagetualScan(roots) {
        roots.forEach(root => state.pendingRoots.add(root));
        // A continuous stream of mutations must not indefinitely defer discovery.
        if (state.debounceTimer) return;
        state.debounceTimer = setTimeout(() => {
            state.debounceTimer = null;
            if (isSourceDocument && !sourceDocumentStillBound()) return;
            const rootsToScan = Array.from(state.pendingRoots);
            state.pendingRoots.clear();

            let added = 0;

            rootsToScan.forEach(root => {
                if (root.isConnected) added += addMediaItems(scanMedia(root, getThreadInfo()?.currentPage || 1));
            });

            if (added > 0 && state.container) {
                setProgress(`Pagetual added ${added} new media item(s).`, 1, 1);
                setTimeout(() => clearProgress(), 1200);
            }
        }, config.observerDebounceMs);
    }

    function startPagetualObserver() {
        if (state.observer) {
            return;
        }

        const root =
            document.querySelector(".p-body-main") ||
            document.querySelector(".block-container") ||
            document.body;

        state.observer = new MutationObserver(mutations => {
            const roots = getPagetualRoots(mutations);

            if (roots.length > 0) {
                schedulePagetualScan(roots);
            }
        });

        state.observer.observe(root, {
            childList: true,
            subtree: true,
        });
    }

    function createThreadTab() {
        if (document.querySelector(".pg-tab-launcher")) {
            return true;
        }

        const tabContainer =
            document.querySelector(".tabs") ||
            document.querySelector(".block-tabHeader") ||
            document.querySelector(".p-sectionLinks-list");

        if (!tabContainer) {
            return false;
        }

        const sampleTab =
            tabContainer.querySelector("a.tabs-tab") ||
            tabContainer.querySelector("a.block-tabHeader-tab") ||
            tabContainer.querySelector("a.p-sectionLinks-link");

        const tab = document.createElement("a");

        tab.href = "#";
        tab.className = sampleTab
            ? `${sampleTab.className.replace(/\bis-active\b/g, "").trim()} pg-gallery-launcher pg-tab-launcher`
            : "tabs-tab pg-gallery-launcher pg-tab-launcher";

        tab.textContent = "Gallery";
        tab.title = "Open Gallery";

        tab.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            if (isSourceDocument) void requestExtensionGallery(); else void openGallery();
        });

        tabContainer.appendChild(tab);
        return true;
    }

    function createNavButton() {
        if (document.querySelector(".pg-nav-launcher")) {
            return true;
        }

        const navGroups = document.querySelectorAll(".p-navgroup.p-account");

        if (navGroups.length === 0) {
            return false;
        }

        navGroups.forEach(navGroup => {
            if (navGroup.querySelector(".pg-nav-launcher")) {
                return;
            }

            const button = document.createElement("a");

            button.className = "p-navgroup-link u-ripple p-navgroup-link--iconic p-navgroup-link--iconic--media pg-gallery-launcher pg-nav-launcher";
            button.title = "Open Gallery";
            button.href = "#";
            button.innerHTML = `
                <i aria-hidden="true" class="fa fa-images"></i>
                <span class="p-navgroup-linkText">Gallery</span>
            `;

            button.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                if (isSourceDocument) void requestExtensionGallery(); else void openGallery();
            });

            navGroup.appendChild(button);
        });

        return true;
    }

    function closeToolsMenu() {
        const menu = document.getElementById("pg-tools-menu");
        const button = document.querySelector(".pg-floating-launcher");

        state.fabMenuOpen = false;
        menu?.classList.remove("visible");
        button?.classList.remove("pg-tools-open");
        button?.setAttribute("aria-expanded", "false");
    }

    // Source-side document identity is independent of browser background lifetime.
    let sourceToken = "";
    let sourceDocumentUrl = "";
    let sourceReady = false;
    let sourceSnapshot = null;
    let sourceRevoked = false;
    let sourceLeaseTimer = 0;
    let sourceProgress = {message: "", current: 0, total: 0};
    let galleryRevision = -1;
    let galleryForegroundRunning = false;
    let galleryForegroundResult = null;
    let galleryRefreshPromise = null;
    let gallerySourceConnected = false;
    let galleryPollTimer = 0;
    let galleryClosing = false;
    let galleryIdlePolls = 0;
    let galleryStatusKey = null;

    // The source lease is 120 seconds. Even the slowest visible heartbeat is
    // comfortably inside that lease; active scans keep the original cadence.
    function galleryPollDelay(scanning, quietPolls, constrained) {
        if (scanning) return 2000;
        return Math.min(30000, (constrained ? 4000 : 2000) * 2 ** Math.min(4, Math.max(0, quietPolls)));
    }
    function galleryConstrainedPolling() {
        return Boolean(mobileStorageRead("pg_mf_data_saver", navigator.connection?.saveData || false) ||
            /^(slow-2g|2g|3g)$/.test(navigator.connection?.effectiveType || "") ||
            (Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 2));
    }

    function sourceRefreshCurrent() {
        const info = getThreadInfo();
        if (info) state.lastKnownPage = Math.max(state.lastKnownPage || 1, ...discoverThreadPageUrls(document, info).map(getPageNumberFromUrl));
        addMediaItems(scanMedia(document, info?.currentPage || 1));
    }
    function releaseSourceActivity() {
        clearTimeout(sourceLeaseTimer);
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
        state.pendingRoots.clear();
        state.observer?.disconnect();
        state.observer = null;
        sourceReady = false;
        sourceSnapshot = null;
        cancelScan();
    }
    function sourceDocumentStillBound() {
        if (LPSG_BRIDGE.documentUrl(location.href) !== sourceDocumentUrl) {
            sourceRevoked = true;
            stopSourceVideoObserver();
            releaseSourceActivity();
        }
        return !sourceRevoked;
    }
    function ensureSourceReady() {
        clearTimeout(sourceLeaseTimer);
        // Do not leave an unattended source scan/observer indefinitely after a native tab close.
        sourceLeaseTimer = setTimeout(releaseSourceActivity, 120000);
        if (sourceReady) return;
        sourceReady = true;
        sourceRefreshCurrent();
        startPagetualObserver();
    }
    function assertSourceBinding(token, optional = false) {
        if (!sourceDocumentStillBound() || (!optional && token !== sourceToken) || (token && token !== sourceToken)) throw new Error("source-document-changed");
    }
    function sourceDescriptor() {
        const info = getThreadInfo();
        const pageUrls = info ? discoverThreadPageUrls(document, info) : [];
        return {token: sourceToken, url: sourceDocumentUrl, private: Boolean(browser.extension?.inIncognitoContext), title: String(document.title || "").slice(0, 300), lastPage: state.lastKnownPage || 1, pageUrls};
    }
    async function requestExtensionGallery() {
        try {
            const reply = await LPSG_BRIDGE.request(message => browser.runtime.sendMessage(message), "LPSG_OPEN_GALLERY");
            if (reply?.opened !== true) throw new Error("gallery-unavailable");
        } catch {
            showToast("extension-gallery", "Unable to open Gallery. Reload the original page and try again.", {level: "warn", timeout: 4500});
        }
    }
    let sourceVideoObserver = null;
    let sourceVideoTimer = null;
    const sourceVideoRoots = new Set();
    function stopSourceVideoObserver() {
        sourceVideoObserver?.disconnect();
        sourceVideoObserver = null;
        clearTimeout(sourceVideoTimer);
        sourceVideoTimer = null;
        sourceVideoRoots.clear();
    }
    function startSourceVideoObserver() {
        if (sourceVideoObserver || !sourceDocumentStillBound()) return;
        const selector = ".video-easter-egg-poster, .video-easter-egg-blocker, .video-easter-egg-overlay";
        const page = getThreadInfo()?.currentPage || 1;
        function queueRoot(root) {
            if (!root?.isConnected) return;
            sourceVideoRoots.add(root);
            if (sourceVideoTimer !== null) return;
            sourceVideoTimer = setTimeout(function flush() {
                sourceVideoTimer = null;
                if (!sourceDocumentStillBound()) { stopSourceVideoObserver(); return; }
                // Small slices avoid a large synchronous layout/media burst.
                for (let i = 0; i < 12 && sourceVideoRoots.size; i++) {
                    const current = sourceVideoRoots.values().next().value;
                    sourceVideoRoots.delete(current);
                    if (current.isConnected) unlockVideos(current, page);
                }
                if (sourceVideoRoots.size) sourceVideoTimer = setTimeout(flush, 0);
            }, 100);
        }
        function inspect(root) {
            const poster = root.closest?.(selector);
            if (poster) queueRoot(poster.parentElement || poster);
            root.querySelectorAll?.(selector).forEach(node => queueRoot(node.parentElement || node));
        }
        sourceVideoObserver = new MutationObserver(records => {
            for (const record of records) {
                if (record.type === "attributes") inspect(record.target);
                else for (const node of record.addedNodes) if (node instanceof HTMLElement) inspect(node);
            }
        });
        sourceVideoObserver.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ["src", "data-src", "data-video-url"]});
        inspect(document.body);
    }
    // Snapshot deltas are revision-bounded. An active source scan can append media
    // while the gallery drains a stable batch without restarting at page one.
    function readSourceSnapshot(offset, previousRevision) {
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(previousRevision) || previousRevision < -1) throw new Error("invalid-snapshot-cursor");
        const revision = state.mediaRevision;
        const base = {revision, total: 0, lastPage: state.lastKnownPage || 1, scanning: state.scanRunning, scanStarted: state.scanStarted, failed: state.scanPageFailures.size, progress: sourceProgress};
        if (offset === 0) {
            if (previousRevision === revision) {
                sourceSnapshot = null;
                return {...base, unchanged: true, items: [], next: null};
            }
            const items = getAllMedia().filter(item => previousRevision < 0 || (item.sourceRevision || 0) > previousRevision);
            sourceSnapshot = {revision, items};
        } else if (!sourceSnapshot || previousRevision !== sourceSnapshot.revision || offset > sourceSnapshot.items.length) {
            return {...base, restart: true, items: [], next: null};
        }
        const {items, revision: snapshotRevision} = sourceSnapshot;
        const end = Math.min(items.length, offset + LPSG_BRIDGE.BATCH);
        const result = {...base, revision: snapshotRevision, total: items.length, items: items.slice(offset, end).map(LPSG_BRIDGE.item).filter(Boolean), next: end < items.length ? end : null};
        if (result.next === null) sourceSnapshot = null;
        return result;
    }
    function installSourceIntegration() {
        sourceToken = LPSG_BRIDGE.newToken();
        sourceDocumentUrl = LPSG_BRIDGE.documentUrl(location.href);
        const receive = EXT_PROTOCOL_V2.adaptPromiseListener(async (message, sender) => {
            if (sender.id !== browser.runtime.id || sender.tab) throw new Error("sender-not-allowed");
            if (message.type === "LPSG_SOURCE_DESCRIBE") {
                assertSourceBinding(message.token, true);
                ensureSourceReady();
                return sourceDescriptor();
            }
            assertSourceBinding(message.token);
            ensureSourceReady();
            if (message.type === "LPSG_SOURCE_STORAGE_LEGACY") {
                try { return LPSG_STORAGE.readLegacy(globalThis.localStorage, storageScope, false); }
                catch { return {}; }
            }
            if (message.type === "LPSG_SOURCE_SNAPSHOT") {
                return readSourceSnapshot(message.offset, message.revision);
            }
            if (message.type === "LPSG_SOURCE_SCAN") {
                if (!["current", "all", "recent", "uncached"].includes(message.mode)) throw new Error("invalid-scan-mode");
                try {
                    const prefs = browser.extension?.inIncognitoContext ? {} : await LPSG_STORAGE.loadGlobal(browser.storage.local);
                    preferences.refreshGlobals?.(prefs);
                    mobileSetDataSaver(prefs.pg_mf_data_saver === undefined ? Boolean(navigator.connection?.saveData) : prefs.pg_mf_data_saver === "true", false);
                } catch { /* current session defaults remain available */ }
                assertSourceBinding(message.token);
                if (message.mode === "current" || !isThreadPage()) sourceRefreshCurrent();
                else if (!state.scanRunning) void scanAllThreadPages(message.mode);
                return {accepted: true, scanning: state.scanRunning};
            }
            if (message.type === "LPSG_SOURCE_CANCEL") { cancelScan(); return {cancelled: true}; }
            throw new Error("unknown-action");
        });
        browser.runtime.onMessage.addListener((raw, sender) => raw?.protocol === "scriptexts-extension" ? LPSG_BRIDGE.validEnvelope(raw) ? receive(raw, sender) : LPSG_BRIDGE.refuse(raw) : undefined);
        injectStyles();
        createThreadTab();
        createNavButton();
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pg-floating-launcher pg-gallery-launcher";
        button.setAttribute("aria-label", "Open Gallery in a new tab");
        button.textContent = "Gallery";
        button.addEventListener("click", () => void requestExtensionGallery());
        document.body.appendChild(button);
        startSourceVideoObserver();
        window.addEventListener("pagehide", () => { stopSourceVideoObserver(); releaseSourceActivity(); }, {passive: true});
        window.addEventListener("pageshow", event => { if (event.persisted) startSourceVideoObserver(); }, {passive: true});
        window.addEventListener("popstate", sourceDocumentStillBound, {passive: true});
        window.addEventListener("hashchange", sourceDocumentStillBound, {passive: true});
    }
    function gallerySourceStatus(message = "") {
        let status = document.getElementById("pg-source-state");
        if (!status && state.container) {
            status = document.createElement("div");
            status.id = "pg-source-state";
            status.setAttribute("role", "status");
            status.setAttribute("aria-live", "polite");
            state.container.querySelector(".pg-header")?.after(status);
        }
        if (status) {
            if (status.textContent !== message) status.textContent = message;
            if (status.hidden !== !message) status.hidden = !message;
        }
    }
    function gallerySourceUnavailable() {
        const wasConnected = gallerySourceConnected || state.scanRunning || galleryStatusKey !== "unavailable";
        gallerySourceConnected = false;
        state.scanRunning = false;
        galleryStatusKey = "unavailable";
        galleryIdlePolls = Math.min(4, galleryIdlePolls + 1);
        if (wasConnected) {
            if (!state.zipRunning) { setActionButtonsDisabled(false); clearProgress(); }
            setCancelButtonVisible(false);
        }
        gallerySourceStatus("Original page unavailable or changed. Existing items remain visible; reopen Gallery from the current website page to scan again.");
    }
    async function galleryRefresh() {
        if (galleryClosing || galleryForegroundRunning) return;
        if (galleryRefreshPromise) return galleryRefreshPromise;
        galleryRefreshPromise = (async () => {
            let offset = 0, revision = galleryRevision, restarted = false, changed = !gallerySourceConnected;
            let status = null;
            do {
                const result = await galleryContext.call("LPSG_GALLERY_SNAPSHOT", {offset, revision});
                if (!result || !Number.isSafeInteger(result.revision) || !Array.isArray(result.items) || result.items.length > LPSG_BRIDGE.BATCH || (result.next !== null && (!Number.isSafeInteger(result.next) || result.next <= offset || result.next > result.total))) throw new Error("invalid-snapshot");
                if (galleryClosing) return;
                if (result.restart) {
                    if (restarted) { galleryRevision = -1; return; }
                    restarted = true; offset = 0; revision = -1; continue;
                }
                changed ||= revision !== result.revision || result.items.length > 0;
                revision = result.revision;
                if (result.items.length) addMediaItems(result.items.map(LPSG_BRIDGE.item).filter(Boolean));
                gallerySourceConnected = true;
                state.lastKnownPage = result.lastPage || 1;
                state.scanStarted = result.scanStarted === true || Boolean(galleryForegroundResult && !galleryForegroundResult.stopped);
                state.scanRunning = result.scanning === true;
                status = result;
                offset = result.next;
                // Finish at most the current batch after backgrounding. The
                // next visible refresh restarts at zero rather than losing a tail.
                if (offset !== null && document.visibilityState === "hidden") {
                    galleryRevision = -1;
                    return;
                }
            } while (offset !== null);
            galleryRevision = revision;
            const progress = status.progress || {};
            const key = JSON.stringify([state.scanRunning, state.zipRunning, status.failed, progress.message, progress.current, progress.total]);
            if (key !== galleryStatusKey) {
                changed = true;
                galleryStatusKey = key;
                if (!state.zipRunning) {
                    setActionButtonsDisabled(state.scanRunning);
                    setCancelButtonVisible(state.scanRunning);
                    if (state.scanRunning) setProgress(progress.message || "Scanning original page…", progress.current || 0, progress.total || 0);
                    else clearProgress();
                }
                const stopped = !state.scanRunning && /^Scan (stopped|cancelled)/.test(progress.message || "");
                gallerySourceStatus(galleryForegroundResult?.failed ? `${galleryForegroundResult.failed} page(s) could not be scanned in this gallery. Retry Scan all; see Diagnostics.` : status.failed ? `${status.failed} page(s) could not be scanned. Retry from Scan all.` : stopped ? progress.message : "");
            }
            galleryIdlePolls = changed || state.scanRunning ? 0 : Math.min(4, galleryIdlePolls + 1);
        })().catch(gallerySourceUnavailable).finally(() => { galleryRefreshPromise = null; });
        return galleryRefreshPromise;
    }
    async function galleryRequestScan(mode) {
        if (galleryClosing || state.zipRunning || galleryForegroundRunning) return;
        // Iceraven/Firefox Android may freeze hidden website tabs. The active
        // gallery already holds a verified source binding and uses ordinary
        // authenticated HTTPS requests to that same thread with existing host permission.
        if (isAndroid && mode !== "current" && isThreadPage()) {
            if (galleryRefreshPromise) await galleryRefreshPromise;
            if (galleryClosing || galleryForegroundRunning || state.scanRunning) return;
            galleryForegroundRunning = true;
            galleryForegroundResult = null;
            clearTimeout(galleryPollTimer);
            gallerySourceStatus("");
            try {
                await scanAllThreadPages(mode, true);
                if (galleryForegroundResult?.failed) gallerySourceStatus(`${galleryForegroundResult.failed} page(s) could not be scanned in this gallery. Retry Scan all; see Diagnostics.`);
            } finally {
                galleryForegroundRunning = false;
                galleryIdlePolls = 0;
                scheduleGalleryPoll();
            }
            return;
        }
        try {
            const result = await galleryContext.call("LPSG_GALLERY_SCAN", {mode});
            if (result?.accepted !== true) throw new Error("scan-unavailable");
            galleryRevision = -1;
            galleryIdlePolls = 0;
            await galleryRefresh();
        } catch { gallerySourceUnavailable(); }
        finally { scheduleGalleryPoll(); }
    }
    function scheduleGalleryPoll() {
        clearTimeout(galleryPollTimer);
        if (galleryClosing || galleryForegroundRunning || document.visibilityState === "hidden") return;
        galleryPollTimer = setTimeout(async () => {
            if (galleryClosing || galleryForegroundRunning || document.visibilityState === "hidden") return;
            await galleryRefresh(); scheduleGalleryPoll();
        }, galleryPollDelay(state.scanRunning, galleryIdlePolls, galleryConstrainedPolling()));
    }
    async function galleryCloseTab() {
        if (state.zipRunning && !confirm("A ZIP job is running. Close the gallery and interrupt it?")) return;
        galleryClosing = true;
        clearTimeout(galleryPollTimer);
        try {
            if (state.scanAbortController) state.scanAbortController.abort();
            else if (state.scanRunning) await galleryContext.call("LPSG_GALLERY_CANCEL").catch(() => {});
            if (preferences.flush && !(await preferences.flush()) && !confirm("Some settings or recovery data could not be saved. Close anyway?")) {
                galleryClosing = false; scheduleGalleryPoll(); return;
            }
            await galleryContext.call("LPSG_GALLERY_CLOSE");
        } catch {
            galleryClosing = false;
            gallerySourceStatus("Could not close this tab. Use your browser's close-tab control.");
            scheduleGalleryPoll();
        }
    }
    async function installGalleryDocument() {
        injectStyles();
        document.getElementById("lpsg-startup")?.remove();
        state.lastKnownPage = galleryContext.descriptor.lastPage || 1;
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
                galleryIdlePolls = 0;
                void galleryRefresh().finally(scheduleGalleryPoll);
            } else clearTimeout(galleryPollTimer);
        });
        window.addEventListener("pagehide", () => { galleryClosing = true; clearTimeout(galleryPollTimer); state.scanAbortController?.abort(); state.zipAbortController?.abort(); mobileReleaseZipPartLinks(); }, {passive: true});
        window.addEventListener("pageshow", event => { if (event.persisted) { galleryClosing = false; void galleryRefresh().finally(scheduleGalleryPoll); } }, {passive: true});
        await openGallery();
        if (storageError) reportStorageError(storageError);
        scheduleGalleryPoll();
    }
    // The bundled ZIP implementation runs without remote code or blob-backed workers.
    if (typeof zip !== "undefined") zip.configure({ useWebWorkers: false });
    mobileSetDataSaver(Boolean(mobileStorageRead("pg_mf_data_saver", navigator.connection?.saveData || false)), false);
    // Re-evaluate optional browser network hints, without persisting an inferred preference.
    navigator.connection?.addEventListener?.("change", () => {
        mobileSetDataSaver(Boolean(mobileStorageRead("pg_mf_data_saver", navigator.connection?.saveData || false)), false);
        if (galleryContext) scheduleGalleryPoll();
    });
    if (galleryContext) void installGalleryDocument().catch(gallerySourceUnavailable);
    else if (isSourceDocument) installSourceIntegration();
    // No website-owned overlay or userscript runtime fallback in production.
})();