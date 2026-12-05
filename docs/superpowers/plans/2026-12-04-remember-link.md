# Remember the GM's Link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The GM's link box remembers what was typed, pasted or browsed (per GM user, across restarts and computers), and a video left playing at world shutdown comes back paused instead of auto-playing for everyone.

**Architecture:** The draft link is a user flag (`flags.oneshot-video.draftUrl`) read when the window renders and written from the link box's events. The stale-state fix is a normalisation in `getState()`, which every client already uses: a `playing` state whose timestamp the existing elapsed-time check rejects is reported as paused. The active GM writes that paused state back at `ready`.

**Tech Stack:** Foundry VTT 14 module, plain browser JavaScript (`scripts/oneshot-video.js`, ApplicationV2 + Handlebars). There is no automated test suite or build step.

**Spec:** `docs/superpowers/specs/2026-12-04-remember-link-design.md`

## Global Constraints

- `module.json` stays on Foundry VTT 14 compatibility; no version bump in this plan (releasing is separate).
- One video at a time: no history, list, playlist, presets or Clear button.
- Paste a link → **Show players** must work exactly as today; nothing new in between.
- Only GMs read or write the draft; players' windows never show it.
- Storage key: `game.user` flag, scope `"oneshot-video"` (`MODULE_ID`), key `"draftUrl"`. Empty box → flag unset.
- Debounce for saving while typing: 500 ms.
- Stale threshold is the existing one in `_elapsed()`: elapsed `< -5 s` or `> 6 h` (`6 * 3600` s), or not finite.
- Work on branch `remember-link`, not `main`. `HANDOFF.md` is git-ignored: edit it, never `git add` it.

## How to test (no test suite)

Every check runs in the browser pane against the local Foundry server, `http://localhost:30000/game` (world `dq-test` is running). The user signs in as GM in the pane; never type a password yourself. After each code change, reload the page with Ctrl+F5 so Foundry serves the new script. Run the checks with the browser's JavaScript tool in the page context. Helpers available there: `game`, `foundry`, `game.modules.get("oneshot-video").api.open()`.

To read the link box: `document.querySelector('#oneshot-video-app [name="url"]')?.value`.

## Review Focus

1. **Typing then immediately closing the window or reloading** (inside the 500 ms debounce): the last text should still be saved. Task 1 saves on `change` and when the window closes, and checks that.
2. **Disabling the module or upgrading from 0.2.0 with a video showing:** no draft flag yet. The box should show the current video's link as before. Task 1 checks that.
3. **A co-GM or a second GM tab:** each GM user has their own draft, and one GM typing must not change what another GM's box shows. Covered by storing on `game.user` (no cross-user reads). The live session in Task 3 checks that a player never sees the GM's link.
4. **A client running an old cached copy of the script** (clock mismatch): after Task 2 its rejected timestamp makes it show paused instead of playing from the saved time. That's acceptable (it was already logging "Have everyone reload"), but the live test should note it if it's seen.
5. **A world shutdown shorter than 6 h with the server clock still trusted:** `_elapsed()` accepts the timestamp, so the video still resumes, jumped ahead by the gap, and plays for everyone. The design accepts this; Task 3 records it in `HANDOFF.md` under Known limitations so it isn't mistaken for a regression.

---

### Task 1: Remember the draft link

**Files:**
- Modify: `scripts/oneshot-video.js` (module-level helpers near `getState()` ~line 89; `_prepareContext` ~220; `_onClose` ~240; `_bindEvents` ~362; `browseFiles` ~377; `showVideo` ~574)
- Modify: `README.md` ("Using it (GM)", ~line 40-46)

**Interfaces:**
- Consumes: `MODULE_ID`, `getState()`, `extractUrl()` (existing).
- Produces:
  - `getDraftUrl(): string`: the current user's saved draft, `""` if none or not a GM.
  - `saveDraftUrl(text: string): Promise<void>`: trims `text`; does nothing for non-GMs or when it equals `getDraftUrl()`; unsets the flag for `""`, otherwise sets it.
  - `OneShotVideoApp#_saveDraftSoon`: a `foundry.utils.debounce(text => saveDraftUrl(text), 500)` created in the constructor.

- [ ] **Step 1: Create the branch**

Run: `git switch -c remember-link`
Expected: `Switched to a new branch 'remember-link'`

- [ ] **Step 2: Write down the failing checks (current behaviour)**

With the GM signed in at `http://localhost:30000/game`, run in the page:

```js
const app = game.modules.get("oneshot-video").api.open();
await new Promise(r => setTimeout(r, 500));
const box = document.querySelector('#oneshot-video-app [name="url"]');
box.value = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
box.dispatchEvent(new Event("input", { bubbles: true }));
await new Promise(r => setTimeout(r, 800));
game.user.getFlag("oneshot-video", "draftUrl");
```

Expected now: `undefined` (fails: nothing is saved).

- [ ] **Step 3: Add `getDraftUrl()` and `saveDraftUrl(text)` beside `getState()`**

Use `game.user.getFlag(MODULE_ID, "draftUrl")`, `game.user.setFlag(...)` and `game.user.unsetFlag(...)`. Non-GMs: `getDraftUrl()` returns `""` and `saveDraftUrl()` returns without writing.

- [ ] **Step 4: Fill the box from the draft**

In `_prepareContext`, set `videoUrl` to `game.user.isGM ? (getDraftUrl() || state.videoUrl) : ""`. The template already renders `value="{{videoUrl}}"`; leave `templates/player.hbs` unchanged.

- [ ] **Step 5: Save from the box, Browse, Show players and window close**

- Constructor: `this._saveDraftSoon = foundry.utils.debounce(text => saveDraftUrl(text), 500);`
- `_bindEvents`: on the `[name="url"]` input, `input` → `this._saveDraftSoon(input.value)`; `change` → `saveDraftUrl(input.value)`.
- `browseFiles` callback: after setting `input.value = path`, call `saveDraftUrl(path)`.
- `showVideo(url, playing)`: after a successful `setSharedState`, call `saveDraftUrl(String(url ?? ""))`. Don't save on the OneDrive or unrecognised-link early returns (the typing handlers already saved the text).
- `_onClose`: before the existing teardown, read `this.element?.querySelector('[name="url"]')?.value` and, if it's a string, call `saveDraftUrl(value)` (covers closing inside the debounce).

- [ ] **Step 6: Reload (Ctrl+F5) and run the checks**

Re-run the Step 2 snippet. Expected: `"https://www.youtube.com/watch?v=dQw4w9WgXcQ"`.

Then:

```js
// Survives closing and reopening the window
game.modules.get("oneshot-video").api.open().close();
await new Promise(r => setTimeout(r, 300));
game.modules.get("oneshot-video").api.open();
await new Promise(r => setTimeout(r, 500));
document.querySelector('#oneshot-video-app [name="url"]').value;
```
Expected: the same YouTube link.

```js
// Type then close immediately (inside the debounce)
const box = document.querySelector('#oneshot-video-app [name="url"]');
box.value = "https://vimeo.com/76979871";
box.dispatchEvent(new Event("input", { bubbles: true }));
game.modules.get("oneshot-video").api.open().close();
await new Promise(r => setTimeout(r, 300));
game.user.getFlag("oneshot-video", "draftUrl");
```
Expected: `"https://vimeo.com/76979871"`.

```js
// Emptying the box unsets the flag
game.modules.get("oneshot-video").api.open();
await new Promise(r => setTimeout(r, 500));
const b = document.querySelector('#oneshot-video-app [name="url"]');
b.value = ""; b.dispatchEvent(new Event("change", { bubbles: true }));
await new Promise(r => setTimeout(r, 300));
game.user.getFlag("oneshot-video", "draftUrl");
```
Expected: `undefined`.

Fallback for 0.2.0 worlds: with the flag unset and a video showing (`await game.settings.set("oneshot-video","state",{provider:"youtube",source:"dQw4w9WgXcQ",embedUrl:"",videoUrl:"https://youtu.be/dQw4w9WgXcQ",time:0,playing:false,updatedAt:game.time.serverTime})`), close and reopen the window. Expected box value: `"https://youtu.be/dQw4w9WgXcQ"`. Then **Close video** (`document.querySelector('#oneshot-video-app [data-action="stop"]').click()`) and reopen. Expected: still `"https://youtu.be/dQw4w9WgXcQ"`, because closing the window saved the box's text as the draft.

Type a different link, click **Show players**, then **Close video**, and reopen. Expected: the typed link is in the box.

Also reload the page (F5) after typing a link. Expected: the link is in the box after reopening.

Players can't be checked from the GM's tab: `getDraftUrl()` returning `""` for non-GMs is covered by the live test in Task 3.

- [ ] **Step 7: Update README "Using it (GM)"**

After step 2 of the list, add one sentence: the link box remembers the last link you entered (even after you close the window or the game), so you can paste it ahead of time and show it when you're ready; only you see it. Change the **Close video** bullet to say the link stays in the box.

- [ ] **Step 8: Commit**

```bash
git add scripts/oneshot-video.js README.md
git commit -m "Remember the GM's link between sessions"
```

---

### Task 2: A video left playing at shutdown comes back paused

**Files:**
- Modify: `scripts/oneshot-video.js` (`getState()` ~89; `_elapsed()` ~701; `ready` hook ~851)

**Interfaces:**
- Consumes: `now()`, `MODULE_ID`, `blankState()`.
- Produces:
  - `elapsedSince(updatedAt: number): number | null`: module-level; seconds since `updatedAt` on the server clock, clamped to ≥ 0, or `null` if not finite, `< -5` or `> 6 * 3600`. `_elapsed(state)` becomes `state.playing ? elapsedSince(state.updatedAt) : 0`.
  - `getState()` contract: if the stored state has `playing: true` and `elapsedSince(updatedAt) === null`, it returns `playing: false` (time unchanged).

- [ ] **Step 1: Write the failing check**

With the GM signed in, store a state that looks like it was left playing 7 hours ago, then reload:

```js
await game.settings.set("oneshot-video", "state", {
  provider: "youtube", source: "dQw4w9WgXcQ", embedUrl: "", videoUrl: "https://youtu.be/dQw4w9WgXcQ",
  time: 42, playing: true, updatedAt: game.time.serverTime - 7 * 3600 * 1000
});
```

Reload (F5), wait for the window, then:

```js
game.settings.get("oneshot-video", "state").playing;
```
Expected now: `true`, and the video is playing from 42 s (fails).

- [ ] **Step 2: Add `elapsedSince()` and use it in `_elapsed()`**

Move the arithmetic and the `-5` / `6 * 3600` bounds out of `_elapsed()` into `elapsedSince()`. Keep `_elapsed()`'s doc comment.

- [ ] **Step 3: Normalise in `getState()`**

After the existing migrations, if `saved.playing && elapsedSince(saved.updatedAt) === null`, set `saved.playing = false`. Leave `saved.time` as is.

- [ ] **Step 4: Write the paused state back from the active GM at `ready`**

In the `ready` hook, before `if (getState().source) openPlayer();`: if `game.users.activeGM?.isSelf`, the raw `game.settings.get(MODULE_ID, "state")` has `playing: true`, and `getState().playing` is `false`, then `await game.settings.set(MODULE_ID, "state", { ...getState(), updatedAt: now() })`. Make the hook callback `async`.

- [ ] **Step 5: Reload (Ctrl+F5) and run the checks**

Repeat Step 1 (set the 7-hour-old playing state, then F5). Expected:
- `game.settings.get("oneshot-video","state").playing` → `false`
- `game.settings.get("oneshot-video","state").time` → `42`
- The window is open, paused, and the Play button reads **Play**.

Click **Play**. Expected: it plays from about 42 s and `game.settings.get("oneshot-video","state").playing` → `true`.

Mid-session reload is unaffected: with it playing, F5. Expected after reload: still `playing: true` and the video continues from about where it was.

- [ ] **Step 6: Commit**

```bash
git add scripts/oneshot-video.js
git commit -m "Bring a video left playing at shutdown back paused"
```

---

### Task 3: Live session check and handoff

**Files:**
- Modify: `HANDOFF.md` (git-ignored: edit, don't commit)

- [ ] **Step 1: The user runs the live GM + player session**

Hand the user this checklist (from the spec) and record each result:
- Paste a link, close the window, reopen: the link is still there.
- Paste a link, reload Foundry: the link is still there. Sign in as the same GM in another browser: the link is there.
- **Show players**, then **Close video**: players' windows close and the GM's box keeps the link.
- The player never sees the GM's link (window not opened, and no link in their box when they open it).
- Play a video, shut the world down from Setup, relaunch: the window comes back paused at the last saved spot for GM and players, and **Play** resumes in sync.
- F5 mid-video on the GM and on a player: playback continues as before.

Expected: all pass. Any failure goes back to Task 1 or 2 before continuing.

- [ ] **Step 2: Update `HANDOFF.md`**

- "How it works": add the draft link (user flag `draftUrl`, fills the box, saved on input/change/Browse/Show players/close).
- "Design notes": add the stale-state rule (`getState()` reports a playing state with a rejected timestamp as paused; the active GM writes it back at `ready`).
- "Known limitations": a shutdown shorter than 6 h with a trusted clock still resumes jumped ahead.
- "Suggested next steps": note the live-test results and that 0.2.1 is ready to release when the user wants.

- [ ] **Step 3: Report**

Tell the user the branch (`remember-link`), the two commits, and the live-test results. Merging, version bump and release are the user's call.
