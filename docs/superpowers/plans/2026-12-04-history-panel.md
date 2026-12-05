# Video History Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only History panel that slides out beside the OneShot window, fills itself with every video the GM shows, pastes or picks, shows titles and thumbnails, puts a clicked video's link in the box, and can remove one entry or clear them all.

**Architecture:** All decisions that don't need Foundry (entry keys, list updates, labels, dates, panel placement, title lookup) go in a new pure ES module `scripts/history.js`, unit-tested with Node's built-in test runner. `scripts/oneshot-video.js` stores the list as a user flag, records videos from the existing link-box events, and builds the panel as an element appended to the app's own element (outside `.window-content`, so it can hang past the window's edge), updating it in place without re-rendering the window.

**Tech Stack:** Foundry VTT 14 module, ApplicationV2 + Handlebars, plain browser JavaScript (ES modules). Node 26 `node --test` for the pure module. No build step.

**Spec:** `docs/superpowers/specs/2026-12-04-history-panel-design.md`

## Global Constraints

- GM only: players never get the clock button, the panel, or any history code path that writes.
- Storage: `game.user` flag, scope `"oneshot-video"` (`MODULE_ID`), key `"history"`: an array, newest first, of `{ key, url, provider, title, thumb, usedAt, infoFound }`. Whole array written on each change.
- Limit: 50 entries (`HISTORY_LIMIT`); oldest drop off.
- Panel width 272 px (`PANEL_WIDTH`). Opens in 260 ms `cubic-bezier(.2,.8,.2,1)`, closes in 180 ms `cubic-bezier(.4,0,1,1)`; instant under `prefers-reduced-motion: reduce`.
- Never re-render the OneShot window to update the list (a render rebuilds the video player). Update the panel's DOM in place.
- Text from YouTube/Vimeo (titles) goes into the page with `textContent`, never `innerHTML`.
- Paste link → **Show players** works exactly as today, with the panel open or closed.
- No version bump (releasing is separate). Work on branch `history-panel`, not `main`. `HANDOFF.md` is git-ignored: edit it, never `git add` it. `.superpowers/` is git-ignored.
- Copy (exact): button title "History"; header "History"; count "1 video" / "N videos" / "Empty"; tag "In the box"; empty text "Videos you show or paste will appear here."; "Clear history"; "Clear all N videos?" (N = 1 → "Clear all 1 video?") with buttons "Clear" and "Cancel"; remove button title "Remove from history"; close button title "Close history"; fallback titles "YouTube video", "Vimeo video", "Google Drive video", "Video file".

## How to test

- **Pure module:** `npm test` (runs `node --test tests/`). Syntax check of the main script: `node --check scripts/oneshot-video.js` (works once `package.json` declares `"type": "module"`).
- **Live:** the browser pane against `http://localhost:30000/game` (world `dq-test`). The pane is currently signed in as Player5: go to `http://localhost:30000/join` and sign in as the GM user **Claude** (no password). After each code change reload with Ctrl+F5. Run checks with the browser JavaScript tool in the page. Helpers: `game`, `foundry`, `game.modules.get("oneshot-video").api.open()`.
- Reset between live checks: `await game.user.unsetFlag("oneshot-video", "history")`.

## Review Focus

1. **A title containing markup** (`<img src=x onerror=alert(1)> & Co`) must show as literal text in the row and the tooltip. Task 3 Step 7 checks it.
2. **The same GM on two computers or tabs:** a change saved on one must show in the other's open panel, and recording must re-read the flag before writing so it doesn't overwrite newer entries with a stale list. Task 2 records from a fresh read; Task 3 Step 8 checks an `updateUser` refresh.
3. **Paste, then Show players right away:** both record the same video; the result is one entry, and two title lookups finishing in either order leave the title set. Task 2 Step 6 checks it.
4. **The window moved or resized while the panel is open**, including dragged against the right edge of the screen: placement is recomputed, and the panel never goes off screen. Task 3 Step 9 checks it.
5. **Lookup fails** (offline, private video, embedding off: oEmbed answers 401/404, or `fetch` rejects): the entry keeps its fallback label, still works, and the lookup is retried the next time the video is added. Task 1 unit tests cover the failure answers; Task 2 Step 7 checks a failing video live.

---

### Task 1: Pure history logic, with unit tests

**Files:**
- Create: `scripts/history.js`
- Create: `tests/history.test.mjs`
- Create: `package.json`
- Modify: `.gitignore` (already has `.superpowers/` uncommitted; commit it here)

**Interfaces:**
- Consumes: nothing. `history.js` must not touch `game`, `foundry`, `window` or `document` (it runs under Node).
- Produces (all exported from `scripts/history.js`):
  - `HISTORY_LIMIT = 50`, `PANEL_WIDTH = 272`.
  - `historyKey(source): string`: `source` is what `sourceFromUrl()` returns (`{ provider, source, embedUrl, videoUrl }`). YouTube → `"youtube:<source.source>"`. Vimeo → `"vimeo:<digits>"` from `videoUrl`'s path (same regex as `sourceFromUrl`: `/(?:video\/)?(\d+)/`). Drive → `"drive:<id>"` from `embedUrl` (`/file/d/<id>/preview`). Dropbox and file → `"<provider>:<videoUrl>"`.
  - `fallbackTitle(source): string`: "YouTube video", "Vimeo video", "Google Drive video"; for `file`/`dropbox`, the decoded last path segment of `videoUrl` without query or hash (`Harbor%20flyover.mp4` → `Harbor flyover.mp4`), or "Video file" if empty.
  - `addToHistory(list, entry, limit = HISTORY_LIMIT): Entry[]`: returns a new array with `entry` first and any entry with the same `key` removed, cut to `limit`. If the removed entry had `infoFound: true` and the new one doesn't, the new one keeps the old `title`, `thumb` and `infoFound`. Never mutates `list`.
  - `removeFromHistory(list, key): Entry[]`.
  - `updateEntryInfo(list, key, { title, thumb }): Entry[]`: sets `title`, `thumb`, `infoFound: true` on the matching entry; returns `list` unchanged (same contents) if no match.
  - `formatUsedDate(usedAt: number, today: Date): string`: "Today", "Yesterday", "Nov 27" (same year), "Nov 27, 2025" (other years), by the local calendar day of `today`. Use `toLocaleDateString("en-US", …)`.
  - `panelPlacement({ left, width }, viewportWidth, panelWidth = PANEL_WIDTH): { side: "right" | "left", overlap: number }`: right if `viewportWidth - (left + width) >= panelWidth`; else left if `left >= panelWidth`; else the side with more room (right on a tie) with `overlap = panelWidth - max(0, thatRoom)`, rounded up to a whole pixel.
  - `lookupVideoInfo(source, fetchFn = globalThis.fetch): Promise<{ title?: string, thumb?: string }>`: YouTube → `https://www.youtube.com/oembed?format=json&url=<encoded videoUrl>`; Vimeo → `https://vimeo.com/api/oembed.json?url=<encoded videoUrl>`; others → `{}` without fetching. Returns `{ title, thumb: thumbnail_url }` when the answer is OK and has a non-empty string `title`. On any failure (rejected fetch, `!ok`, bad JSON, no title) returns `{}`, except YouTube, which returns `{ thumb: "https://i.ytimg.com/vi/<id>/mqdefault.jpg" }`.

- [ ] **Step 1: Create the branch**

Run: `git switch -c history-panel`
Expected: `Switched to a new branch 'history-panel'`

- [ ] **Step 2: Add `package.json`**

`{ "private": true, "type": "module", "scripts": { "test": "node --test tests/" } }`. It is not in the release zip (the workflow zips only `module.json README.md scripts templates styles`).

- [ ] **Step 3: Write the failing tests in `tests/history.test.mjs`**

Use `node:test` and `node:assert/strict`. Source objects are built by hand in the shapes `sourceFromUrl()` returns. Tests:

```js
const yt = (id, href) => ({ provider: "youtube", source: id, embedUrl: "", videoUrl: href });
test("historyKey: the same YouTube video written three ways is one key", () => {
  assert.equal(historyKey(yt("Qm4bY7pT1xE", "https://youtu.be/Qm4bY7pT1xE")), "youtube:Qm4bY7pT1xE");
  assert.equal(historyKey(yt("Qm4bY7pT1xE", "https://www.youtube.com/watch?v=Qm4bY7pT1xE&t=30")), "youtube:Qm4bY7pT1xE");
  assert.equal(historyKey(yt("Qm4bY7pT1xE", "https://www.youtube.com/shorts/Qm4bY7pT1xE")), "youtube:Qm4bY7pT1xE");
});
test("historyKey: Vimeo by number, Drive by file ID, files by link", () => {
  assert.equal(historyKey({ provider: "vimeo", source: "https://vimeo.com/893301245", embedUrl: "", videoUrl: "https://vimeo.com/893301245" }), "vimeo:893301245");
  assert.equal(historyKey({ provider: "drive", source: "https://drive.usercontent.google.com/download?id=1hR8x&export=download&confirm=t", embedUrl: "https://drive.google.com/file/d/1hR8x/preview", videoUrl: "https://drive.google.com/file/d/1hR8x/view?usp=sharing" }), "drive:1hR8x");
  assert.equal(historyKey({ provider: "file", source: "worlds/a/dragon-reveal.webm", embedUrl: "", videoUrl: "worlds/a/dragon-reveal.webm" }), "file:worlds/a/dragon-reveal.webm");
});
```

Also, one `test` each:
- `fallbackTitle`: `"YouTube video"`, `"Vimeo video"`, `"Google Drive video"`, `Harbor flyover.mp4` from `https://cdn.example.com/v/Harbor%20flyover.mp4?sig=1`, `dragon-reveal.webm` from `worlds/a/dragon-reveal.webm`, and `"Video file"` from `https://cdn.example.com/`.
- `addToHistory`: new entry goes first; an existing key moves to the top with the new `usedAt` and `url` (list length unchanged); a 51st entry drops the oldest (length 50, last key is the second-oldest); an entry with `infoFound: true` keeps its title and thumb when re-added with a fallback title; the input array is unchanged (`deepEqual` to a copy).
- `removeFromHistory` removes only the matching key.
- `updateEntryInfo` sets title, thumb and `infoFound: true` on the match only.
- `formatUsedDate` with `today = new Date(2026, 11, 4, 15, 0)`: same day 00:05 → "Today"; Dec 3 23:59 → "Yesterday"; Nov 27 2026 → "Nov 27"; Nov 27 2025 → "Nov 27, 2025".
- `panelPlacement` with viewport 1920: `{left: 100, width: 720}` → right, 0. `{left: 1150, width: 720}` (50 px right room) → left, 0. Viewport 1366, `{left: 200, width: 1000}` (166 right, 200 left) → left, overlap 72. `{left: 166, width: 1000}` viewport 1366 (200 right, 166 left) → right, overlap 72. `{left: 0, width: 1366}` → right, overlap 272.
- `lookupVideoInfo` with stub `fetchFn`s: YouTube OK answer `{ title: "The Sunken Bell", thumbnail_url: "https://i.ytimg.com/vi/x/hqdefault.jpg" }` → that title and thumb, and the URL it was called with is `https://www.youtube.com/oembed?format=json&url=` + the encoded link; Vimeo OK → title and thumb from `https://vimeo.com/api/oembed.json?url=…`; YouTube `{ ok: false, status: 401 }` → `{ thumb: "https://i.ytimg.com/vi/<id>/mqdefault.jpg" }`; Vimeo fetch rejects → `{}`; Drive → `{}` and the stub was never called.

- [ ] **Step 4: Run the tests to see them fail**

Run: `npm test`
Expected: FAIL: `Cannot find module` … `scripts/history.js` (or every test failing on missing exports).

- [ ] **Step 5: Implement `scripts/history.js`** with the exports in the Interfaces block.

- [ ] **Step 6: Run the tests to see them pass**

Run: `npm test`
Expected: all tests pass, 0 fail.

- [ ] **Step 7: Commit**

```bash
git add package.json scripts/history.js tests/history.test.mjs .gitignore
git commit -m "Add the history list logic, with tests"
```

---

### Task 2: Save videos to the GM's history

**Files:**
- Modify: `scripts/oneshot-video.js` (import at the top; new helpers beside `getDraftUrl()` ~line 117; `_bindEvents` ~405; `browseFiles` ~424; `showVideo` ~621; `ready` hook ~896)

**Interfaces:**
- Consumes: everything Task 1 exports; existing `sourceFromUrl()`, `extractUrl()`, `getDraftUrl()`, `MODULE_ID`, `app`.
- Produces:
  - `getHistory(): Entry[]`: the current user's `history` flag as an array, `[]` for non-GMs or when unset.
  - `saveHistory(list): Promise<void>`: GM only; `setFlag(MODULE_ID, "history", list)`.
  - `recordVideo(text: string): Promise<void>`: GM only. Parses `text` with `sourceFromUrl()`; returns without writing for `null` or `{ unsupported }`. Builds `{ key: historyKey(source), url: extractUrl(text), provider: source.provider, title: fallbackTitle(source), thumb: "", usedAt: Date.now(), infoFound: false }`, saves `addToHistory(getHistory(), entry)` (fresh read), then calls `app?.refreshHistory?.()`. If the saved entry's `infoFound` is false, starts `lookupVideoInfo(source)` **without awaiting it**; when it returns a `title`, saves `updateEntryInfo(getHistory(), key, info)` (fresh read again) and refreshes; when it returns only a `thumb`, saves that thumb (keep `infoFound` false) and refreshes. Errors are caught and logged with `console.warn(\`${MODULE_ID} | …\`)`.
  - `OneShotVideoApp#refreshHistory()`: a no-op stub here; Task 3 fills it in.

- [ ] **Step 1: Write down the failing check (current behaviour)**

Signed in as Claude (GM), with the flag reset:

```js
const api = game.modules.get("oneshot-video").api; api.open();
await new Promise(r => setTimeout(r, 800));
const box = document.querySelector('#oneshot-video-app [name="url"]');
box.value = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
box.dispatchEvent(new Event("change", { bubbles: true }));
await new Promise(r => setTimeout(r, 2500));
game.user.getFlag("oneshot-video", "history");
```

Expected now: `undefined`.

- [ ] **Step 2: Add the import, `getHistory()`, `saveHistory()`, `recordVideo()` and the `refreshHistory()` stub**

- [ ] **Step 3: Call `recordVideo` from the four places**

- `showVideo`: after `saveDraftUrl(...)`, `await recordVideo(String(url ?? ""))`. (Play with no video already goes through `showVideo`.)
- Link box `change`: `recordVideo(urlInput.value)` beside the existing `saveDraftUrl`.
- Link box `paste` (new listener): `setTimeout(() => recordVideo(urlInput.value), 0)` so the pasted text is in the box.
- `browseFiles` callback: `recordVideo(path)` after `saveDraftUrl(path)`.
- Typing (`input`) does **not** record.

- [ ] **Step 4: One-time import of the remembered link**

In the `ready` hook, for GMs: if `game.user.getFlag(MODULE_ID, "history") === undefined` and `getDraftUrl()` is non-empty, `recordVideo(getDraftUrl())`. Run it independently of the existing state write-back / `openPlayer()` branch (don't change that branch).

- [ ] **Step 5: Re-run Step 1's check**

Run `node --check scripts/oneshot-video.js` first (Expected: no output). Then Ctrl+F5 and re-run the Step 1 check.
Expected: one entry, `key: "youtube:aqz-KE-bpKQ"`, `infoFound: true`, `title` "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film", a `thumb` URL.

- [ ] **Step 6: Duplicates, typing, junk, paste-then-show**

```js
const set = (v, type) => { box.value = v; box.dispatchEvent(new Event(type, { bubbles: true })); };
const wait = ms => new Promise(r => setTimeout(r, ms));
set("https://youtu.be/aqz-KE-bpKQ", "change"); await wait(300);
set("https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=30", "change"); await wait(300);
set("https://www.youtube.com/watch?v=aq", "input"); await wait(800);
set("hello there", "change"); await wait(300);
set("https://1drv.ms/v/s!abc", "change"); await wait(300);
set("https://vimeo.com/76979871", "paste");
await game.modules.get("oneshot-video").api.open().showVideo("https://vimeo.com/76979871");
await wait(2500);
game.user.getFlag("oneshot-video", "history").map(e => [e.key, e.title]);
```

Expected: exactly two entries, `vimeo:76979871` first with a real title, then `youtube:aqz-KE-bpKQ` with its title. Then **Close video** (`api.open().closeVideo()`) to stop showing it to the table.

- [ ] **Step 7: A video whose lookup fails**

`set("https://www.youtube.com/watch?v=xxxxxxxxxxx", "change"); await wait(2500);` then read the flag.
Expected: a `youtube:xxxxxxxxxxx` entry titled "YouTube video", `infoFound: false`, `thumb` `https://i.ytimg.com/vi/xxxxxxxxxxx/mqdefault.jpg`. Remove it: `await game.user.setFlag("oneshot-video", "history", game.user.getFlag("oneshot-video", "history").filter(e => !e.key.endsWith("xxxxxxxxxxx")))`.

- [ ] **Step 8: Import of the remembered link**

`await game.user.unsetFlag("oneshot-video", "history"); await game.user.setFlag("oneshot-video", "draftUrl", "https://vimeo.com/76979871");` → Ctrl+F5 → read the flag. Expected: one `vimeo:76979871` entry. Then `await game.user.setFlag("oneshot-video", "history", [])` → Ctrl+F5 → Expected: still `[]` (an emptied history isn't refilled).

- [ ] **Step 9: Commit**

```bash
git add scripts/oneshot-video.js
git commit -m "Save the videos a GM shows, pastes or picks to their history"
```

---

### Task 3: The History panel

**Files:**
- Modify: `templates/player.hbs` (clock button in the GM controls, between the folder button and **Show players**)
- Modify: `styles/oneshot-video.css` (controls grid gets a fifth column; panel styles)
- Modify: `scripts/oneshot-video.js` (`OneShotVideoApp`: `_onFirstRender`, `_onPosition`, `refreshHistory`, panel helpers; `_bindEvents`; `browseFiles`; an `updateUser` hook)

**Interfaces:**
- Consumes: Task 1 exports; Task 2's `getHistory()`, `saveHistory()`, `recordVideo()`; existing `sourceFromUrl()`, `saveDraftUrl()`.
- Produces:
  - Clock button: `<button type="button" data-action="history" title="History" aria-expanded="false"><i class="fas fa-clock-rotate-left"></i></button>`. Class `is-on` while open.
  - Panel DOM (built in JS for GMs in `_onFirstRender`, appended to `this.element`, i.e. the `.application`, outside `.window-content`): a dock `.oneshot-video__history-dock` (absolute, below the window header to the window's bottom, 272 px wide, `overflow: hidden`, `pointer-events: none` while closed) holding `<aside class="oneshot-video__history" aria-label="History">` with a header (`History`, count, close ✕), a `<ul>` list, an empty message and a footer (Clear history / confirm). Each entry is `<li data-key>` holding a main `<button>` (thumbnail `<img loading="lazy">` or icon tile, title, meta: source icon + `formatUsedDate`, "In the box" tag) and a remove `<button>` (✕, title "Remove from history").
  - Dock classes: `is-open`, `is-left`; overlap applied as an inline `left`/`right` offset of `calc(100% - <overlap>px)` instead of `100%`.
  - `OneShotVideoApp#toggleHistory(open?: boolean)`, `#refreshHistory()` (rebuilds the `<ul>` and counts from `getHistory()`, then `#markInBox()`), `#markInBox()` (toggles the in-box class on the row whose key matches `historyKey(sourceFromUrl(box.value))`), `#placeHistory()` (applies `panelPlacement(this.position, window.innerWidth)`).

- [ ] **Step 1: Write down the failing check**

`document.querySelector('#oneshot-video-app [data-action="history"]')` → Expected now: `null`.

- [ ] **Step 2: Template and CSS**

Clock button in `player.hbs`. CSS: `.oneshot-video__gm-controls` grid becomes `auto minmax(0, 1fr) auto auto auto`; `#oneshot-video-app { overflow: visible; }`; dock, panel, rows, footer, confirm, empty state, in-box marker, hover/focus-visible ✕, slide transitions (right: panel `translateX(-100%)` → `0`; left: `translateX(100%)` → `0`), `#oneshot-video-app.minimized .oneshot-video__history-dock { display: none; }`, reduced-motion rule. Port the look from the approved prototype `.superpowers/brainstorm/908-1796444742/content/history-panel-v2.html` (colours already match this stylesheet); use `--header-height` for the dock's top.

- [ ] **Step 3: Build the panel and wire it up**

- `_onFirstRender` (GM only): build the dock once per open window (it starts closed), `refreshHistory()`.
- `_bindEvents`: clock button → `toggleHistory()`; link box `input`/`change`/`paste` and the browse callback → `markInBox()`.
- Panel events (delegated on the dock): main button → put `entry.url` in the box, `saveDraftUrl(entry.url)`, flash the box (brief background change), `markInBox()`; the list order doesn't change. ✕ → `saveHistory(removeFromHistory(getHistory(), key))`, fold the row (~200 ms), then `refreshHistory()`. Clear history → show "Clear all N videos?"; Clear → `saveHistory([])`, `refreshHistory()`; Cancel or closing the panel → back to the button. Close ✕ → `toggleHistory(false)`.
- `toggleHistory(true)` calls `placeHistory()` before adding `is-open`; sets `aria-expanded` and `is-on` on the clock button.
- `_onPosition(position)`: when the panel is open, `placeHistory()`.
- `Hooks.on("updateUser", (user, changes) => …)`: when `user.isSelf` and `changes.flags?.[MODULE_ID]` has `history` (or `-=history`), `app?.refreshHistory?.()`.

- [ ] **Step 4: Check the button and panel**

`node --check scripts/oneshot-video.js`, then Ctrl+F5. With a few entries in the history (Task 2 left some; add more with `recordVideo` via the box), open the window and run:

```js
const root = document.getElementById("oneshot-video-app");
root.querySelector('[data-action="history"]').click();
await new Promise(r => setTimeout(r, 400));
const dock = root.querySelector(".oneshot-video__history-dock");
({ open: dock.classList.contains("is-open"), rows: dock.querySelectorAll("li[data-key]").length, count: dock.querySelector("header")?.textContent });
```

Expected: open true, rows equal to the flag's length, count "N videos". Take a screenshot: panel beside the window's right edge, matching the prototype.

- [ ] **Step 5: Click, remove, clear**

Click a row's main button → the box holds that entry's `url`, `game.user.getFlag("oneshot-video","draftUrl")` equals it, that row has the in-box marker, and the keys' order in the flag is unchanged. Click a ✕ → flag length −1. Clear history → confirm text "Clear all N videos?"; Cancel → flag unchanged; Clear → flag `[]`, panel shows "Videos you show or paste will appear here." and no Clear bar.

- [ ] **Step 6: Players**

In a second tab signed in as a player (`http://localhost:30000/join`, Player5), with the GM showing a video: `document.querySelector('#oneshot-video-app [data-action="history"], .oneshot-video__history-dock')` → Expected: `null`. Close the player tab and sign the pane back in as Claude.

- [ ] **Step 7: A title with markup (Review Focus 1)**

```js
const list = game.user.getFlag("oneshot-video", "history") ?? [];
await game.user.setFlag("oneshot-video", "history", [{ key: "file:x.mp4", url: "x.mp4", provider: "file", title: '<img src=x onerror="window.__pwned=1"> & Co', thumb: "", usedAt: Date.now(), infoFound: true }, ...list]);
await new Promise(r => setTimeout(r, 300));
[document.querySelector('.oneshot-video__history li[data-key="file:x.mp4"]')?.textContent.includes("<img src=x"), window.__pwned];
```

Expected: `[true, undefined]`. Remove the entry afterwards.

- [ ] **Step 8: Another tab of the same GM (Review Focus 2)**

With the panel open, `await game.user.setFlag("oneshot-video", "history", [])` from the console (the same path another client's write takes through `updateUser`). Expected: the open panel switches to the empty message without a reload.

- [ ] **Step 9: Placement (Review Focus 4)**

With the panel open: `app.setPosition({ left: window.innerWidth - 740, width: 720 })` → panel on the left, `is-left`. `app.setPosition({ left: 0, width: window.innerWidth })` → panel fully on screen (`getBoundingClientRect()` inside `0…innerWidth`), overlapping the window. `app.setPosition({ left: 100, width: 720 })` → back on the right. Minimize → dock not displayed; restore. With a video showing, fullscreen → no panel visible. Screenshot each.

- [ ] **Step 10: Commit**

```bash
git add templates/player.hbs styles/oneshot-video.css scripts/oneshot-video.js
git commit -m "Add the History panel beside the OneShot window"
```

---

### Task 4: README, live run-through, handoff

**Files:**
- Modify: `README.md` ("Using it (GM)" and "Good to know")
- Modify: `HANDOFF.md` (not committed)

- [ ] **Step 1: README**

Under "Using it (GM)", after the controls list, a short **History** paragraph: the clock button opens it; videos you show, paste or pick are saved there with their title; click one to put its link back in the box (it doesn't show it to players); ✕ removes one, **Clear history** clears them all; it keeps your last 50 videos; only you see it. Under "Good to know": "When you add a YouTube or Vimeo video to your history, its title and thumbnail are fetched from YouTube or Vimeo."

- [ ] **Step 2: Live run-through as a GM would use it**

With a player tab open: paste a YouTube link, Show players, Close video; open History → it's at the top with its title and thumbnail; pick an older entry, Show players → the player gets it and it moves to the top; Close video. Reload → the history is still there. Expected: all as described; record anything off.

- [ ] **Step 3: Full checks**

Run: `npm test` → all pass. Run: `node --check scripts/oneshot-video.js` → no output. Run: `git status --short` → only `README.md` modified (HANDOFF.md ignored).

- [ ] **Step 4: Update `HANDOFF.md`**

Add: the history feature (flag `history`, `scripts/history.js`, `npm test`), the panel living outside `.window-content` with `overflow: visible` on our window, Drive titles unavailable without a key, and anything Step 2 found.

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "Describe the History panel in the README"
```
