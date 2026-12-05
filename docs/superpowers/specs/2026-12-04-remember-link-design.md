# Remember the GM's link — design

Date: 2026-12-04 · Size: small change

## Intent

The GM wants to paste a video link while preparing and find it still in the link box later, after closing the window or quitting the game, without having to show it to players first. Today the link only survives if the GM clicks **Show players** (which shows it to everyone), and **Close video** erases it.

The GM normally has one video ready at a time, so this is one remembered link, not a list.

## Goals

- The link box remembers what the GM types, pastes, or picks with **Browse**, as soon as it changes.
- The remembered link comes back whenever the GM opens OneShot Video, including after a world restart or on a different computer.
- **Close video** takes the video off players' screens but leaves the link in the box.
- A video that was playing when the world shut down does not start playing by itself for everyone at the next launch.

## Non-goals

- History, multiple saved links, playlists, presets. The design notes rule out playlists and presets, and the GM keeps one video ready at a time.
- A "Clear" button. Deleting the text in the box clears it.

## Anti-goals

- Anything that gets between pasting a link and clicking **Show players**. Playlist modules the GM tried forced their list into the workflow; this must not.
- A saved link that players can see, or that opens anything on their side.

## Approaches considered

1. **On the GM's Foundry user (chosen).** Stored as a user flag (`flags.oneshot-video.draftUrl`). It follows the GM across computers and browsers, and players' screens never show it. Players' browsers do receive user data, so the link could be found in the browser console. Each GM has their own box.
2. **In the browser only** (client setting). This is the most private, but a different computer or browser, or clearing site data, loses the link.
3. **With the world, shared by all GMs** (world setting). Every connected player's browser receives the link as soon as it is pasted, which gives away more for no benefit with one GM.

Picked by the user: 1.

## Design

- **Storage:** `game.user.setFlag("oneshot-video", "draftUrl", text)`. Only GMs write it. An empty box unsets the flag.
- **Saving:** save the box's text on `input`, debounced about 500 ms, and on `change`, skipping the write if the text hasn't changed. **Browse** saves the path it puts in the box. **Show players** and **Play** save the link they show.
- **Filling the box:** when the window renders for a GM, the box shows the draft flag. If there is no draft yet (first use after upgrading), it falls back to the current shared video's link (`state.videoUrl`), as it does today.
- **Close video:** unchanged for players: it clears the shared state and closes everyone's window. The GM's box is not cleared because it reads the draft, not the shared state.
- **Stale "playing" state at launch:** the saved shared state keeps `playing: true` across a world shutdown. At the next launch `_elapsed()` either finds the timestamp untrustworthy (more than 6 h old, or written before a server restart) and resumes from the last saved time, or adds the hours that passed. Either way the video starts by itself for everyone who logs in. Fix: a playing state whose timestamp `_elapsed()` rejects is treated as paused at `state.time` on every client. When the active GM's client loads and finds one, it writes that paused state back, so the GM's next Play starts from there. A page reload mid-session has a fresh timestamp and is unaffected.

## Left to the builder

- Exact debounce time, and whether to also save on window close.
- Where the stale-state check sits (in `getState()`, or in the `ready` hook plus `_elapsed()`), as long as players never auto-play a stale state.

## Testing

Needs a live GM + player session, because the stale-state fix touches sync. Check:
- paste, close the window, reopen: link still there;
- paste, reload Foundry: link still there; log in as the same GM on another browser: link there;
- Show players, Close video: players' windows close and the GM's box keeps the link;
- the player never sees the GM's draft;
- play a video, shut the world down, relaunch: the window comes back paused at the last saved spot for GM and players, and Play resumes in sync;
- F5 mid-video on GM and on a player: playback continues as before.
