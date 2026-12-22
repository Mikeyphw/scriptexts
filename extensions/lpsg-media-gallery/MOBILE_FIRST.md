# LPSG Media Gallery — inherited mobile behavior

The numbered source modules now belong to `extensions/lpsg-media-gallery/src/`. This document preserves the inherited M01–M04 behavior. The only future install target is a Firefox extension XPI.

## Interaction and navigation

- Normal mobile card taps open the lightbox, even when the gallery auto-selected all detected media for ZIP. Explicit selection mode, long-press, and horizontal drag-to-select change the selection.
- Bottom navigation exposes Gallery, Search, Selection, Downloads, and More for one-handed use. Mobile search is a real modal with search, type, page, sort, favorites, recent items, and clear controls. Search and Downloads sheets do not overlap.
- Pinch/pan supports continuous 1–4× image zoom with bounded translations, double-tap zoom and swipe navigation when unzoomed. It does not interfere with native video controls; the prior mobile pinch handler is disabled so two zoom implementations cannot fight.
- The adaptive grid uses card-size settings and browser width, uses virtualized rows with bounded mounted cards (M03), and handles landscape, touch targets, keyboard focus, and reduced motion.

## Media organization and privacy

- Per-thread favorites, session-only recent items, and explicit per-thread Save/Restore selection operations. Session-only favorites mode prevents favorites from being written to persistent browser storage.
- Clear thread history removes favorites, saved selection, and recovery metadata without touching unrelated browser settings. History cannot be cleared during an active ZIP write.
- Recovery checkpoint retention is configurable to 1/7/30 days; records are bounded and schema-checked. Media source URLs and credentials are not stored in the newly introduced per-item recovery receipt.
- Data saver respects browser Save-Data as a default, limits concurrency and video previews, disables lightbox autoplay, and avoids non-user-requested duration probes while hidden or in data-saving mode.

## Scanning, ZIP, sharing

- Scan current page, last five discovered pages, uncached/revalidating pages, or the whole thread. User-requested scans estimated above 40 pages ask for confirmation. The original full-thread automatic scan behavior is retained.
- ZIP progress shows processed items, archived bytes and failure count. Recovery checkpoints store bounded per-item statuses and finalized ZIP-part names. Recently generated ZIP parts expose an explicit download-again link while the associated temporary blob URL remains valid.
- **Download-triggered is not file-saved.** Users can explicitly confirm saved parts, retry unconfirmed media, or retry all. After a reload the UI can rebuild missing ZIP parts from available media/cache, but cannot resume an open ZIP writer or recover a revoked blob URL.
- `Share link` invokes native Web Share URL sharing where supported. `Prepare file` performs a bounded streaming fetch (24 MiB cap); a **separate user tap** to `Share file` preserves the transient user activation required for native file sharing. Unsupported browser/file combinations fall back to regular downloads or link sharing. Media contents are not persisted by the new share feature.

## Packaging and acceptance

The current build and migration contract is documented in README.md. ZIP checkpoints remain page-local until the extension storage and persistent job milestones; browser save confirmation remains manual. Historical userscript packaging is preserved in Git history, not maintained in this tree.

## LPSG-M01 — visible viewport and keyboard

The mobile gallery tracks the browser visual viewport using frame-coalesced resize and scroll listeners. CSS dynamic viewport units provide a fallback when that API is unavailable; intentional browser pinch zoom does not cause the layout to chase zoomed dimensions. Gallery removal disconnects the viewport listeners and observer. Desktop and debug-only layouts keep their existing geometry.

Opening Search focuses its close button rather than opening the software keyboard. Tapping the field explicitly starts text entry; when the viewport shrinks, only the active sheet scrolls to keep the focused control visible. Closing either mobile sheet blurs its field and restores focus to its dock button; switching sheets avoids intermediate focus jumps. Sheet sizes and the More backdrop follow the visible mobile gallery, including safe-area spacing. Physical software-keyboard and device behavior still require acceptance testing.

## Cumulative M02 — Compact contextual navigation

Mobile uses one six-slot dock instead of stacking the legacy sticky download bar and navigation. Gallery mode offers Gallery, Search, Select (with count), ZIP, Downloads and More. Selection mode replaces the first three slots with Done (with count), Visible and Clear; ZIP, Downloads and More remain reachable. Clear stays in editing mode, disables automatic selection of newly discovered items, and permits immediate card selection. Removing the last item does not exit editing. Existing explicit clear routes retain their original exit behavior. Search remains reachable through More → Focus search; URL export is available in Downloads and More. ZIP requires a non-empty selection and is unavailable while a ZIP is running; Downloads remains available for pause/cancel/recovery. Focus follows contextual controls, and search, downloads and More dismiss each other. The dock supports minimum 44 CSS px targets, safe-area padding and narrow-screen wrapping. Desktop retains the original sticky bar. M01 viewport management is unchanged.

## M03 — Bounded mobile gallery rendering

Mobile galleries retain the full filtered media model, but mount only viewport rows and
2 (low-memory) or 4 (normal) overscan rows on each side. Row geometry is deterministic:
contained 4:3 thumbnail previews, fixed metadata space with internal overflow, and
explicit page-group headings. Original media is unchanged and remains available in the
lightbox. Native scrolling reaches every item without accumulating DOM batches or
requiring a Load more button. Keyboard arrows and Home/End reveal off-window cards;
returning from the lightbox reveals the current item, not merely the original window.
Selection, bulk selection, sort, filtering, grouping and archive input remain bound to
the full media model, not mounted cards. Same-view rescans and size/rotation changes
preserve the top media anchor; changed filters restart at the beginning. Evicted rows
unobserve thumbnails, cancel queued retry timers and release image handlers/sources;
closing the gallery removes the viewport controller and pending retry work. Native
scroll/window resize work without IntersectionObserver or ResizeObserver. Desktop
retains its existing chunked masonry layout. The DOM window is not a claim of a fixed
browser process memory footprint or OS-level file/download acceptance.

Agent-side checks: `node --test test/mobile-virtual.test.mjs`; with Playwright and a
local Chromium, `python test/mobile-virtual-browser.py` exercises the exact generated
script against a synthetic 2,400-item gallery without live media requests.

## M04 — Adaptive media loading

Mobile thumbnail and video-poster requests share a viewport-prioritized scheduler
independent of the DOM virtualization window. Normal profiles allow three active
image loads and 160 CSS pixels of lookahead. Data Saver, reported 2 GB-or-less
device memory, and slow effective network types allow one active load with no
lookahead. Data Saver and slow connections also defer original-only image previews
until the user explicitly requests them. Original lightbox, sharing and ZIP sources
are unchanged. Desktop retains its previous preview and lazy-loading behavior.

Mobile images decode asynchronously and use low fetch priority where supported.
Failed thumbnails never automatically fall back to full-size sources or generate
cache-busting URLs. A session-only negative cache (256 entries, 60 seconds) avoids
immediate requests after remounting failed thumbnails. The retry control submits
the original preview URL explicitly; HTTP caching remains browser-owned. Timeout,
eviction and gallery closure clear pending image handlers and timers. New thumbnail
requests pause while hidden or while the lightbox is open; already-started browser
requests may finish. Mobile hover never starts video playback, and mobile scanning
no longer forces the host page's lazy images eager. Skeleton animation is disabled
for mobile thumbnail nodes. No additional persistent cache or transformed media
URL is introduced. The application bounds active preview jobs, not the browser's
network stack, total process memory or bandwidth used by the original website.

Agent-side validation: `node --test test/mobile-thumbnail.test.mjs` and
`python test/mobile-thumbnail-browser.py` (Playwright + local Chromium, synthetic
fixtures, no live media). Device-specific image decoding, network scheduling,
HTTP cache reuse and battery improvements require physical-device measurements.

### X03 storage migration

The extension preference/recovery store uses versioned `browser.storage.local` records. Media identifiers in these records are SHA-256 digests, not raw URLs. First-open migration is bounded and idempotent; previous site ZIP confirmations are not trusted. Explicit saves await acknowledgement, storage failures surface warnings, private gallery state stays in the current tab, and the gallery Close action drains the write queue. Thread recovery expiry is enforced on opening the thread; actual browser/OS download completion and background ZIP continuation remain separate future milestones.

## X04: viewport-contained lightbox and gesture ownership

On mobile the header, media stage and touch controls occupy separate flex regions, with safe-area padding and wrapping 44px targets. Image taps toggle chrome; a double tap zooms around the finger. One touch handler owns pinch, pan, horizontal swipe and downward dismissal: pinch-to-one-finger transitions cannot become navigation, canceled sequences never fire actions, and translations are bounded to actual enlarged-image overflow. A single tap waits briefly to distinguish a double tap. Video gestures remain native; video navigation controls remain visible. Browser zoom outside the image stage is not disabled. Changing items or closing the lightbox releases obsolete image/video sources and handlers. Desktop layout remains unchanged.

Agent-side X04 validation: `node --test test/mobile-lightbox.test.mjs` and `python test/mobile-lightbox-browser.py` after building the XPI. The latter uses synthetic Chromium touch events and media fixtures; the extension transport fixture is separate. Full-screen means viewport-contained extension UI, not a promise to hide the browser or operating-system chrome. Physical Firefox Android touch/video behavior remains an independent acceptance gate.


## X10 pre-application regression correction

- Restore source-document video setup independently of the gallery lease, including dynamically inserted posters, with small mutation batches and no speculative metadata preload on mobile. This restores the historical startup behavior without reintroducing the site-owned gallery overlay.
- Fetched pages contribute metadata only, not live media nodes. Discover pagination links relative to each fetched document and grow the work queue through newly advertised pages (still capped at 1,000). Each network attempt is bounded at 30 seconds, including body reads; a Retry-After exceeding 60 seconds is reported rather than retried early.
- Load page cache records in concurrency-sized windows rather than reading every record into RAM. Retain the per-page cache; avoid duplicate entire-catalog source-side cache serialization and invisible source cache-stat sweeps. The gallery's existing virtual rows, thumbnail lifecycle, data saver, ZIP streaming, and private-mode restrictions remain intact.
- Snapshot transport sends changed source records after the previous completed revision. A pinned batch can finish during concurrent source scanning; later revisions are delivered on the next poll instead of forcing repeated full-catalog transfers.
- The 7.0.0 candidate remains unpublished. The source/packaging seal, synthetic installed Firefox fixture, and physical Android acceptance are distinct; a successful offline test is not proof of real-device playback or live-site behavior.
