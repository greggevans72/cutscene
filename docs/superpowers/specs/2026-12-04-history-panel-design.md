# Video history panel — design

Date: 2026-12-04 · Size: project (small) · Builds on: `2026-12-04-remember-link-design.md`

## Intent

The GM reuses videos: an opening theme every session, a recap now and then, a cutscene prepared weeks ago that the party only reaches later. Today the link box remembers one link, and pasting a new one loses the old one. The GM asked for a history he can open from the OneShot window, pick an old video from, and clear.

(The remember-link design listed "history" as a non-goal. That was for that change; the GM has since asked for it, and this design supersedes that line.)

## Goals

- A **History** panel the GM opens with a clock button in the OneShot window. It slides out from behind the window's right edge.
- The history fills itself: every video the GM shows to players, pastes into the box, or picks with the folder button.
- Each entry is recognisable at a glance: title and thumbnail for YouTube and Vimeo, file name for video files, plus a source icon and the date it was last used.
- Clicking an entry puts its link in the box. It never shows anything to players.
- The GM can remove one entry, or clear the whole history after a confirmation.
- The list scrolls when long and keeps the 50 most recent videos.

## Non-goals

- Playlists, queues, "play next", folders, favourites, renaming, reordering by hand.
- Showing a video straight from the history (one click to Show players). Show players stays the only thing that reaches the table.
- History for players. Players never see the clock button or the panel.

## Anti-goals

- Anything that slows down paste-and-Show-players. The panel is optional; the box and its button work exactly as today with the panel closed.
- A list that jumps around under the GM's cursor while he's using it.
- Anything in the history reaching players' screens.

## Approaches considered

For where the panel lives:

1. **Inside the OneShot window's own element, hanging past its right edge (chosen).** Moves, resizes and minimizes with the window for free. Foundry's `.application` has `overflow: hidden` (foundry2.css), so our window (`#oneshot-video-app`) needs `overflow: visible`, with the panel clipped in a strip just past the window's edge so it appears to slide out from behind it.
2. **A separate small Foundry window docked beside it.** Normal Foundry edges and layering, but needs code to follow the main window on every move, resize and minimize, can lag a frame, and can end up in front of or behind the main window independently.

For where it opens (mockups compared in the browser): **beside the window (chosen)** versus sliding in over the video, which covers the video the table may be watching.

Picked by the user: 1, beside the window.

## Design

### What the GM sees (approved mockup)

- **Clock button** (`fa-clock-rotate-left`, title "History") between the folder button and **Show players**. Highlighted (the window's red border colour) while the panel is open. `aria-expanded` reflects the state.
- **Panel**: 272 px wide, the height of the window body, dark like the controls bar. Header: **History**, the count ("23 videos", "1 video", "Empty"), and a ✕ that closes the panel.
- **Entry**: thumbnail 72 × 40 (16:9), title (up to two lines, then cut with an ellipsis), and a meta line with the source icon and the date last used. Entries without a thumbnail show a dark tile with the source icon (Google Drive, video file).
- **"In the box" marker**: the entry whose video matches the box's current link gets a red bar on its left edge, a tinted background, and a small "In the box" tag. It follows the box as the GM types, pastes or picks.
- **Remove**: a ✕ on each entry, shown on hover and keyboard focus. Clicking it removes that entry; the row folds away (about 200 ms).
- **Clear history**: a quiet red-text button at the bottom. Clicking it swaps the bottom bar for "Clear all 23 videos? [Clear] [Cancel]". Clear empties the list. Closing the panel cancels the question. Clearing never touches the box.
- **Empty panel**: "Videos you show or paste will appear here." The Clear history bar is hidden.
- **Animation**: opens by sliding right from behind the window edge in 260 ms (`cubic-bezier(.2,.8,.2,1)`), closes in 180 ms (`cubic-bezier(.4,0,1,1)`). With `prefers-reduced-motion: reduce`, it appears and disappears without sliding. The GM approved this timing in the prototype.
- **Flip side**: when it opens, if there isn't room for 272 px to the right of the window inside the browser window, it opens on the left edge instead (mirror image: slides left from behind the left edge).
- **No room on either side** (picked by the user): it opens on the side with more room and shifts back over the window just far enough to stay fully on screen, covering only that much of the video's edge. It always stays fully visible; it never runs off screen and never moves the window.
- **Minimized window or fullscreen video**: the panel is hidden; it is not part of the fullscreen element.
- The prototype the GM approved is `.superpowers/brainstorm/908-1796444742/content/history-panel-v2.html` (git-ignored, local only). Its CSS is a good starting point; colours match `styles/oneshot-video.css`.

### Behaviour

- **Opening**: the panel starts closed each time the window opens. Within one open window it stays as the GM left it, across video changes.
- **Clicking an entry** (or Enter on a focused entry): its link goes into the box, the box's text is saved as the remembered link (`saveDraftUrl`, as Browse does), and the box briefly flashes to show it changed. The panel stays open. The entry's position and date do **not** change: the list only reorders when a video is shown or a new link is pasted, so it never jumps under the cursor.
- **What adds or refreshes an entry**:
  - **Show players**, and Play with no video loaded (which shows the box's link): the shown video moves to the top with today's date.
  - **Pasting** a link into the box, and **picking** a file with the folder button: added or moved to the top. Typing character by character does not add anything until the box is committed (`change`: Enter or leaving the box). This keeps half-typed links out.
  - Only links `sourceFromUrl()` accepts as playable are added. Unrecognised text and OneDrive links are not.
- **One entry per video**: entries are keyed by the video's identity, not the exact link text, so `youtu.be/ID`, `youtube.com/watch?v=ID&t=30` and `youtube.com/shorts/ID` are one entry. Keys: YouTube video ID, Vimeo numeric ID, Google Drive file ID, otherwise the link itself (Foundry file path or web address). When an existing entry is refreshed, its stored link becomes the latest one used.
- **Limit**: 50 entries; the oldest drop off.
- **Dates**: "Today", "Yesterday", then "Nov 27" within the current year, "Nov 27, 2025" for earlier years. Local time of the GM's browser.
- **First use after upgrading**: if the history flag has never been set and there is a remembered link that `sourceFromUrl()` accepts, it becomes the first entry. (Builder's call: only when the flag is unset, not merely empty, so Clear history doesn't bring the remembered link back.)
- **Other GMs**: a video shown by another GM doesn't enter your history; only your own actions add entries. (Builder's call.)
- **Updating the panel**: entries are added, removed and re-marked in place. Never re-render the window to update the list: a render rebuilds the video player. (Builder's call.)

### Titles and thumbnails

- Looked up once, when a video is first added, and stored with the entry. Not looked up again on each render.
  - YouTube: `https://www.youtube.com/oembed?format=json&url=<link>` → `title`, `thumbnail_url`. Tested 2026-12-04 from a browser page: works without a key, sends CORS headers.
  - Vimeo: `https://vimeo.com/api/oembed.json?url=<link>` → `title`, `thumbnail_url`. Same test, same result.
  - Google Drive: no title without an API key. Label "Google Drive video", Drive icon tile.
  - Video files and Foundry files: the file name from the path, decoded (`dragon-reveal.webm`, `Harbor flyover.mp4`).
- The entry appears straight away with a fallback label ("YouTube video", "Vimeo video") and fills in its title and thumbnail when the lookup finishes. If the lookup fails (offline, private or deleted video), it keeps the fallback and tries again the next time that video is added or refreshed.
- YouTube thumbnails can also be built from the ID (`https://i.ytimg.com/vi/<ID>/mqdefault.jpg`) if oEmbed fails; the builder may use that as the thumbnail fallback.

### Storage

- A second flag on the GM's own user, beside `draftUrl`: `flags.oneshot-video.history`, an array, newest first, of `{ key, url, provider, title, thumb, usedAt }` (`usedAt` in epoch ms). Only GMs write it. Each GM has his own history.
- Like the remembered link, it follows the GM across computers, players' screens never show it, but it is part of the user data every connected browser receives.
- Written as a whole array on each change (Foundry replaces arrays in `setFlag`).

### README

Add a short **History** paragraph under "Using it (GM)": the clock button, what gets saved, click to put a link in the box, ✕ and Clear history, 50 videos, only you see it. Mention under "Good to know" that YouTube and Vimeo titles and thumbnails are fetched from those sites when a video is added to the history.

## Left to the builder

- Exact markup and where the panel element sits in `player.hbs` (it must be outside `.oneshot-video`, the fullscreen element).
- How the flip-side check reads the window's position, and whether it re-checks when the window is moved or resized while the panel is open.
- Escape key behaviour inside the panel (Foundry uses Escape to close windows).
- Focus handling when the panel opens (focus the list or leave focus on the clock button).
- Whether thumbnail images are lazy-loaded.

## Testing

Needs the live Foundry server (`http://localhost:30000/game`, world `dq-test`), signed in as the GM user "Claude", plus one player tab.

- Clock button opens and closes the panel with the slide; reduced motion makes it instant.
- Window near the right edge of the screen: the panel opens on the left.
- Show players with a YouTube link: entry at the top with title and thumbnail. Same for Vimeo, a Drive link ("Google Drive video"), a video file link and a Foundry file (file names).
- Paste the same YouTube video as `youtu.be/…` and as `watch?v=…&t=30`: still one entry, moved to the top.
- Typing a link by hand adds nothing until Enter or leaving the box. Garbage text and OneDrive links add nothing.
- Click an entry: link in the box, red bar moves, list order unchanged; reopen the window and the box still has it.
- ✕ removes one; Clear history asks, then empties; Cancel and closing the panel back out.
- 51st video drops the oldest.
- Reload, and sign in on a second browser as the same GM: history is there. The player tab never shows the clock button or panel.
- Offline or private YouTube video: entry shows "YouTube video" and still works.
- Minimize the window, fullscreen a video: no stray panel.
