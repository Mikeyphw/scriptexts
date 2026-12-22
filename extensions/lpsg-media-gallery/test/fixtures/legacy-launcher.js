// Isolated browser fixture only; never assembled into the extension.
    function toggleToolsMenu() {
        const menu = document.getElementById("pg-tools-menu");
        const button = document.querySelector(".pg-floating-launcher");

        if (!menu || !button) {
            return;
        }

        if (!state.fabMenuOpen) {
            closeGalleryMoreSheet();
        }

        state.fabMenuOpen = !state.fabMenuOpen;
        menu.classList.toggle("visible", state.fabMenuOpen);
        button.classList.toggle("pg-tools-open", state.fabMenuOpen);
        button.setAttribute("aria-expanded", state.fabMenuOpen ? "true" : "false");
    }

    function prepareMediaToolAction() {
        if (isThreadPage()) {
            state.lastKnownPage = Math.max(1, state.lastKnownPage, getThreadInfo()?.currentPage || 1);
            addMediaItems(scanMedia(document, getThreadInfo()?.currentPage || 1));
            return;
        }

        addMediaItems(scanMedia(document, 1));
    }

    function openDebugOnlyPanel() {
        closeToolsMenu();
        buildGalleryUI();

        const container = document.getElementById("pg-container");

        container?.classList.remove("pg-visible");
        container?.classList.add("pg-debug-only");
        setDebugPanelVisible(true);
        showToast("debug-open", "Debug panel opened.", { level: "info", timeout: 1600 });
    }

    function runFabAction(action) {
        closeToolsMenu();

        if (action !== "open" && action !== "debug") {
            prepareMediaToolAction();
        }

        if (action === "open") {
            if (isSourceDocument) void requestExtensionGallery(); else void openGallery();
            return;
        }

        if (action === "scan") {
            void runManualRescan();
            return;
        }

        if (action === "zip") {
            void downloadAllAsZip();
            return;
        }

        if (action === "urls") {
            exportUrls();
            return;
        }

        if (action === "retryFailed") {
            void retryFailedZipItems();
            return;
        }

        if (action === "clearTempCache") {
            void clearTempCacheFromUi();
            return;
        }

        if (action === "debug") {
            openDebugOnlyPanel();
        }
    }

    function createFloatingButton() {
        if (document.querySelector(".pg-floating-launcher")) {
            return;
        }

        const button = document.createElement("button");
        const menu = document.createElement("div");

        button.type = "button";
        button.className = "pg-floating-launcher pg-gallery-launcher";
        button.textContent = "Media tools";
        button.setAttribute("aria-label", "Open media tools menu");
        button.setAttribute("aria-expanded", "false");
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            toggleToolsMenu();
        });

        menu.id = "pg-tools-menu";
        menu.className = "pg-tools-menu";
        menu.innerHTML = `
            <div class="pg-sheet-grabber" aria-hidden="true"></div>
            <div class="pg-tools-title">Media tools</div>
            <button type="button" data-action="open">Open gallery</button>
            <button type="button" data-action="scan">Scan all pages</button>
            <button type="button" data-action="zip">Download selected ZIP</button>
            <button type="button" data-action="urls">Export selected URLs</button>
            <button type="button" data-action="retryFailed">Retry failed ZIP</button>
            <button type="button" data-action="clearTempCache">Clear temp cache</button>
            <button type="button" data-action="debug">Diagnostics</button>
        `;

        menu.addEventListener("click", event => {
            const action = event.target.closest("button")?.dataset.action;

            if (!action) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            runFabAction(action);
        });

        document.addEventListener("click", event => {
            if (!event.target.closest(".pg-floating-launcher, #pg-tools-menu")) {
                closeToolsMenu();
            }
        }, true);

        document.body.appendChild(menu);
        document.body.appendChild(button);
        updateFloatingButtonLabel();
    }

    function createLaunchButtons() {
        createThreadTab();
        createNavButton();
        createFloatingButton();
    }

    function init() {
        injectStyles();
        void pruneExpiredCache().then(updateCacheStats).catch(() => {});

        if (isThreadPage()) {
            state.lastKnownPage = Math.max(1, ...discoverThreadPageUrls(document, getThreadInfo()).map(getPageNumberFromUrl));
            addMediaItems(scanMedia(document, getThreadInfo()?.currentPage || 1));
        } else {
            addMediaItems(scanMedia(document, 1));
        }

        startPagetualObserver();
        createLaunchButtons();

        setTimeout(() => {
            addMediaItems(scanMedia(document, getThreadInfo()?.currentPage || 1));
            createLaunchButtons();
        }, 750);

        setTimeout(() => {
            addMediaItems(scanMedia(document, getThreadInfo()?.currentPage || 1));
            createLaunchButtons();
        }, 1500);
    }

