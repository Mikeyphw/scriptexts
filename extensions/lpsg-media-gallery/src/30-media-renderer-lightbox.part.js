    function getAllMedia() {
        if (!state.allMediaCache) {
            state.allMediaCache = Array.from(state.mediaById.values());
        }

        return state.allMediaCache;
    }

    let videoPosterCatalog = null;
    function getDisplayVideoPoster(item) {
        if (!item?.poster) return "";
        if (!videoPosterCatalog || videoPosterCatalog.revision !== state.mediaRevision) {
            const groups = new Map();
            for (const video of getAllMedia()) {
                if (video.type !== "video" || !video.poster) continue;
                const group = groups.get(video.poster) || [];
                group.push(video); groups.set(video.poster, group);
            }
            const allowed = new Set();
            for (const group of groups.values()) {
                if (group.length === 1) allowed.add(group[0].id);
                else {
                    const matched = group.filter(video => videoPosterMatchesSource(video.poster, [video.src, ...(video.sources || [])]));
                    if (matched.length === 1) allowed.add(matched[0].id);
                }
            }
            videoPosterCatalog = {revision:state.mediaRevision, allowed};
        }
        return videoPosterCatalog.allowed.has(item.id) ? item.poster : "";
    }

    function buildMediaSearchText(item) {
        return [
            item.type,
            item.subType,
            item.pageNumber ? `page ${item.pageNumber}` : "",
            item.pageNumber ? String(item.pageNumber) : "",
            item.src,
            item.thumb,
            item.poster,
            item.postUrl,
            item.postId,
            item.likeCount != null && Number.isFinite(Number(item.likeCount)) ? `likes ${item.likeCount}` : "",
            Number.isFinite(Number(item.durationSeconds)) ? `duration ${formatDuration(item.durationSeconds)}` : "",
            getExtension(item.src || ""),
        ].filter(Boolean).join(" ").toLowerCase();
    }

    // Retain one sorted catalog per media revision/order. Search and filter
    // changes reuse this order rather than sorting the entire gallery per keystroke.
    function getSortedMedia(sort) {
        const order = state.groupByPage ? "page" : sort;
        const key = JSON.stringify([state.mediaRevision, order, order === "selected" ? state.selectionRevision : 0]);
        if (state.sortedMediaCache?.key === key) return state.sortedMediaCache.items;
        const media = getAllMedia().slice();
        const byOriginalOrder = (a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
        const knownNumber = value => value != null && Number.isFinite(Number(value)) ? Number(value) : null;
        const compareKnown = (aValue, bValue, direction = "desc") => {
            const left = knownNumber(aValue);
            const right = knownNumber(bValue);

            if (left === null && right === null) {
                return 0;
            }

            if (left === null) {
                return 1;
            }

            if (right === null) {
                return -1;
            }

            return direction === "asc" ? left - right : right - left;
        };

        if (order === "page") {
            media.sort((a, b) => (Number(a.pageNumber) || 0) - (Number(b.pageNumber) || 0) || byOriginalOrder(a, b));
        } else if (order === "type") {
            media.sort((a, b) => String(a.type || "").localeCompare(String(b.type || "")) || byOriginalOrder(a, b));
        } else if (order === "likes-desc") {
            media.sort((a, b) => compareKnown(a.likeCount, b.likeCount, "desc") || byOriginalOrder(a, b));
        } else if (order === "likes-asc") {
            media.sort((a, b) => compareKnown(a.likeCount, b.likeCount, "asc") || byOriginalOrder(a, b));
        } else if (order === "duration-desc") {
            media.sort((a, b) => Number(a.type !== "video") - Number(b.type !== "video") || compareKnown(a.durationSeconds, b.durationSeconds, "desc") || byOriginalOrder(a, b));
        } else if (order === "duration-asc") {
            media.sort((a, b) => Number(a.type !== "video") - Number(b.type !== "video") || compareKnown(a.durationSeconds, b.durationSeconds, "asc") || byOriginalOrder(a, b));
        } else if (order === "selected") {
            media.sort((a, b) => Number(state.selectedMediaIds.has(b.id)) - Number(state.selectedMediaIds.has(a.id)) || byOriginalOrder(a, b));
        }

        state.sortedMediaCache = { key, items: media };
        return media;
    }

    function getFilteredMedia() {
        const query = String(state.gallerySearch || "").trim().toLowerCase();
        const sort = getValidGallerySort(state.gallerySort);
        const cacheKey = JSON.stringify([
            state.mediaRevision, state.filter, state.pageFilter, state.selectedOnly,
            (state.selectedOnly || sort === "selected") ? state.selectionRevision : 0,
            mobileUX.favoritesOnly, mobileUX.recentOnly, state.groupByPage, query, sort,
        ]);
        if (state.filteredMediaCache?.key === cacheKey) return state.filteredMediaCache.items;
        const media = getSortedMedia(sort).filter(item => {
            if (state.filter !== "all" && item.type !== state.filter) return false;
            if (state.pageFilter !== "all" && Number(item.pageNumber) !== Number(state.pageFilter)) return false;
            if (state.selectedOnly && !state.selectedMediaIds.has(item.id)) return false;
            if (mobileUX.favoritesOnly && !mobileUX.favorites.has(item.id)) return false;
            if (mobileUX.recentOnly && !mobileUX.recent.has(item.id)) return false;
            if (!query) return true;
            if (!item.searchText) item.searchText = buildMediaSearchText(item);
            return item.searchText.includes(query);
        });
        state.filteredMediaCache = { key: cacheKey, items: media };
        return media;
    }

    function reorderForColumns(items, numCols) {
        const result = [];

        for (let col = 0; col < numCols; col += 1) {
            for (let index = col; index < items.length; index += numCols) {
                result.push(items[index]);
            }
        }

        return result;
    }

    function getValidGalleryCardSize(value) {
        return config.galleryCardSizes[value] ? value : config.defaultGalleryCardSize;
    }

    function isMobileLayout() {
        return refreshDeviceProfile();
    }

    function getGalleryCardWidth() {
        const key = getValidGalleryCardSize(state.galleryCardSize);
        const size = config.galleryCardSizes[key];

        return isMobileLayout() ? size.mobileWidth : size.desktopWidth;
    }

    function applyGalleryGridSize() {
        const root = document.documentElement;
        const width = getGalleryCardWidth();
        const gap = isMobileLayout() ? 10 : config.galleryGridGap;

        root.style.setProperty("--pg-card-min-width", `${width}px`);
        root.style.setProperty("--pg-mf-card-width", `${width}px`);
        root.style.setProperty("--pg-grid-gap", `${gap}px`);

        document.querySelectorAll("#pg-card-size, #pg-more-card-size").forEach(selector => {
            selector.value = getValidGalleryCardSize(state.galleryCardSize);
        });
    }

    function setGalleryCardSize(value) {
        state.galleryCardSize = getValidGalleryCardSize(value);
        preferences.setItem("pg_gallery_card_size", state.galleryCardSize);
        applyGalleryGridSize();
        renderGrid();
        showToast("grid-size", `Grid size: ${config.galleryCardSizes[state.galleryCardSize].label}`, { level: "info", timeout: 1800 });
    }

    function getColumnCount() {
        const scroll = document.querySelector(".pg-gallery-scroll");
        const width = scroll?.clientWidth || window.innerWidth || 1;
        const cardWidth = getGalleryCardWidth();
        const gap = isMobileLayout() ? 10 : config.galleryGridGap;

        return Math.max(1, Math.floor((width + gap) / (cardWidth + gap)));
    }

    function scheduleRenderGrid() {
        if (!state.container) {
            return;
        }

        if (state.renderDebounceTimer || state.renderRafId) {
            return;
        }

        state.renderDebounceTimer = setTimeout(() => {
            state.renderDebounceTimer = null;
            state.renderRafId = requestAnimationFrame(() => {
                state.renderRafId = 0;
                renderGrid();
            });
        }, config.renderDebounceMs);
    }

    function cancelPendingRender() {
        if (state.renderDebounceTimer) {
            clearTimeout(state.renderDebounceTimer);
            state.renderDebounceTimer = null;
        }

        if (state.renderRafId) {
            cancelAnimationFrame(state.renderRafId);
            state.renderRafId = 0;
        }

        state.renderToken += 1;
    }

    function scheduleLazyObserver() {
        if (state.lazyObserverTimer) {
            clearTimeout(state.lazyObserverTimer);
        }

        state.lazyObserverTimer = setTimeout(() => {
            state.lazyObserverTimer = null;
            initLazyObserver();
        }, config.lazyObserverDebounceMs);
    }

    function createMediaCard(item, index) {
        const card = document.createElement("div");

        card.className = state.selectedMediaIds.has(item.id) ? "pg-item pg-selected" : "pg-item";
        card.tabIndex = 0;
        card.dataset.mediaId = item.id;
        card.dataset.index = String(index);
        card.dataset.type = item.type || "";
        card.title = `${item.type === "video" ? "Video" : "Image"} · Page ${item.pageNumber || "?"} · Enter opens lightbox`;

        const mobilePreview = isMobileLayout();
        let badge = "";
        let content = "";
        let imageNode = null;

        if (item.type === "video") {
            const poster = getDisplayVideoPoster(item);
            badge = `<span class="pg-badge video">VIDEO</span>`;
            content = poster
                ? `<img class="pg-video-poster" ${mobilePreview ? 'data-pg-mobile-thumb="1"' : `src="${escapeHtml(poster)}"`} data-src="${escapeHtml(poster)}" data-retries="0" loading="lazy" decoding="async" alt="">`
                : `<div class="pg-no-thumbnail" style="height:150px; display:flex; align-items:center; justify-content:center; background:#222; color:#555;">No Thumb</div>`;
        } else {
            imageNode = document.createElement("img");
            imageNode.className = "pg-lazy-img";
            imageNode.dataset.src = item.thumb || item.src;
            imageNode.dataset.fullSrc = item.src;
            imageNode.dataset.retries = "0";
            imageNode.decoding = "async";
            if (mobilePreview) {
                imageNode.dataset.pgMobileThumb = "1";
                if (!item.thumb || item.thumb === item.src) imageNode.dataset.pgOriginalPreview = "1";
            }

            const safeWidth = Number(item.width) > 0 ? Number(item.width) : 4;
            const safeHeight = Number(item.height) > 0 ? Number(item.height) : 3;
            imageNode.style.setProperty("--pg-media-aspect", `${safeWidth} / ${safeHeight}`);

            imageNode.onload = function () {
                if (this.naturalWidth > 0 && this.naturalHeight > 0) {
                    this.style.setProperty("--pg-media-aspect", `${this.naturalWidth} / ${this.naturalHeight}`);
                }
                this.classList.remove("pg-broken");
                this.classList.add("pg-loaded");
                setStatusOverlay(card, "clear");
            };

            imageNode.onerror = function () {
                if (mobilePreview) {
                    showMobileThumbnailPlaceholder(this, "Thumbnail unavailable");
                    return;
                }
                const fullSrc = this.dataset.fullSrc;
                let retries = parseInt(this.dataset.retries || "0", 10);

                if (retries < config.maxRetries) {
                    retries += 1;
                    this.dataset.retries = String(retries);
                    setStatusOverlay(card, "retry", `Retrying (${retries}/${config.maxRetries})`);
                    queueRetry(this, fullSrc, retries);
                } else {
                    setStatusOverlay(card, "broken", "Thumbnail unavailable");
                    this.classList.add("pg-loaded", "pg-broken");
                }
            };

            badge = item.subType === "gif"
                ? `<span class="pg-badge">GIF</span>`
                : `<span class="pg-badge">IMG</span>`;
        }

        const likesMeta = item.likeCount != null && Number.isFinite(Number(item.likeCount))
            ? `<span class="pg-meta-chip" title="Post reactions / likes">♥ ${escapeHtml(formatLikes(item.likeCount))}${item.likeCountReliable ? "" : "?"}</span>`
            : `<span class="pg-meta-chip pg-meta-muted" title="No visible like/reaction count found">♥ —</span>`;
        const durationMeta = item.type === "video"
            ? `<span class="pg-meta-chip" title="Video duration">⏱ ${escapeHtml(formatDuration(item.durationSeconds))}</span>`
            : "";
        const postLink = item.postUrl
            ? `<a class="pg-meta-chip pg-meta-link" href="${escapeHtml(item.postUrl)}" target="_blank" rel="noopener noreferrer">Post</a>`
            : "";
        let sourceHost = "";
        try { sourceHost = new URL(item.src || item.thumb || "", sourceLocation.href).hostname; } catch {}
        const sourceMeta = sourceHost ? `<span class="pg-meta-chip pg-meta-muted" title="Media source host">${escapeHtml(sourceHost)}</span>` : "";
        const postIdMeta = item.postId ? `<span class="pg-meta-chip pg-meta-muted" title="XenForo post ID">#${escapeHtml(item.postId)}</span>` : "";

        const checked = state.selectedMediaIds.has(item.id) ? "checked" : "";
        const selectorHtml = `<label class="pg-select-wrap" title="Include in ZIP"><input type="checkbox" ${checked} aria-label="Include this media in ZIP"></label>`;

        const quickActionsHtml = `
            <div class="pg-card-quick-actions" aria-label="Quick actions">
                <button type="button" data-pg-action="preview">Preview</button>
                <a href="${escapeHtml(item.src)}" target="_blank" rel="noopener noreferrer">Open</a>
                <a href="${escapeHtml(item.src)}" download="${escapeHtml(buildFileName(item, index))}">Save</a>
                ${item.postUrl ? `<a href="${escapeHtml(item.postUrl)}" target="_blank" rel="noopener noreferrer">Post</a>` : ""}
            </div>`;

        card.innerHTML = `${selectorHtml}${badge}${content}${quickActionsHtml}<div class="pg-meta"><span class="pg-meta-chip">Page ${item.pageNumber || "?"}</span>${likesMeta}${durationMeta}${sourceMeta}${postIdMeta}${postLink}</div>`;

        if (imageNode) {
            card.insertBefore(imageNode, card.querySelector(".pg-meta"));
            if (!mobilePreview) observeLazyImage(imageNode, index < config.eagerImageCount);
        }

        const videoPoster = card.querySelector(".pg-video-poster");
        if (videoPoster) {
            videoPoster.onload = function () {
                this.classList.remove("pg-broken");
                this.classList.add("pg-loaded");
                setStatusOverlay(card, "clear");
            };
            videoPoster.onerror = function () {
                this.classList.add("pg-loaded", "pg-broken");
                setStatusOverlay(card, "broken", "Video thumbnail unavailable");
            };
            if (videoPoster.complete && videoPoster.naturalWidth > 0) videoPoster.onload();
        }

        globalThis.LPSG_A11Y?.card(card);
        if (globalThis.LPSG_A11Y) card.querySelector(".pg-select-wrap").inert = isMobileLayout() && !state.selectionMode;
        return card;
    }

    function getCardFromEvent(event) {
        return event.target instanceof Element ? event.target.closest(".pg-item[data-media-id]") : null;
    }

    function getMediaFromCard(card) {
        return card?.dataset?.mediaId ? state.mediaById.get(card.dataset.mediaId) : null;
    }

    function getFilteredIndexFromCard(card) {
        const index = Number(card?.dataset?.index);
        return Number.isFinite(index) ? index : -1;
    }

    function stopActivePreviewVideo() {
        if (state.hoverPreviewTimer) {
            clearTimeout(state.hoverPreviewTimer);
            state.hoverPreviewTimer = null;
        }

        if (state.activePreviewVideo) {
            state.activePreviewVideo.pause?.();
            state.activePreviewVideo.removeAttribute("src");
            state.activePreviewVideo.load?.();
            state.activePreviewVideo.remove();
            state.activePreviewVideo = null;
        }
    }

    function startPreviewVideoForCard(card) {
        if (isMobileLayout() || document.hidden || mobileStorageRead("pg_mf_data_saver", false)) return;
        if (!card || card.dataset.type !== "video" || isIOS || window.matchMedia("(pointer: coarse)").matches) {
            return;
        }

        const item = getMediaFromCard(card);
        if (!item?.src || card.querySelector(".pg-preview-video")) {
            return;
        }

        stopActivePreviewVideo();
        state.hoverPreviewTimer = setTimeout(() => {
            if (!document.body.contains(card) || document.hidden || isMobileLayout() || state.lightbox?.classList.contains("active") || mobileStorageRead("pg_mf_data_saver", false)) {
                return;
            }

            const previewVideo = document.createElement("video");
            previewVideo.className = "pg-preview-video";
            previewVideo.src = item.src;
            previewVideo.muted = true;
            previewVideo.loop = true;
            previewVideo.playsInline = true;
            previewVideo.preload = "metadata";
            state.activePreviewVideo = previewVideo;
            card.appendChild(previewVideo);
            previewVideo.play().catch(() => {});
        }, config.hoverPreviewDelayMs);
    }

    function attachGalleryGridHandlers(grid) {
        if (!grid || grid.dataset.pgDelegatedHandlers === "1") {
            return;
        }

        grid.dataset.pgDelegatedHandlers = "1";

        grid.addEventListener("click", event => {
            const card = getCardFromEvent(event);
            if (!card) {
                return;
            }

            const retryThumbnailButton = event.target.closest?.("[data-pg-action='retry-thumbnail']");
            if (retryThumbnailButton) {
                event.preventDefault();
                event.stopPropagation();
                const img = card.querySelector(".pg-lazy-img, .pg-video-poster");
                if (img) {
                    if (img.dataset.pgMobileThumb) {
                        setStatusOverlay(card, "retry", "Loading preview");
                        requestMobileThumbnail(img);
                        return;
                    }
                    img.dataset.retries = "0";
                    delete img.dataset.loadStarted;
                    img.classList.remove("pg-loaded", "pg-broken");
                    setStatusOverlay(card, "retry", "Retrying thumbnail");
                    const src = img.dataset.src || img.dataset.fullSrc;
                    if (src) {
                        const separator = src.includes("?") ? "&" : "?";
                        img.dataset.loadStarted = "1";
                        img.src = `${src}${separator}retry=${Date.now()}`;
                    }
                }
                return;
            }

            const previewButton = event.target.closest?.("[data-pg-action='preview']");
            if (previewButton) {
                event.preventDefault();
                event.stopPropagation();
                openLightbox(getFilteredIndexFromCard(card));
                return;
            }

            if (event.target.closest?.("a, input, label, button")) {
                return;
            }

            if (state.cardLongPressTriggered && state.cardLongPressMediaId === card.dataset.mediaId) {
                event.preventDefault();
                event.stopPropagation();
                state.cardLongPressTriggered = false;
                return;
            }

            const item = getMediaFromCard(card);
            const checkbox = card.querySelector(".pg-select-wrap input");

            if (!item || !checkbox) {
                return;
            }

            if (isMobileLayout() && state.selectionMode) {
                const selected = !state.selectedMediaIds.has(item.id);
                checkbox.checked = selected;
                card.classList.toggle("pg-selected", selected);
                toggleMediaSelected(item, selected);
                globalThis.LPSG_A11Y?.card(card);
                return;
            }

            openLightbox(getFilteredIndexFromCard(card));
        });

        grid.addEventListener("change", event => {
            const checkbox = event.target instanceof HTMLInputElement && event.target.matches(".pg-select-wrap input") ? event.target : null;
            if (!checkbox) {
                return;
            }

            const card = checkbox.closest(".pg-item[data-media-id]");
            const item = getMediaFromCard(card);
            if (!item) {
                return;
            }

            toggleMediaSelected(item, checkbox.checked);
            card.classList.toggle("pg-selected", checkbox.checked);
            globalThis.LPSG_A11Y?.card(card);
        });

        grid.addEventListener("keydown", event => {
            const v = mobileVirtualGallery;
            const focusedCard = event.target.closest?.(".pg-item");
            if (v && focusedCard === event.target && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
                const index = getFilteredIndexFromCard(focusedCard);
                const next = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - v.layout.columns,
                    ArrowDown: index + v.layout.columns, Home: 0, End: v.items.length - 1 }[event.key];
                event.preventDefault(); mobileVirtualReveal(Math.max(0, Math.min(v.items.length - 1, next)), true); return;
            }
            if (event.key !== "Enter" && event.key !== " ") {
                return;
            }

            if (isEditableTarget(event.target)) {
                return;
            }

            const card = getCardFromEvent(event);
            if (!card || event.target !== card) return;
            event.preventDefault();
            if (isMobileLayout() && state.selectionMode) card.click();
            else openLightbox(getFilteredIndexFromCard(card));
        });

        grid.addEventListener("pointerdown", event => {
            const card = getCardFromEvent(event);
            if (!card || !isMobileLayout() || event.target.closest?.("a, input, label, button")) {
                return;
            }

            if (state.cardLongPressTimer) {
                clearTimeout(state.cardLongPressTimer);
            }

            state.cardLongPressTriggered = false;
            state.cardLongPressMediaId = card.dataset.mediaId || "";
            state.cardLongPressTimer = setTimeout(() => {
                const item = getMediaFromCard(card);
                const checkbox = card.querySelector(".pg-select-wrap input");

                if (!item || !checkbox || !document.body.contains(card)) {
                    return;
                }

                state.cardLongPressTriggered = true;
                setSelectionMode(true);
                checkbox.checked = true;
                toggleMediaSelected(item, true);
                card.classList.add("pg-selected");
                globalThis.LPSG_A11Y?.card(card);
                showToast("selection", "Selection mode enabled. Tap cards to select or clear.", {
                    level: "info",
                    timeout: 1800,
                });
            }, 430);
        }, { passive: true });

        ["pointerup", "pointercancel", "pointerout"].forEach(type => {
            grid.addEventListener(type, event => {
                if (type === "pointerout") {
                    const card = getCardFromEvent(event);
                    if (card && event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) {
                        return;
                    }
                }

                if (state.cardLongPressTimer) {
                    clearTimeout(state.cardLongPressTimer);
                    state.cardLongPressTimer = null;
                }
            }, { passive: true });
        });

        grid.addEventListener("pointerover", event => {
            const card = getCardFromEvent(event);
            if (!card || (event.relatedTarget instanceof Node && card.contains(event.relatedTarget))) {
                return;
            }

            startPreviewVideoForCard(card);
        }, { passive: true });

        grid.addEventListener("pointerout", event => {
            const card = getCardFromEvent(event);
            if (!card || (event.relatedTarget instanceof Node && card.contains(event.relatedTarget))) {
                return;
            }

            stopActivePreviewVideo();
        }, { passive: true });
    }

    // M03: deterministic mobile row geometry and a bounded, recyclable DOM window.
    let mobileVirtualGallery = null;

    function buildMobileVirtualRows(items, width, minimum, grouped) {
        const gap = 10;
        const columns = Math.max(1, Math.min(12, Math.floor((width + gap) / (minimum + gap))));
        const cardWidth = Math.max(1, (width - gap * (columns - 1)) / columns);
        const mediaHeight = Math.max(96, Math.round(cardWidth * 0.75));
        const cardHeight = mediaHeight + 76;
        const rows = [], indexRows = [];
        let top = 0, lastPage, row = null;
        const add = (heading, height) => {
            const entry = { top, height, heading, indices: [] };
            rows.push(entry); top += height + gap; return entry;
        };
        for (let i = 0; i < items.length; i++) {
            const page = items[i].pageNumber || "?";
            if (grouped && (i === 0 || page !== lastPage)) {
                add(`Page ${page}`, 38); row = null; lastPage = page;
            }
            if (!row || row.indices.length === columns) row = add(null, cardHeight);
            row.indices.push(i); indexRows[i] = rows.length - 1;
        }
        return { rows, indexRows, columns, cardHeight, mediaHeight, gap, height: Math.max(0, top - gap) };
    }

    function mobileVirtualRowAt(rows, offset) {
        let lo = 0, hi = rows.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (rows[mid].top + rows[mid].height <= offset) lo = mid + 1;
            else hi = mid;
        }
        return Math.max(0, Math.min(rows.length - 1, lo));
    }

    function mobileVirtualWindow(layout, offset, viewportHeight, lowMemory) {
        const { rows, columns } = layout;
        if (!rows.length) return [0, 0];
        const first = mobileVirtualRowAt(rows, Math.max(0, offset));
        const last = mobileVirtualRowAt(rows, Math.max(0, offset + viewportHeight));
        // Always cover the visible viewport; overscan is bounded even on low RAM devices.
        const overscan = lowMemory ? 2 : 4;
        const maxRows = Math.floor((lowMemory ? 120 : 240) / columns);
        const start = Math.max(0, first - overscan);
        return [start, Math.min(rows.length, Math.max(last + 1, Math.min(last + 1 + overscan, start + maxRows)))];
    }

    function releaseGalleryCards(root) {
        if (state.activePreviewVideo && root.contains(state.activePreviewVideo)) stopActivePreviewVideo();
        for (const img of root.querySelectorAll(".pg-lazy-img, .pg-video-poster")) {
            lazyImageObserver?.unobserve(img);
            cancelGalleryImageRetry(img);
            cancelMobileThumbnail(img);
            img.onload = null; img.onerror = null;
            img.removeAttribute("src");
        }
        const pressed = state.cardLongPressMediaId;
        if (pressed && [...root.querySelectorAll(".pg-item")].some(card => card.dataset.mediaId === pressed)) {
            clearTimeout(state.cardLongPressTimer); state.cardLongPressTimer = null;
        }
    }

    function disposeMobileVirtualGallery() {
        const v = mobileVirtualGallery;
        if (!v) return;
        mobileVirtualGallery = null;
        v.scroll.removeEventListener("scroll", v.schedule);
        window.removeEventListener("resize", v.schedule);
        v.viewport?.removeEventListener("resize", v.schedule);
        v.observer?.disconnect();
        if (v.raf) cancelAnimationFrame(v.raf);
        for (const row of v.mounted.values()) releaseGalleryCards(row);
        v.mounted.clear();
        v.grid.replaceChildren();
        v.grid.classList.remove("pg-virtual-grid");
        v.grid.style.removeProperty("height");
        v.grid.style.removeProperty("--pg-virtual-media-height");
        for (const [name, value] of v.scrollAttributes) {
            if (value === null) v.scroll.removeAttribute(name);
            else v.scroll.setAttribute(name, value);
        }
    }

    function mobileVirtualOffset(v) {
        return v.scroll.getBoundingClientRect().top + v.scroll.clientTop - v.grid.getBoundingClientRect().top;
    }

    function mobileVirtualAnchor(v) {
        if (!v.layout?.rows.length) return null;
        const offset = mobileVirtualOffset(v);
        const rowIndex = mobileVirtualRowAt(v.layout.rows, Math.max(0, offset));
        let row = v.layout.rows[rowIndex];
        if (!row.indices.length) row = v.layout.rows[rowIndex + 1] || row;
        const item = v.items[row.indices[0]];
        return item ? { id: item.id, delta: offset - row.top } : null;
    }

    function mobileVirtualSetOffset(v, offset) {
        v.scroll.scrollTop += offset - mobileVirtualOffset(v);
    }

    function mobileVirtualPaint(v) {
        if (mobileVirtualGallery !== v || !v.grid.isConnected) return;
        const [start, end] = mobileVirtualWindow(v.layout, mobileVirtualOffset(v), v.scroll.clientHeight, v.lowMemory);
        for (const [index, node] of v.mounted) {
            if (index >= start && index < end) continue;
            // Never hold an offscreen row solely for focus: transfer focus to the scroll region.
            if (node.contains(document.activeElement)) v.scroll.focus({ preventScroll: true });
            releaseGalleryCards(node); node.remove(); v.mounted.delete(index);
        }
        let next = null;
        for (let index = end - 1; index >= start; index--) {
            let node = v.mounted.get(index);
            if (!node) {
                const row = v.layout.rows[index];
                node = document.createElement("div");
                node.className = "pg-virtual-row";
                node.style.top = `${row.top}px`;
                node.style.height = `${row.height}px`;
                if (row.heading !== null) {
                    const heading = document.createElement("div");
                    heading.className = "pg-page-group-heading";
                    heading.textContent = row.heading;
                    node.appendChild(heading);
                } else {
                    node.style.gridTemplateColumns = `repeat(${v.layout.columns}, minmax(0, 1fr))`;
                    for (const itemIndex of row.indices) node.appendChild(createMediaCard(v.items[itemIndex], itemIndex));
                }
                v.mounted.set(index, node);
                v.grid.insertBefore(node, next);
            }
            next = node;
        }
        scheduleMobileThumbnails();
    }

    function updateMobileVirtualGallery(v, items, viewKey, grouped, minimum) {
        const width = Math.max(1, v.grid.clientWidth);
        if (v.items === items && v.viewKey === viewKey && v.width === width && v.minimum === minimum) {
            mobileVirtualPaint(v); return;
        }
        const anchor = v.viewKey === viewKey ? mobileVirtualAnchor(v) : null;
        const active = document.activeElement;
        const focusedId = v.grid.contains(active) ? active.closest(".pg-item")?.dataset.mediaId : null;
        for (const node of v.mounted.values()) { releaseGalleryCards(node); node.remove(); }
        v.mounted.clear();
        v.items = items; v.viewKey = viewKey; v.width = width; v.minimum = minimum; v.grouped = grouped;
        v.layout = buildMobileVirtualRows(items, width, minimum, grouped);
        v.grid.style.height = `${v.layout.height}px`;
        v.grid.style.setProperty("--pg-virtual-media-height", `${v.layout.mediaHeight}px`);
        if (anchor) {
            const index = items.findIndex(item => item.id === anchor.id);
            if (index >= 0) mobileVirtualSetOffset(v, v.layout.rows[v.layout.indexRows[index]].top + anchor.delta);
        } else if (v.initialized) mobileVirtualSetOffset(v, 0);
        v.initialized = true;
        mobileVirtualPaint(v);
        if (focusedId) {
            const focused = [...v.grid.querySelectorAll(".pg-item")].find(card => card.dataset.mediaId === focusedId);
            (focused || v.scroll).focus({ preventScroll: true });
        }
    }

    function renderMobileVirtualGallery(grid, items) {
        const scroll = grid.closest(".pg-gallery-scroll");
        if (!scroll) return;
        let v = mobileVirtualGallery;
        if (!v || v.grid !== grid) {
            disposeMobileVirtualGallery();
            releaseGalleryCards(grid); grid.replaceChildren(); grid.classList.add("pg-virtual-grid");
            const scrollAttributes = ["tabindex", "aria-label"].map(name => [name, scroll.getAttribute(name)]);
            scroll.tabIndex = 0;
            scroll.setAttribute("aria-label", "Media gallery, scroll to browse all results");
            v = { grid, scroll, scrollAttributes, viewport: window.visualViewport, mounted: new Map(), items: [], raf: 0,
                lowMemory: Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 2 };
            v.schedule = () => {
                if (v.raf || mobileVirtualGallery !== v) return;
                v.raf = requestAnimationFrame(() => {
                    v.raf = 0;
                    if (mobileVirtualGallery !== v || !v.grid.isConnected) return;
                    if (!isMobileLayout()) { renderGrid(); return; }
                    updateMobileVirtualGallery(v, v.items, v.viewKey, v.grouped, getGalleryCardWidth());
                });
            };
            mobileVirtualGallery = v;
            scroll.addEventListener("scroll", v.schedule, { passive: true });
            window.addEventListener("resize", v.schedule, { passive: true });
            v.viewport?.addEventListener("resize", v.schedule, { passive: true });
            if (typeof ResizeObserver === "function") {
                v.observer = new ResizeObserver(v.schedule); v.observer.observe(scroll);
            }
        }
        const key = JSON.stringify([state.filter, state.pageFilter, state.gallerySearch, state.gallerySort,
            state.groupByPage, state.selectedOnly, mobileUX.favoritesOnly, mobileUX.recentOnly]);
        updateMobileVirtualGallery(v, items, key, state.groupByPage, getGalleryCardWidth());
    }

    function mobileVirtualReveal(index, focus = false) {
        const v = mobileVirtualGallery;
        const row = v?.layout?.rows[v.layout.indexRows[index]];
        if (!row) return false;
        const offset = mobileVirtualOffset(v);
        if (row.top < offset || row.top + row.height > offset + v.scroll.clientHeight) mobileVirtualSetOffset(v, row.top);
        mobileVirtualPaint(v);
        if (focus) v.grid.querySelector(`.pg-item[data-index="${index}"]`)?.focus({ preventScroll: true });
        return true;
    }

    function renderGrid() {
        const grid = document.getElementById("pg-grid");
        const countAll = document.getElementById("pg-count-all");
        const countImage = document.getElementById("pg-count-image");
        const countVideo = document.getElementById("pg-count-video");

        if (!grid || !countAll || !state.container?.contains(grid)) {
            return;
        }

        cancelPendingRender();
        cancelGallerySearchTimer();
        stopActivePreviewVideo();
        attachGalleryGridHandlers(grid);
        applyGalleryGridSize();
        updateMobileUiState();

        const allMedia = getAllMedia();
        refreshPageNavigationControls();
        let imageCount = 0;
        let videoCount = 0;

        allMedia.forEach(item => {
            if (item.type === "image") {
                imageCount += 1;
            } else if (item.type === "video") {
                videoCount += 1;
            }
        });

        const activeMedia = state.lightbox?.classList.contains("active") ? state.filteredMedia[state.currentIndex] : null;
        state.filteredMedia = getFilteredMedia();
        mobileRefreshSearch();
        if (activeMedia) {
            const nextIndex = state.filteredMedia.findIndex(item => item.id === activeMedia.id);
            if (nextIndex < 0) closeLightbox(false);
            else {
                state.currentIndex = nextIndex;
                const item = state.filteredMedia[nextIndex];
                updateLightboxNavigation(item);
                const download = document.getElementById("pg-download-current");
                if (download) download.download = buildFileName(item, nextIndex);
            }
        }
        countAll.innerText = String(allMedia.length);

        if (countImage) {
            countImage.innerText = String(imageCount);
        }

        if (countVideo) {
            countVideo.innerText = String(videoCount);
        }

        if (state.filteredMedia.length === 0) {
            disposeMobileVirtualGallery();
            releaseGalleryCards(grid);
            const hasMedia = allMedia.length > 0;
            grid.innerHTML = `
                <div class="pg-empty-state">
                    <div class="pg-empty-state-title">${hasMedia ? "No media matches this view" : "No media found yet"}</div>
                    <div class="pg-empty-state-body">
                        ${hasMedia ? "Clear the search, switch filters, or scan again." : "Open a thread page and scan, or wait for the automatic thread scan to finish."}
                    </div>
                </div>`;
            updateSelectionSummary();
            updateDesktopOverview();
            return;
        }

        if (isMobileLayout()) {
            renderMobileVirtualGallery(grid, state.filteredMedia);
            syncRenderedSelectionState();
        } else {
            disposeMobileVirtualGallery();
            releaseGalleryCards(grid);
            grid.replaceChildren();
            const displayOrder = state.groupByPage ? state.filteredMedia.slice() : reorderForColumns(state.filteredMedia, getColumnCount());
            const filteredIndexById = new Map(state.filteredMedia.map((item, index) => [item.id, index]));
            const token = ++state.renderToken;
            let cursor = 0;
            const appendChunk = () => {
                if (token !== state.renderToken || !grid.isConnected) return;
                const fragment = document.createDocumentFragment();
                const end = Math.min(displayOrder.length, cursor + config.renderChunkSize);
                while (cursor < end) {
                    const item = displayOrder[cursor];
                    if (state.groupByPage) {
                        const previous = cursor > 0 ? displayOrder[cursor - 1] : null;
                        if (!previous || Number(previous.pageNumber) !== Number(item.pageNumber)) {
                            const heading = document.createElement("div");
                            heading.className = "pg-page-group-heading";
                            heading.textContent = `Page ${item.pageNumber || "?"}`;
                            fragment.appendChild(heading);
                        }
                    }
                    fragment.appendChild(createMediaCard(item, filteredIndexById.get(item.id) ?? cursor));
                    cursor += 1;
                }
                grid.appendChild(fragment);
                if (cursor < displayOrder.length) requestAnimationFrame(appendChunk);
            };
            appendChunk();
        }
        updateSelectionSummary();
        updateDesktopOverview();
    }

    async function openGallery() {
        buildGalleryUI();

        state.container = document.getElementById("pg-container");
        state.lightbox = document.getElementById("pg-lightbox");
        state.container?.classList.remove("pg-debug-only");

        lockBodyScroll();

        requestAnimationFrame(() => {
            document.getElementById("pg-container")?.classList.add("pg-visible");
            scheduleMobileThumbnails();
        });

        if (galleryContext) {
            // X02 uses the live source document as authority; do not restore stale media from another document.
            await galleryRefresh();
        } else {
            await loadThreadMetadataCache();
            addMediaItems(scanMedia(document, getThreadInfo()?.currentPage || 1));
        }
        renderGrid();
        void updateCacheStats();

        if (!state.scanStarted && isThreadPage() && (!galleryContext || gallerySourceConnected)) {
            await scanAllThreadPages();
        }
    }

    async function runManualRescan() {
        if (galleryContext) return galleryRequestScan("all");
        state.mediaById.clear();
        state.selectedMediaIds.clear();
        state.autoSelectNewMedia = true;
        state.selectionMode = false;
        invalidateMediaCaches();
        invalidateSelectionCaches();
        renderGrid();
        state.scanStarted = false;
        await scanAllThreadPages();
    }

    function closeGallery() {
        const container = document.getElementById("pg-container");

        if (!container) {
            return;
        }

        cancelScan();
        closeLightbox(false);
        mobileZoom.cancelGesture = null;
        hideShortcutHelp();
        closeGalleryMoreSheet();
        globalThis.LPSG_A11Y?.dispose();
        container.classList.remove("pg-visible", "pg-debug-only");

        setTimeout(() => container.remove(), 300);

        unlockBodyScroll();
        document.removeEventListener("keydown", handleKeyInput);

        if (state.lazyObserverTimer) {
            clearTimeout(state.lazyObserverTimer);
            state.lazyObserverTimer = null;
        }

        if (state.gallerySearchTimer) {
            clearTimeout(state.gallerySearchTimer);
            state.gallerySearchTimer = null;
        }

        cancelPendingRender();
        disposeMobileVirtualGallery();
        const grid = container.querySelector("#pg-grid");
        if (grid) releaseGalleryCards(grid);
        stopActivePreviewVideo();
        void flushThreadMetadataCacheSave();

        if (lazyImageObserver) {
            lazyImageObserver.disconnect();
        }

        clearGalleryImageRetries();
        clearMobileThumbnails();
        state.container = null;
        state.lightbox = null;
        state.selectionMode = false;
        state.galleryMoreOpen = false;
    }

    function openLightbox(index) {
        state.currentIndex = index;

        const lightbox = document.getElementById("pg-lightbox");

        if (!lightbox) {
            return;
        }

        state.lightboxControlsHidden = false;
        lightbox.classList.remove("pg-controls-hidden");
        lightbox.classList.add("active");
        globalThis.LPSG_A11Y?.sync();
        stopActivePreviewVideo();
        resetLightboxZoom();
        updateLightboxContent();
    }

    function releaseLightboxMedia(stage) {
        if (!stage) return;
        stage.querySelectorAll("video").forEach(video => {
            video.oncanplay = video.onloadedmetadata = video.onerror = null;
            video.pause(); video.removeAttribute("src"); video.removeAttribute("poster");
            video.querySelectorAll("source").forEach(source => source.removeAttribute("src"));
            video.load();
        });
        stage.querySelectorAll("img").forEach(img => { img.onload = img.onerror = null; img.removeAttribute("src"); });
        stage.replaceChildren();
    }

    function closeLightbox(restorePosition = true) {
        const wasOpen = state.lightbox?.classList.contains("active");
        mobileResetZoom();
        const lightbox = document.getElementById("pg-lightbox");
        const stage = document.getElementById("pg-lb-stage");

        releaseLightboxMedia(stage);
        document.getElementById("pg-lb-filmstrip")?.replaceChildren();
        resetLightboxZoom();
        state.lightboxControlsHidden = false;
        lightbox?.classList.remove("active", "pg-controls-hidden", "pg-video-open");
        globalThis.LPSG_A11Y?.sync();
        if (wasOpen && restorePosition !== false && !mobileVirtualReveal(state.currentIndex, true)) document.querySelector(`.pg-item[data-index="${state.currentIndex}"]`)?.focus();
        if (wasOpen) scheduleMobileThumbnails();
    }

    function navLightbox(direction) {
        const newIndex = state.currentIndex + direction;

        if (newIndex >= 0 && newIndex < state.filteredMedia.length) {
            state.currentIndex = newIndex;
            resetLightboxZoom();
            updateLightboxContent();
        }
    }

    function updateLightboxNavigation(item) {
        const counter = document.querySelector(".pg-lb-counter");
        const prev = document.getElementById("pg-prev");
        const next = document.getElementById("pg-next");
        if (prev) prev.disabled = state.currentIndex === 0;
        if (next) next.disabled = state.currentIndex === state.filteredMedia.length - 1;
        if (counter) counter.innerText = `${state.currentIndex + 1} / ${state.filteredMedia.length} · ${item.type === "video" ? `Video · ${formatDuration(item.durationSeconds)}` : "Image"} · Page ${item.pageNumber || "?"}${item.likeCount != null && Number.isFinite(Number(item.likeCount)) ? ` · ♥ ${formatLikes(item.likeCount)}` : ""}`;
    }

    function updateLightboxContent() {
        mobileResetZoom();
        const item = state.filteredMedia[state.currentIndex];
        mobileMarkViewed(item);
        refreshMobileLightboxActions();
        const stage = document.getElementById("pg-lb-stage");
        const lightbox = document.getElementById("pg-lightbox");
        const counter = document.querySelector(".pg-lb-counter");
        const prevButton = document.getElementById("pg-prev");
        const nextButton = document.getElementById("pg-next");
        const postLink = document.getElementById("pg-post-current");
        const openLink = document.getElementById("pg-open-current");
        const downloadLink = document.getElementById("pg-download-current");

        if (!item || !stage || !counter || !prevButton || !nextButton || !openLink || !downloadLink || !postLink) {
            return;
        }

        const fileName = buildFileName(item, state.currentIndex);

        lightbox?.classList.toggle("pg-video-open", item.type === "video");
        if (item.type === "video" && isMobileLayout()) { state.lightboxControlsHidden = false; lightbox?.classList.remove("pg-controls-hidden"); }

        updateLightboxNavigation(item);

        postLink.href = item.postUrl || "#";
        postLink.style.display = item.postUrl ? "" : "none";

        openLink.href = item.src;
        downloadLink.href = item.src;
        downloadLink.download = fileName;
        globalThis.LPSG_A11Y?.sync();

        resetLightboxZoom();
        releaseLightboxMedia(stage);
        stage.innerHTML = `<div class="pg-loader"></div>`;

        if (item.type === "video") {
            if (isIOS) {
                renderIOSVideoLightbox(stage, item);
                return;
            }

            const mediaElement = document.createElement("video");

            mediaElement.className = "pg-lb-media";
            mediaElement.controls = true;
            mediaElement.playsInline = true;
            mediaElement.autoplay = !mobileStorageRead("pg_mf_data_saver", false);
            mediaElement.preload = mobileStorageRead("pg_mf_data_saver", false) ? "metadata" : "auto";
            mediaElement.volume = config.volume;

            const previewPoster = getDisplayVideoPoster(item);
            if (previewPoster) mediaElement.poster = previewPoster;

            const sources = item.sources?.length ? item.sources : [item.src];

            sources.forEach(sourceUrl => {
                const source = document.createElement("source");
                source.src = sourceUrl;
                source.type = getVideoMimeType(getExtension(sourceUrl));
                mediaElement.appendChild(source);
            });

            mediaElement.oncanplay = () => stage.querySelector(".pg-loader")?.remove();
            mediaElement.onloadedmetadata = () => {
                if (Number.isFinite(mediaElement.duration) && mediaElement.duration > 0) {
                    saveCachedVideoDuration(item, mediaElement.duration);
                    counter.innerText = `${state.currentIndex + 1} / ${state.filteredMedia.length} · Video · ${formatDuration(item.durationSeconds)} · Page ${item.pageNumber || "?"}${item.likeCount != null && Number.isFinite(Number(item.likeCount)) ? ` · ♥ ${formatLikes(item.likeCount)}` : ""}`;
                    scheduleThreadMetadataCacheSave();
                    scheduleRenderGrid();
                }
            };
            mediaElement.onerror = () => stage.querySelector(".pg-loader")?.remove();

            stage.appendChild(mediaElement);
            renderLightboxFilmstrip();
            return;
        }

        const mediaElement = document.createElement("img");

        mediaElement.className = "pg-lb-media";
        mediaElement.alt = `Image ${state.currentIndex + 1}`;
        mediaElement.src = item.src;
        mediaElement.onload = () => stage.querySelector(".pg-loader")?.remove();
        mediaElement.onerror = () => {
            stage.querySelector(".pg-loader")?.remove();
            stage.insertAdjacentHTML("beforeend", `<div style="color:#fff; text-align:center;">Failed to load full size image.</div>`);
        };

        stage.appendChild(mediaElement);
        renderLightboxFilmstrip();
    }

    function renderIOSVideoLightbox(stage, item) {
        const wrapper = document.createElement("div");
        wrapper.style.cssText = "position:relative; display:flex; align-items:center; justify-content:center; max-width:100%; max-height:100%; cursor:pointer;";

        const previewPoster = getDisplayVideoPoster(item);
        if (previewPoster) {
            const img = document.createElement("img");
            img.src = previewPoster;
            img.className = "pg-lb-media";
            img.onload = () => stage.querySelector(".pg-loader")?.remove();
            img.onerror = () => stage.querySelector(".pg-loader")?.remove();
            wrapper.appendChild(img);
        } else {
            stage.querySelector(".pg-loader")?.remove();
            wrapper.style.width = "80%";
            wrapper.style.height = "60%";
            wrapper.style.background = "#111";
            wrapper.style.borderRadius = "8px";
        }

        const playButton = document.createElement("div");
        playButton.className = "pg-ios-play-btn";
        playButton.innerHTML = `<svg viewBox="0 0 24 24" width="32" height="32" fill="white"><path d="M8 5v14l11-7z"/></svg>`;

        playButton.addEventListener("click", event => {
            event.stopPropagation();
            window.open(item.src, "_blank");
        });

        wrapper.addEventListener("click", () => {
            window.open(item.src, "_blank");
        });

        wrapper.appendChild(playButton);
        stage.appendChild(wrapper);
        renderLightboxFilmstrip();
    }



    function renderLightboxFilmstrip() {
        const strip = document.getElementById("pg-lb-filmstrip");
        if (!strip) {
            return;
        }

        strip.innerHTML = "";

        if (isMobileLayout() || state.filteredMedia.length <= 1) {
            return;
        }

        const radius = 12;
        const start = Math.max(0, state.currentIndex - radius);
        const end = Math.min(state.filteredMedia.length, state.currentIndex + radius + 1);

        state.filteredMedia.slice(start, end).forEach((item, offset) => {
            const index = start + offset;
            const button = document.createElement("button");
            button.type = "button";
            button.className = index === state.currentIndex ? "pg-lb-thumb active" : "pg-lb-thumb";
            button.setAttribute("aria-label", `Open media ${index + 1}`);

            const thumb = item.thumb || (item.type === "video" ? getDisplayVideoPoster(item) : item.src);
            if (thumb) {
                const img = document.createElement("img");
                img.src = thumb;
                img.loading = "lazy";
                img.alt = "";
                button.appendChild(img);
            } else {
                const fallback = document.createElement("div");
                fallback.className = "pg-lb-thumb-placeholder";
                fallback.textContent = item.type === "video" ? "VID" : "IMG";
                button.appendChild(fallback);
            }

            button.addEventListener("click", event => {
                event.preventDefault();
                state.currentIndex = index;
                updateLightboxContent();
            });

            strip.appendChild(button);

            if (index === state.currentIndex) {
                requestAnimationFrame(() => button.scrollIntoView({ block: "nearest", inline: "center" }));
            }
        });
    }

    function handleKeyInput(event) {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
        const lightbox = document.getElementById("pg-lightbox");
        const isLightboxOpen = lightbox && lightbox.classList.contains("active");
        const shortcutPanel = document.getElementById("pg-shortcut-panel");
        const isShortcutOpen = shortcutPanel && shortcutPanel.classList.contains("visible");
        const key = event.key;
        const lower = key.toLowerCase();

        if (key === "Escape") {
            if (isShortcutOpen) {
                hideShortcutHelp();
            } else if (state.galleryMoreOpen) {
                closeGalleryMoreSheet();
            } else if (state.debugPanelOpen) {
                setDebugPanelVisible(false);
            } else if (isLightboxOpen) {
                closeLightbox();
            } else {
                if (galleryContext) void galleryCloseTab(); else closeGallery();
            }
            return;
        }

        if (isEditableTarget(event.target) || event.target.closest?.("video") || (globalThis.LPSG_A11Y?.modal() && !isLightboxOpen)) return;

        if (isLightboxOpen) {
            if (key === "ArrowLeft") {
                event.preventDefault();
                navLightbox(-1);
            } else if (key === "ArrowRight") {
                event.preventDefault();
                navLightbox(1);
            } else if (key === "Home") {
                event.preventDefault();
                state.currentIndex = 0;
                updateLightboxContent();
            } else if (key === "End") {
                event.preventDefault();
                state.currentIndex = Math.max(0, state.filteredMedia.length - 1);
                updateLightboxContent();
            } else if (lower === "i") {
                event.preventDefault();
                toggleLightboxControls();
            }
            return;
        }

        if (key === "/") {
            event.preventDefault();
            focusGallerySearch();
            return;
        }

        if (lower === "?") {
            event.preventDefault();
            showShortcutHelp();
            return;
        }

        if (lower === "a") {
            event.preventDefault();
            selectAllMedia();
        } else if (lower === "v") {
            event.preventDefault();
            selectVisibleMedia();
        } else if (lower === "n") {
            event.preventDefault();
            deselectAllMedia();
        } else if (lower === "z") {
            event.preventDefault();
            void downloadAllAsZip();
        } else if (lower === "u") {
            event.preventDefault();
            exportUrls();
        } else if (lower === "d") {
            event.preventDefault();
            toggleDebugPanel();
        } else if (lower === "s") {
            event.preventDefault();
            void runManualRescan();
        } else if (lower === "c") {
            event.preventDefault();
            toggleChromeCollapsed();
        } else if (lower === "t") {
            event.preventDefault();
            void hydrateVideoDurations("shortcut");
        } else if (key === "+" || key === "=") {
            event.preventDefault();
            changeGalleryCardSizeStep(1);
        } else if (key === "-" || key === "_") {
            event.preventDefault();
            changeGalleryCardSizeStep(-1);
        }
    }

    function lockBodyScroll() {
        state.savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        document.body.style.position = "fixed";
        document.body.style.top = `-${state.savedScrollY}px`;
        document.body.style.left = "0";
        document.body.style.right = "0";
        document.body.style.width = "100%";
        document.body.style.overflow = "hidden";
    }

    function unlockBodyScroll() {
        document.body.style.position = "";
        document.body.style.top = "";
        document.body.style.left = "";
        document.body.style.right = "";
        document.body.style.width = "";
        document.body.style.overflow = "";
        window.scrollTo(0, state.savedScrollY);
    }

