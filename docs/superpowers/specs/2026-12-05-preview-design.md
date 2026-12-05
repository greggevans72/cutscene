# GM preview from the History — design

Date: 2026-12-05 · Size: project (small) · Builds on: `2026-12-04-history-panel-design.md` (branch `history-panel`, not yet merged)

## Intent

Clicking a video in the History only puts its link in the box, and nothing on screen changes. The GM read that as "I have to close the current video before I can play another one", which isn't true (Show players switches straight away) but shows the panel gives no feedback. The GM wants clicking a history video to load it into **their own** video area, paused, so they can see it's the right one, without the table seeing anything until they click **Show players**.

## Goals

- Clicking a history video loads it into the GM's video area, paused at the start, and puts its link in the box. Players see nothing.
- It is unmistakable that the GM is looking at a preview, not what the table sees.
- The GM can watch some of the preview (Play preview, Pause preview, Restart preview) without affecting the table.
- The GM can go back to the table's video, at the table's current position.
- **Show players** (the bottom button) shows the box's link to the table, as today, and ends the preview.
- Players stay in step with the table's video while the GM previews.

## Non-goals

- Previewing a link pasted or typed into the box. Paste-and-Show-players stays exactly as it is.
- Watching the table's video and a preview at the same time.
- Previewing for players, or a "show players from here" button in the banner (the bottom Show players is the one way to reach the table).

## Anti-goals

- The table ever seeing or hearing a preview, or its video pausing, jumping or restarting because the GM previews.
- The GM believing the table sees the preview (or the reverse).
- Any control that reads the same in preview as it does for the table but does something different.

## Approaches considered

1. **Swap the GM's one player over to the preview (chosen).** The existing player code (YouTube, relay YouTube, Vimeo, HTML5 video, Drive fallback) loads the preview like any state. While previewing, the GM's window stops reporting its position and players follow the shared clock (how sync worked before position reports; normally within about a second). **Back** reloads the table's video at the table's position (a second or two).
2. **A second, hidden player for the preview.** Players' sync is untouched and Back is instant, but two videos load at once, the table's video plays muted behind, and the player code (the source of most past bugs) is doubled.

Picked by the user: 1.

## Design

### Entering and leaving a preview

- **Enter:** clicking a history entry (its main button, or Enter on it). The link goes into the box and is saved as the remembered link (as today); the GM's video area loads that video paused at 0. The list order doesn't change. Clicking another entry replaces the preview.
- **Clicking the entry of the video the table is already watching** doesn't preview: it puts the link in the box and shows the GM the table's video. If the GM was previewing another video, this works like **Back** (table's video, at the table's position), so the screen never shows one video while the box holds another. (Previewing what the table already sees adds nothing.)
- **Leave by Back to the table's video** (banner button, only when the table has a video): the GM's window shows the table's video at the table's current position, playing or paused as the table is.
- **Leave by Show players:** the box's link is shown to the table (paused at the start, as today); the preview ends because the GM's window now shows the table's video, which is that video.
- **Leave by editing the box** (typing, pasting, folder button): the preview ends and the GM's window returns to the table's video, or to the empty "No video is showing" state if there is none. So the screen never shows one video while the box holds another.
- **Leave by closing the window.** Reopening shows the table's video.
- **The table's video changes during a preview** (another GM acts): the GM stays in the preview. **Back** then goes to the new table video; if the table's video was closed, Back disappears.

### What the GM sees in preview (from the UI review, items 1–8)

- **Banner** across the top of the video area: eye icon, "**Preview:** players don't see this", and, when the table has a video, a **Back to the table's video** button. In a narrow window the button reads **Back to table** and the text may shrink; the text must never run under the button.
- **Red outline** (2 px, the window's red `#b64132`) around the whole video area while previewing.
- **Window title** reads "OneShot Video (preview)" while previewing.
- **Transport labels change:** **Play preview**, **Pause preview**, **Restart preview**. They act on the GM's window only.
- **Close video is hidden** during a preview.
- **Countdown is disabled**, with the tooltip "Countdown starts the video for the table. Show it to players first."
- **History list:** the previewed video's row shows an eye icon and "Previewing" in its meta line (in addition to the in-box marker, which then points at the same row).
- **Show players** gets a steady 2 px outline in the window's red (`#b64132`) while previewing, pointing at the next step without out-shouting the banner (UI review item 7; no soft glow).
- **Clicking the video** in a preview does the same as **Play preview / Pause preview** (UI review item 8). YouTube and Vimeo show a big play button that today does nothing under the click shield; in a preview it works. Outside a preview the shield behaves as today.

### Sync while previewing

- The GM's window doesn't report its position and doesn't drift-correct while previewing. Players follow the shared state's clock; when the GM leaves the preview, reporting resumes.
- Shared-state changes still arrive; the GM's window remembers them for Back instead of applying them.
- A countdown started by another GM: the previewing window shows no 3-2-1 and doesn't play its preview, but if it is the active GM it still saves "playing" to the shared state at Go (and to the copy it keeps for Back), as it does today. Otherwise players would be playing while the shared state says paused, and anyone who reloads would get a paused video. (Builder's call, from the anti-goal that previewing never changes the table's video.)

### Minimum window size (UI review item 4)

At Foundry's 420 × 300 minimum the Play/Restart row is cut off today (an existing problem). Raise the window's minimum height so the controls bar, including the transport row, always fits.

## Left to the builder

- How the preview state is represented (a local state object in the shared-state shape is expected, applied through the existing player code with a "previewing" flag).
- Whether Play preview resumes where the GM paused or uses a local clock.
- Exact banner styling, within the existing window palette.
- What the start prompt ("Click to start the video") does in a preview, if a browser blocks it.

## Testing

Live, as GM "Claude" with Player5:
- No table video: click a history entry → banner without Back, outline, "(preview)" title, paused at 0, Countdown disabled, Close video hidden; Player5 sees nothing.
- Table playing video A: click B → GM previews B, Player5 keeps playing A in step (check position over ~20 s); Play preview plays B only for the GM; Back → A at the table's position, playing.
- Show players from a preview → table switches to B paused; banner gone.
- Edit the box during a preview → back to the table's video (or empty state).
- Click the entry the table is watching → no preview.
- Another GM/state change during preview (simulate by `game.settings.set`) → stays in preview; Back goes to the new state.
- Window at minimum size: transport row visible; banner text not under the button.
- In a preview, clicking the YouTube/Vimeo video plays and pauses the preview; outside a preview, clicking it does nothing (as today). Show players has the red outline only while previewing.
- For each source in a preview: YouTube, Vimeo, a video file link, a Foundry file, Google Drive.
