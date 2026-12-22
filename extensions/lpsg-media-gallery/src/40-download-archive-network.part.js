    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, char => {
            const entities = {
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                "\"": "&quot;",
                "'": "&#039;",
            };

            return entities[char];
        });
    }

    function buildFileName(item, index) {
        const url = new URL(item.src);
        const rawName = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
        const extension = getExtension(item.src) || (item.type === "video" ? "mp4" : "bin");

        const baseName = rawName
            .replace(/\.[a-z0-9]+$/i, "")
            .replace(/[^a-z0-9_-]+/gi, "_")
            .replace(/^_+|_+$/g, "")
            .slice(0, 80);

        return `lpsg_${item.type}_${String(index + 1).padStart(4, "0")}_${baseName || "file"}.${extension}`;
    }

    function getExtensionFromMimeType(mimeType, fallback = "bin") {
        const clean = String(mimeType || "").split(";")[0].trim().toLowerCase();
        const map = {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/gif": "gif",
            "image/webp": "webp",
            "image/avif": "avif",
            "video/mp4": "mp4",
            "video/quicktime": "mov",
            "video/x-m4v": "m4v",
        };

        return map[clean] || fallback;
    }

    function improveFileNameFromBlob(fileName, blob) {
        if (!/\.bin$/i.test(fileName)) {
            return fileName;
        }

        const extension = getExtensionFromMimeType(blob?.type, "bin");

        if (extension === "bin") {
            return fileName;
        }

        return fileName.replace(/\.bin$/i, `.${extension}`);
    }


    function exportFailedUrls() {
        if (state.lastFailedZipEntries.length === 0) {
            showToast("debug", "No failed ZIP URLs to export.", {
                level: "info",
                timeout: 3500,
            });
            return;
        }

        const text = state.lastFailedZipEntries
            .flatMap(entry => [
                `# ${entry.fileName || "failed media"}`,
                `# ${entry.error || "Unknown error"}`,
                ...(entry.sources || []),
                "",
            ])
            .join("\n");

        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = `lpsg_failed_urls_${Date.now()}.txt`;
        link.click();

        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }


    function exportUrls() {
        const selectedItems = getSelectedMedia();
        const items = selectedItems.length > 0 ? selectedItems : getAllMedia();

        if (items.length === 0) {
            alert("No media URLs to export.");
            return;
        }

        const text = items
            .map(item => {
                if (item.type === "video" && item.sources?.length) {
                    return item.sources.join("\n");
                }

                return item.src;
            })
            .join("\n");

        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = "lpsg_gallery_urls.txt";
        link.click();

        URL.revokeObjectURL(url);
    }

    function getDownloadSources(item) {
        const sources = [];
        const cachedWorkingUrl = item.workingUrl || loadCachedWorkingUrl(item);

        if (cachedWorkingUrl) {
            sources.push(cachedWorkingUrl);
        }

        if (item.type === "video") {
            sources.push(...(item.sources || []));
            sources.push(...(item.el instanceof HTMLVideoElement ? getVideoSources(item.el) : []));
            sources.push(...(item.el ? getVideoUrlsNearElement(item.el) : []));
        }

        sources.push(item.src);

        if (item.type === "video") {
            return prioritizeDownloadSources(getUniqueVideoUrls(sources));
        }

        if (isVideoPosterUrl(item.src)) {
            addDebugLog("warn", "ZIP skipped video poster image masquerading as media.", {
                itemId: item.id || null,
                src: item.src,
                pageNumber: item.pageNumber || null,
                postUrl: item.postUrl || null,
            });
            return [];
        }

        return prioritizeDownloadSources(
            sources
                .map(normalizeUrl)
                .filter(Boolean)
                .filter(url => !isVideoPosterUrl(url))
                .filter((url, index, array) => array.indexOf(url) === index)
        );
    }

    // OPFS spooling with browser-managed Blob fallback; no media size cap.
    const zipSpoolNamePattern = /^lpsg-zip-[a-f0-9]{32}\.tmp$/;
    let zipSpoolDirectoryPromise;
    const zipSpoolUnavailable = error => ["SecurityError", "NotAllowedError", "NotSupportedError", "InvalidStateError"].includes(error?.name);
    async function getZipSpoolDirectory() {
        if (privateGallery || galleryContext?.descriptor.private || !navigator.storage?.getDirectory || !navigator.locks?.request) return null;
        if (!zipSpoolDirectoryPromise) zipSpoolDirectoryPromise = (async () => {
            try {
                const root = await navigator.storage.getDirectory();
                const dir = await root.getDirectoryHandle("lpsg-zip-temporary-v1", {create: true});
                // Snapshot names before deletion: a live directory iterator may skip
                // entries when its contents change. Browser-managed writable sidecars
                // are not application spool names and must never be removed here.
                const candidates = [];
                for await (const [name] of dir.entries()) if (zipSpoolNamePattern.test(name)) candidates.push(name);
                // Recheck ownership under the exclusive lease, not during enumeration.
                for (const name of candidates) {
                    await navigator.locks.request(name, {ifAvailable: true}, async lock => {
                        if (!lock) return;
                        try { await dir.removeEntry(name); }
                        catch (error) {
                            if (error?.name !== "NotFoundError") addDebugLog("warn", "ZIP abandoned spool cleanup deferred.", {error: stringifyDebugValue(error)});
                        }
                    });
                }
                return dir;
            } catch (error) {
                if (zipSpoolUnavailable(error)) return null;
                throw error;
            }
        })();
        try {return await zipSpoolDirectoryPromise;} catch (error) {zipSpoolDirectoryPromise = null; throw error;}
    }
    async function createZipSpool(type) {
        const dir = await getZipSpoolDirectory();
        if (dir) {
            const name = "lpsg-zip-" + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,"0")).join("") + ".tmp";
            let unlock, ready, refuse;
            const locked = new Promise((resolve,reject) => {ready=resolve;refuse=reject;});
            const held = new Promise(resolve => {unlock=resolve;});
            const lease = navigator.locks.request(name, async () => {ready(); await held;});
            lease.catch(refuse);
            await locked;
            let writable;
            let released = false;
            const release = async () => {
                if (released) return; released = true;
                try { await dir.removeEntry(name); }
                catch (error) { if (error?.name !== "NotFoundError") addDebugLog("warn", "ZIP temporary file cleanup deferred.", {error: stringifyDebugValue(error)}); }
                finally {unlock(); await lease;}
            };
            try {
                const handle = await dir.getFileHandle(name, {create: true});
                if (typeof handle.createWritable !== "function") {await release(); zipSpoolDirectoryPromise = Promise.resolve(null); return createZipSpool(type);}
                writable = await handle.createWritable();
                return {diskBacked:true, writable,
                    async blob() {return (await handle.getFile()).slice(0, undefined, type);},
                    async discard() {if (!writable.locked) await writable.abort().catch(() => {}); await release();}, release};
            } catch (error) {
                await release();
                if (zipSpoolUnavailable(error)) {zipSpoolDirectoryPromise = Promise.resolve(null); return createZipSpool(type);}
                throw error;
            }
        }
        const stream = new TransformStream();
        const blob = new Response(stream.readable, {headers:{"Content-Type":type}}).blob();
        // Observe rejection immediately even if the writer has not finalized yet.
        blob.catch(() => {});
        return {diskBacked:false, writable:stream.writable, blob:()=>blob,
            async discard() {if (!stream.writable.locked) await stream.writable.abort().catch(() => {});}, async release() {}};
    }
    async function copyZipBody(response, spool, signal, armIdle, disarmIdle) {
        assertNotAborted(signal);
        if (!response.body?.getReader) throw new Error("Streaming response unavailable.");
        const reader = response.body.getReader();
        const writer = spool.writable.getWriter();
        const abort = () => {void reader.cancel().catch(() => {});};
        signal?.addEventListener("abort", abort, {once:true});
        let size = 0;
        try {
            while (true) {
                disarmIdle();
                await waitIfZipPaused();
                assertNotAborted(signal);
                armIdle();
                const {done,value} = await reader.read();
                disarmIdle();
                assertNotAborted(signal);
                if (done) break;
                // Await every write for backpressure; no array of accumulated chunks.
                await writer.write(value);
                size += value.byteLength;
            }
            if (!size) throw new Error("Empty response body.");
            await writer.close();
        } catch (error) {
            await writer.abort(error).catch(() => {});
            throw error;
        } finally {
            disarmIdle();
            signal?.removeEventListener("abort", abort);
            await reader.cancel().catch(() => {});
            reader.releaseLock();
            writer.releaseLock();
        }
    }
    async function fetchWithTimeout(sourceUrl, item, context = {}) {
        const controller = new AbortController();
        let timeoutId, spool;
        const disarmIdle = () => clearTimeout(timeoutId);
        const armIdle = () => {disarmIdle(); timeoutId = setTimeout(() => controller.abort(), config.zipItemTimeoutMs);};
        const signal = state.zipAbortController?.signal;
        const abort = () => controller.abort();
        signal?.addEventListener("abort", abort, {once: true});
        if (signal?.aborted) abort();
        try {
            armIdle();
            const response = await fetch(sourceUrl, {
                credentials: "include", cache: "no-store",
                ...(galleryContext ? { referrerPolicy: "no-referrer" } : { referrer: item.postUrl || sourceLocation.href }),
                signal: controller.signal,
                headers: {Accept: item.type === "video" ? "video/*,*/*;q=0.8" : "image/*,*/*;q=0.8"},
            });
            disarmIdle();
            const responseInfo = {runId:context.runId,index:context.index,url:sourceUrl,status:response.status,statusText:response.statusText,contentType:response.headers.get("content-type"),contentLength:response.headers.get("content-length")};
            if (!response.ok) {await response.body?.cancel().catch(() => {}); throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());}
            try {
                spool = await createZipSpool(responseInfo.contentType || "application/octet-stream");
                await copyZipBody(response, spool, controller.signal, armIdle, disarmIdle);
                return {blob:await spool.blob(), responseInfo, release:spool.release};
            } catch (error) {await response.body?.cancel().catch(() => {}); throw error;}
        } catch (error) {
            await spool?.discard();
            throw error;
        } finally {
            disarmIdle(); signal?.removeEventListener("abort", abort);
        }
    }

    async function waitIfZipPaused() {
        await waitForZipCondition(() => !state.zipPaused, state.zipAbortController?.signal);
    }

    async function fetchFirstAvailableBlob(item, context = {}) {
        const sources = getDownloadSources(item);
        let lastError = null;

        addDebugLog("trace", "ZIP sources prepared.", {runId:context.runId,index:context.index,sourceCount:sources.length});
        if (sources.length === 0) {
            throw new Error("No downloadable sources found.");
        }

        for (const [sourceIndex, sourceUrl] of sources.entries()) {
            await waitIfZipPaused();

            if (state.zipAbortController?.signal?.aborted) {
                throw new DOMException("ZIP cancelled.", "AbortError");
            }

            if (isZipSourceHostBlocked(sourceUrl)) {
                addDebugLog("verbose", "ZIP source host blocked.", {runId:context.runId,index:context.index,host:getUrlHost(sourceUrl)});
                continue;
            }

            try {
                // Cache availability must not become a media fetch prerequisite.
                const cached = await getCachedMediaBlob(item, sourceUrl, context).catch(error => {
                    addDebugLog("warn", "ZIP cache read unavailable; continuing with direct fetch.", {error: stringifyDebugValue(error)});
                    return null;
                });

                if (cached?.blob) {
                    saveCachedWorkingUrl(item, sourceUrl);
                    rememberZipSourceResult(sourceUrl, true);
                    return cached;
                }

                addDebugLog("trace", "ZIP fetch attempt started.", {runId:context.runId,index:context.index,sourceIndex:sourceIndex+1});
                const result = await fetchWithTimeout(sourceUrl, item, context);

                addDebugLog("verbose", "ZIP fetch succeeded.", {...result.responseInfo, blobSize:result.blob.size});
                saveCachedWorkingUrl(item, sourceUrl);
                rememberZipSourceResult(sourceUrl, true);

                return {
                    blob: result.blob,
                    url: sourceUrl,
                    fromCache: false,
                    release: result.release,
                };
            } catch (error) {
                if (state.zipAbortController?.signal?.aborted) throw new DOMException("ZIP cancelled.", "AbortError");
                lastError = error;
                if (error?.name === "QuotaExceededError") throw error;
                rememberZipSourceResult(sourceUrl, false, error);
                addDebugLog("warn", "ZIP fetch attempt failed.", {runId:context.runId,index:context.index,sourceIndex:sourceIndex+1,error:stringifyDebugValue(error)});
            }
        }

        throw lastError || new Error("No available source.");
    }


    async function runConcurrent(items, concurrency, worker) {
        const queue = [...items];
        const workerCount = Math.max(1, Math.min(Math.max(1, concurrency), queue.length || 1));

        const workers = Array.from({ length: workerCount }, async () => {
            while (queue.length > 0) {
                const item = queue.shift();
                await worker(item);

                if (queue.length % config.uiYieldEvery === 0) {
                    await yieldToUi();
                }
            }
        });

        await Promise.all(workers);
    }

    async function downloadAllAsZip() {
        if (state.zipRunning) {
            showToast("zip", "ZIP is already running in the background.", {
                level: "warn",
                timeout: 3000,
            });
            return;
        }

        if (typeof zip === "undefined" || !zip.ZipWriter) {
            alert("zip.js failed to load.");
            addDebugLog("error", "zip.js is undefined.");
            return;
        }

        const items = getSelectedMedia();
        if (state.zipGrouping === "page") {
            items.sort((a, b) => (Number(a.pageNumber) || 1) - (Number(b.pageNumber) || 1) || (Number(a.orderIndex) || 0) - (Number(b.orderIndex) || 0));
        }

        if (items.length === 0) {
            alert("Select at least one media item to zip.");
            addDebugLog("warn", "ZIP requested with no selected media.");
            showToast("zip", "Select at least one media item first.", {
                level: "warn",
                timeout: 3500,
            });
            return;
        }

        const runId = state.debugRunId + 1;
        state.debugRunId = runId;
        // ZIP jobs stay in the friendly progress surface; diagnostics are opt-in.
        const estimate = getZipEstimate(items);
        const estimateLabel = estimate.knownBytes > 0
            ? ` · known size ~${formatBytes(estimate.knownBytes)}${estimate.unknownCount ? ` + ${estimate.unknownCount} unknown` : ""}`
            : ` · size unknown`;
        const groupingLabel = state.zipGrouping === "page" ? " · grouped by page" : "";
        showToast("zip", `ZIP started: ${items.length} item(s)${estimateLabel}${groupingLabel}`, {
            current: 0,
            total: items.length,
        });

        addDebugLog("info", "ZIP background run queued.", {
            runId,
            selectedItems: items.length,
            totalItems: state.mediaById.size,
            videoItems: items.filter(item => item.type === "video").length,
            imageItems: items.filter(item => item.type === "image").length,
            zipConcurrency: config.zipConcurrency,
            page: sourceLocation.href,
            android: /Android/i.test(navigator.userAgent),
        });

        void runZipDownloadInBackground(items, runId);
    }

    function updateToastProgressOnly(id, message, current, total, level = "info") {
        const toast = document.getElementById(`pg-toast-${id}`);

        if (!toast) {
            return false;
        }

        toast.className = `pg-toast ${level}`;
        toast.querySelector(".pg-toast-message").textContent = message;

        if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
            const percent = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
            toast.querySelector(".pg-toast-progress-fill").style.width = `${percent}%`;
        }

        return true;
    }

    function updateZipProgressUi(message, current, total, level = "info", force = false) {
        const now = performance.now();
        const last = state.lastZipProgressUpdate || 0;

        if (!force && now - last < config.zipProgressIntervalMs) {
            return;
        }

        state.lastZipProgressUpdate = now;
        setProgress(message, current, total);

        if (!updateToastProgressOnly("zip", message, current, total, level)) {
            showToast("zip", message, {
                current,
                total,
                level,
                actions: buildZipToastActions(),
            });
        }
    }

    function sanitizeArchiveBaseName(value) {
        const original = String(value || "").normalize("NFKC");
        const normalized = original
            .replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s*(?:[|_]|[-–—])\s*LPSG(?:\s*(?:[|_]|[-–—]).*)?$/i, "")
            .replace(/\s*(?:[|_]|[-–—])\s*Page\s+\d+\s*$/i, "")
            .replace(/[<>"/\\|?*]+/g, " ")
            .replace(/\s*:\s*/g, " - ")
            .replace(/\s*[-–—]\s*/g, " - ")
            .replace(/\s*_\s*/g, "_")
            .replace(/\s+/g, " ")
            .replace(/[. ]+$/g, "")
            .trim();
        const safeName = normalized || original.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/g, " ").trim();
        const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
        const boundedName = Array.from(safeName || "lpsg_gallery_media").slice(0, 160).join("").replace(/[. ]+$/g, "");

        if (!boundedName) {
            return "lpsg_gallery_media";
        }

        return reservedName.test(boundedName) ? `_${boundedName}` : boundedName;
    }

    function getPageArchiveBaseName() {
        const threadInfo = getThreadInfo();
        const titleCandidates = [
            galleryContext?.descriptor.title,
            document.querySelector("h1.p-title-value")?.textContent,
            document.querySelector(".p-title-value")?.textContent,
            document.querySelector('meta[property="og:title"]')?.getAttribute("content"),
            document.querySelector('meta[name="twitter:title"]')?.getAttribute("content"),
            document.title,
            threadInfo?.slug ? threadInfo.slug.replace(/[-_]+/g, " ") : "",
        ];
        const pageName = titleCandidates.find(value => String(value || "").trim());
        return sanitizeArchiveBaseName(pageName || "lpsg_gallery_media");
    }

    function zipPartFileName(archiveBaseName, jobId, partNumber, pageNumber) {
        const page = pageNumber ? ` - page ${String(pageNumber).padStart(2, "0")}` : "";
        return `${sanitizeArchiveBaseName(archiveBaseName)}${page} - ${jobId} - part ${String(partNumber).padStart(3, "0")}.zip`;
    }
    function triggerZipPartDownload(blob, fileName, release) {
        const href = URL.createObjectURL(blob);
        mobileReleaseZipPartLinks();
        mobileUX.livePartLinks.set(fileName, href);
        if (release) mobileUX.livePartReleases.set(fileName, release);
        const link = document.createElement("a");
        link.href = href;
        link.download = fileName;
        link.style.display = "none";
        document.body.appendChild(link);
        try { link.click(); } catch (error) {mobileUX.livePartLinks.delete(fileName); mobileUX.livePartReleases.delete(fileName); URL.revokeObjectURL(href); throw error;} finally { link.remove(); }
        return { label: "Download ZIP part", href, download: fileName };
    }

    const ZIP_JOB_STORAGE_KEY = "pg_zip_job_summary_v1" + (globalThis.LPSG_STORAGE ? "_" + getThreadCacheId() : "");

    function saveZipJobSummary(patch = {}) {
        const previous = state.zipJobSummary || {};
        state.zipJobSummary = { ...previous, ...patch, updatedAt: Date.now() };
        try { preferences.setItem(ZIP_JOB_STORAGE_KEY, JSON.stringify(state.zipJobSummary)); } catch {}
        renderZipJobSummary();
    }

    function renderZipJobSummary() {
        const summary = state.zipJobSummary;
        const panel = document.getElementById("pg-zip-job-summary");
        if (!panel || !summary) return;
        panel.hidden = !state.zipDetailsOpen;
        panel.setAttribute("aria-hidden", state.zipDetailsOpen ? "false" : "true");
        const completed = Number(summary.completed || 0);
        const total = Number(summary.total || 0);
        const failed = Number(summary.failed || 0);
        const parts = Number(summary.parts || 0);
        const status = summary.status === "complete" ? (failed ? "Completed with problems" : "ZIP complete")
            : summary.status === "cancelled" ? "ZIP cancelled"
            : summary.status === "interrupted" ? "ZIP interrupted"
            : summary.status === "failed" ? "ZIP could not finish"
            : state.zipPaused ? "ZIP paused" : "Creating ZIP";
        panel.querySelector("[data-pg-job-title]").textContent = status;
        panel.querySelector("[data-pg-job-count]").textContent = `${completed} / ${total} completed`;
        panel.querySelector("[data-pg-job-meta]").textContent = [
            summary.archivedBytes ? `${formatBytes(summary.archivedBytes)} archived` : "",
            parts ? `${parts} part${parts === 1 ? "" : "s"} finalized` : "",
            failed ? `${failed} problem${failed === 1 ? "" : "s"}` : "No permanent failures",
        ].filter(Boolean).join(" · ");
        const problems = panel.querySelector("[data-pg-job-problems]");
        problems.textContent = failed ? `${failed} item${failed === 1 ? "" : "s"} could not be archived. Retry failed items or open Diagnostics for technical details.` : "";
        problems.hidden = !failed;
    }

    function restoreZipJobSummary() {
        try {
            const saved = JSON.parse(preferences.getItem(ZIP_JOB_STORAGE_KEY) || "null");
            if (saved && typeof saved === "object") state.zipJobSummary = saved.status === "running" ? {...saved, status: "interrupted"} : saved;
        } catch {}
        renderZipJobSummary();
    }

    async function runZipDownloadInBackground(items, runId, resumeJob = null) {
        if (state.zipRunning || mobileUX.confirmingPart) return;
        if (!items.length || items.length > 5000 || new Set(items.map(item => item.id)).size !== items.length) {
            showToast("zip", "ZIP jobs require 1–5,000 distinct media items. Narrow the selection first.", {level: "warn", timeout: 4500});
            return;
        }
        const previous = mobileUX.currentJob || mobileLoadCheckpoint();
        if (!resumeJob && !mobileUX.retryPreparing && previous?.parts?.some(part => part.state !== "user-confirmed") &&
            !confirm("An earlier ZIP has unconfirmed parts. Check Downloads first. Start a separate archive anyway?")) return;
        state.zipRunning = true;
        state.zipPaused = false;
        state.zipAbortController = new AbortController();
        const signal = state.zipAbortController.signal;
        const failedEntries = [], emittedFailures = new Set();
        let writer = null, archiveSpool = null, partBytes = 0, partManifestEntries = [], currentPartPage = null;
        let completed = 0, failed = 0, archivedFiles = 0, archivedBytes = 0;
        let partNumber = resumeJob?.partSerial || resumeJob?.parts?.length || 0;
        const grouping = resumeJob?.grouping || state.zipGrouping;
        const partLimitBytes = getZipPartLimitBytes();
        const jobId = resumeJob?.jobId || `zip-${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => byte.toString(16).padStart(2,"0")).join("")}`;
        const archiveBaseName = getPageArchiveBaseName();
        let lastAction = null, checkpointStarted = false;
        state.currentZipJobId = jobId;
        state.lastFailedZipEntries = [];
        state.lastZipItems = items;
        state.zipDetailsOpen = false;
        state.lastZipProgressUpdate = 0;
        state.blockedZipSourceHosts = new Map();
        state.zipSourceScores = new Map();
        setDownloadButtonDisabled(true);
        setZipControlButtonsVisible(true);
        async function openPart(page) {
            partNumber += 1;
            partBytes = 0;
            partManifestEntries = [];
            currentPartPage = grouping === "page" ? page : null;
            archiveSpool = await createZipSpool("application/zip");
            if (!archiveSpool.diskBacked) showToast("zip-storage", "Disk-backed ZIP storage unavailable. Browser-managed storage will be used; capacity depends on the browser.", {level:"warn", timeout:6500});
            writer = new zip.ZipWriter(archiveSpool.writable, {level: 0, zip64: true, bufferedWrite: false, useWebWorkers: false});
        }
        async function closePart(waitForSave) {
            if (!writer || !partManifestEntries.length) return;
            assertNotAborted(signal);
            updateZipProgressUi(`Finalizing ZIP part ${partNumber}…`, archivedFiles, items.length, "info", true);
            const partFailures = failedEntries.filter(entry => !emittedFailures.has(entry) && (grouping !== "page" || (Number(entry.item?.pageNumber)||1) === currentPartPage));
            const manifest = buildArchiveManifest({runId, jobId, partNumber, archiveBaseName, grouping, pageNumber: currentPartPage, entries: partManifestEntries, failures: partFailures});
            const manifestText = JSON.stringify(manifest, null, 2);
            await writer.add("manifest.json", new zip.TextReader(manifestText), {level: 0, signal});
            await writer.close();
            writer = null;
            const zipBlob = await archiveSpool.blob();
            assertNotAborted(signal);
            const fileName = zipPartFileName(archiveBaseName, jobId, partNumber, currentPartPage);
            // A finalized part is durable BEFORE the browser save side effect. A crash at
            // either side of click is ambiguous, never an inferred OS confirmation.
            const part = await mobileSaveDeliveredPart(partManifestEntries, fileName, zipBlob.size, partNumber);
            assertNotAborted(signal);
            lastAction = triggerZipPartDownload(zipBlob, fileName, archiveSpool.release);
            archiveSpool = null;
            await mobileMarkPartAttempt(part);
            partFailures.forEach(entry => emittedFailures.add(entry));
            partBytes = 0;
            partManifestEntries = [];
            if (waitForSave) {
                mobileShowDownloads();
                updateZipProgressUi(`Part ${partNumber} ready. Save it and mark saved to continue.`, completed, items.length, "info", true);
                await mobileWaitForPartSaved(part, signal);
                lastAction = null;
            }
        }
        try {
            if (!(await mobileDownloadCheckpoint(items, resumeJob, {jobId, grouping}))) throw new Error("ZIP checkpoint could not be saved; no archive launched.");
            checkpointStarted = true;
            saveZipJobSummary({status: "running", completed: 0, total: items.length, failed: 0, parts: mobileUX.currentJob.parts.length, archivedBytes: 0, archiveBaseName});
            updateZipProgressUi(`Preparing ZIP: 0/${items.length}`, 0, items.length, "info", true);
            await pruneExpiredCache().catch(error => addDebugLog("warn", "ZIP cache pruning unavailable; continuing.", {error: stringifyDebugValue(error)}));
            // Exactly one response body at a time; no unbounded parallel blob batch.
            for (const item of items) {
                await waitIfZipPaused();
                assertNotAborted(signal);
                const index = mobileUX.sourceIndex.get(item.id);
                const page = Number(item.pageNumber) || 1;
                if (writer && grouping === "page" && currentPartPage !== page) await closePart(true);
                let result;
                const fileName = buildFileName(item, index);
                try {
                    result = await fetchFirstAvailableBlob(item, {runId, jobId, index: index+1, total: items.length, fileName});
                } catch (error) {
                    assertNotAborted(signal);
                    if (error?.name === "QuotaExceededError") throw error;
                    failed += 1;
                    completed += 1;
                    mobileRecordItemResult(item, "failed");
                    failedEntries.push({item, index, fileName, error: stringifyDebugValue(error), sources: getDownloadSources(item)});
                    updateZipProgressUi(`ZIP: ${completed}/${items.length} processed · ${failed} failed`, completed, items.length, "warn", true);
                    continue;
                }
                try {
                    await waitIfZipPaused();
                    assertNotAborted(signal);
                    const size = result.blob.size;
                    // Split only on explicit preference, at whole-file boundaries. An
                    // oversized individual file always gets its own part, never rejected.
                    if (writer && partBytes + size > partLimitBytes) await closePart(true);
                    await waitIfZipPaused();
                    assertNotAborted(signal);
                    if (!writer) await openPart(page);
                    if (state.keepTempCacheAfterZip && await ensureCacheRoom(size).catch(() => false)) {
                        await cacheMediaBlob(item, result.url, result.blob, jobId, true).catch(error => addDebugLog("warn", "ZIP cache write unavailable.", {error: stringifyDebugValue(error)}));
                    }
                    const name = improveFileNameFromBlob(buildFileName({...item, src: result.url}, index), result.blob);
                    await writer.add(name, new zip.BlobReader(result.blob), {level: 0, signal});
                    assertNotAborted(signal);
                    partBytes += size;
                    partManifestEntries.push({item, fileName: name, url: result.url, size});
                    mobileRecordItemResult(item, "archived", size);
                    archivedFiles += 1;
                    archivedBytes += size;
                    completed += 1;
                } finally { result.blob = null; await result.release?.(); }
                saveZipJobSummary({status: "running", completed, total: items.length, failed, parts: mobileUX.currentJob.parts.length, archivedBytes});
                updateZipProgressUi(`Building ZIP: ${completed}/${items.length} processed · ${failed} failed · ${formatBytes(archivedBytes)}`, completed, items.length, failed ? "warn" : "info", true);
                await yieldToUi();
            }
            state.lastFailedZipEntries = failedEntries;
            if (failed) state.zipDetailsOpen = true;
            if (!archivedFiles) throw new Error("No files could be fetched for ZIP.");
            await closePart(false);
            if (!(await mobileFinishDownload(failed ? "completed-with-errors" : "completed"))) throw new Error("ZIP completion checkpoint could not be saved.");
            saveZipJobSummary({ status: "complete", completed, total: items.length, failed, parts: mobileUX.currentJob.parts.length, archivedBytes });
            clearProgress(`ZIP prepared. ${archivedFiles} file(s) added, ${failed} failed. Check Downloads and mark saved.`);
            showToast("zip", `ZIP prepared: ${archivedFiles}/${items.length} added · ${failed} failed. Save not verified.`, {level: failed ? "warn" : "ok", done: true, actions: [...(lastAction ? [lastAction] : []), ...buildZipToastActions()], timeout: isMobileProfile ? 0 : 9000});
            if (config.autoDeleteAfterSuccessfulZip && !state.keepTempCacheAfterZip) void clearJobTempCache(jobId).catch(error => addDebugLog("warn", "ZIP cache cleanup unavailable.", {error: stringifyDebugValue(error)}));
        } catch (error) {
            state.lastFailedZipEntries = failedEntries;
            // Discard unfinished output; never save a partial archive.
            await archiveSpool?.discard().catch(cleanup => addDebugLog("warn", "ZIP spool cleanup deferred.", {error: stringifyDebugValue(cleanup)}));
            archiveSpool = null;
            writer = null;
            const cancelled = signal.aborted || error?.name === "AbortError";
            if (!cancelled) state.zipDetailsOpen = true;
            if (checkpointStarted) await mobileFinishDownload(cancelled ? "cancelled" : "failed");
            saveZipJobSummary({status: cancelled ? "cancelled" : "failed", completed, total: items.length, failed, parts: mobileUX.currentJob?.parts.length || 0, archivedBytes});
            clearProgress(cancelled ? "ZIP cancelled." : "ZIP interrupted. Check Downloads and retry remaining items.");
            showToast("zip", cancelled ? "ZIP cancelled." : `ZIP interrupted: ${error?.message || "Unknown error"}`, {level: cancelled ? "warn" : "error", done: true, timeout: 7000, actions: [{label: "Downloads", onClick: mobileShowDownloads}, ...buildZipToastActions()]});
            addDebugLog(cancelled ? "warn" : "error", "ZIP run interrupted.", {runId, jobId, completed, error: stringifyDebugValue(error)});
        } finally {
            state.zipRunning = false;
            state.zipPaused = false;
            state.zipAbortController = null;
            state.currentZipJobId = "";
            setDownloadButtonDisabled(false);
            setZipControlButtonsVisible(false);
            updateSelectionSummary();
            mobileRenderDownloads();
            void updateCacheStats();
        }
    }

    function buildZipToastActions() {
        const actions = [];

        if (state.zipRunning) {
            actions.push({
                label: state.zipPaused ? "Resume" : "Pause",
                onClick: toggleZipPause,
            });
            actions.push({
                label: "Cancel",
                onClick: cancelZipDownload,
            });
        }

        if (state.lastFailedZipEntries.length > 0) {
            actions.push({
                label: `Resume / retry remaining (${state.lastFailedZipEntries.length} failed)`,
                onClick: retryFailedZipItems,
            });
        }

        actions.push({
            label: "Debug",
            onClick: () => setDebugPanelVisible(true),
        });

        return actions;
    }

    function setZipControlButtonsVisible(visible) {
        const pauseButtons = [
            document.getElementById("pg-zip-pause"),
            document.getElementById("pg-more-zip-pause"),
        ].filter(Boolean);
        const cancelButtons = [
            document.getElementById("pg-zip-cancel"),
            document.getElementById("pg-more-zip-cancel"),
        ].filter(Boolean);

        pauseButtons.forEach(button => {
            button.style.display = visible ? "" : "none";
            button.textContent = state.zipPaused ? "Resume" : (button.id === "pg-more-zip-pause" ? "Pause ZIP" : "Pause");
        });

        cancelButtons.forEach(button => {
            button.style.display = visible ? "" : "none";
        });

        updateMobileUiState();
    }

    function toggleZipPause() {
        if (!state.zipRunning) {
            return;
        }

        state.zipPaused = !state.zipPaused;
        notifyZipLifecycle();
        setZipControlButtonsVisible(true);
        showToast("zip", state.zipPaused ? "ZIP paused." : "ZIP resumed.", {
            level: state.zipPaused ? "warn" : "info",
            actions: buildZipToastActions(),
        });
        addDebugLog("info", state.zipPaused ? "ZIP paused by user." : "ZIP resumed by user.");
    }

    function cancelZipDownload() {
        if (state.zipAbortController) {
            state.zipAbortController.abort();
        }

        state.zipPaused = false;
        setZipControlButtonsVisible(false);
        addDebugLog("warn", "ZIP cancel requested by user.");
    }

    function retryFailedZipItems() {
        void mobileRetryRemaining();
    }

