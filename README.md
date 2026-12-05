# Cutscene

Show one video to everyone at the table, in sync. The GM pastes a link, clicks **Show players**, and every player's screen opens the same video at the same spot. When the GM plays, pauses, or restarts, everyone follows.

Built for cutscenes, opening crawls, and recap videos. No playlists, no searching, no music player: just one video, shown well.

> **Formerly OneShot Video.** The **Update** button can't move you from OneShot Video to Cutscene. Uninstall OneShot Video, install Cutscene from the link below, and enable it in your world.

**Foundry VTT version 14** is required.

Cutscene was created with the assistance of AI (Anthropic's Claude) and tested in live Foundry game sessions.

## Installing

In Foundry's **Setup** screen, go to **Add-on Modules**, then **Install Module**, and paste this into **Manifest URL**:

```
https://github.com/greggevans72/cutscene/releases/latest/download/module.json
```

Then enable **Cutscene** in your world under **Game Settings**, then **Manage Modules**.

## Features

- **Synced playback** for YouTube, Vimeo, Google Drive, and direct video links. Players who fall behind or reload are caught up automatically.
- **Countdown:** a big 3, 2, 1 on everyone's screen; synced videos start together on "Go!".
- **Captions off by default,** with a **CC** button to turn them on for everyone.
- **Works for players joining by IP address.** YouTube normally refuses to play on a Foundry page opened as `http://123.45.67.89:30000`; Cutscene handles this for you.
- **Click to start:** if a player's browser blocks the video from starting with sound, they get a big button to start it at the GM's position.
- **Close video** closes the window for everyone.
- Players can resize the window and go fullscreen.

## Works for players who join by IP address

Many home games are hosted from an IP address, such as `http://123.45.67.89:30000`, and that's how remote players connect. YouTube refuses to play embedded videos on a page opened this way and shows **error 150** ("This video is unavailable"). Most YouTube modules fail here.

Cutscene handles it automatically. For players on an IP address, YouTube is loaded through a small relay page hosted on GitHub Pages:
`https://greggevans72.github.io/cutscene/relay/youtube.html`

Players who join with a web address name, such as `http://mygame.example.com:30000` or `http://localhost:30000`, use YouTube directly, as usual. You don't have to set anything up. If you'd rather host the relay yourself, copy [`relay/youtube.html`](relay/youtube.html) to any web host and enter its address in **Game Settings**, then **Configure Settings**, then **Cutscene**, then **YouTube relay page**. Type `off` there to turn the relay off.

## Using it (GM)

1. Click the **film icon** in the **Token** controls on the left to open the Cutscene window.
2. Paste a video link into **Video link**, or click the **folder** button to pick a video file from Foundry's file browser. The box remembers the link, even after you close the window or the game, so you can paste it ahead of time and show it when you're ready. Only you see it.
3. Click **Show players**. The video opens on every player's screen, paused at the start.
4. Use the controls:
   - **Play / Pause:** everyone plays or pauses together.
   - **Restart:** everyone goes back to the beginning.
   - **Countdown:** shows 3, 2, 1 to everyone, then starts the video.
   - **CC:** turns captions on or off for everyone, for YouTube and Vimeo videos that have them. Captions start off for every video.
   - **Close video:** ends the video and closes the window for everyone. The link stays in your box.
   - **Fullscreen:** the button at the far right.

### History

Click the **clock** button next to the folder button to open your History beside the window. Every video you show, paste, or pick with the folder button is saved there, with its title and thumbnail for YouTube and Vimeo. The video your players are watching is marked **Now playing** (or **Paused**) with a green bar. Click one to preview it in your own window, paused at the start: a red banner says players don't see it, and nothing changes for the table. **Play preview** lets you watch some of it, **Back to the table's video** returns to what the table is watching, and **Show players** shows it to everyone. The **✕** on a video removes it, and **Clear history** clears them all. It keeps your last 50 videos, and only you see it.

Players don't need to do anything. The window opens for them on its own. If their browser blocks the video, they'll see **Click to start the video**.

## Which videos work

| Source | Synced | What you need to do |
| --- | --- | --- |
| **YouTube** (public or unlisted) | Yes | The video must allow embedding: in YouTube Studio, open the video and check **Show more**, then **License**, then **Allow embedding**. Age-restricted videos and videos with copyright claims on their music can't be embedded. |
| **Vimeo** (public) | Yes | Public videos work as they are. Vimeo's unlisted/private sharing needs a paid Vimeo plan. |
| **Google Drive** | Yes, usually | Share the file as **Anyone with the link**. MP4 works best. If a player's browser can't stream it directly, that player gets Google's own viewer instead (not synced); use **Countdown** so everyone presses play together. |
| **Video file links**, such as cloud storage (Backblaze B2, Amazon S3, Cloudflare R2) or your own website | Yes | The link must open the video file itself, and the file must be public. MP4 (H.264/AAC) or WebM. |
| **Files in Foundry** (the folder button) | Yes | Upload the video to Foundry's files first. Players download it from your Foundry server, so your upload speed matters. |

### Tip: make MP4 files stream well

If you host MP4 files yourself, on a website or in cloud storage, make them "faststart". This moves the file's index to the front so playback starts and catches up faster. With [ffmpeg](https://ffmpeg.org/) it takes a second and doesn't change the quality:

```
ffmpeg -i input.mp4 -c copy -movflags +faststart output.mp4
```

## Troubleshooting

- **YouTube error 150 or 101:** embedding is turned off for that video, it's age-restricted, or it has a copyright claim. Check the video in YouTube Studio.
- **"Sign in to confirm you're not a bot":** YouTube sometimes shows this to viewers on a VPN. It isn't caused by the module; switching VPN location usually helps.
- **A player's video doesn't start:** they should click **Click to start the video**. Browsers block videos with sound until you've clicked on the page.
- **A player's video stutters:** usually that player's connection. For your own MP4 files, use faststart (above). Each player's browser console (F12) shows `cutscene |` lines when the module corrects drift or recovers a stalled video.
- **Google Drive shows Google's viewer instead of syncing:** Drive refused to stream that file directly, which can happen with large or heavily viewed files. Use **Countdown**, or host the file elsewhere.
- **Another YouTube module (such as a YouTube music player) is enabled:** it can interfere. Try with it disabled.

## Good to know

- Sync is close, not frame-perfect: players usually end up within about a second of the GM.
- With more than one GM online, the active GM's video is the one everyone follows.
- When you add a YouTube or Vimeo video to your history, its title and thumbnail are fetched from YouTube or Vimeo. Google Drive videos are listed as "Google Drive video", because Google doesn't share file names without an account key.
- Players watching YouTube or Vimeo load those sites' players, which may set their own cookies. Players joining by IP address also load the relay page from GitHub Pages.

## Reporting problems

Please open an issue at <https://github.com/greggevans72/cutscene/issues>, and include what you pasted, which source it was, and any `cutscene |` lines from the browser console (F12).

## License

Cutscene is released under the [MIT License](LICENSE). You may use, copy, change, and share it freely, as long as the license notice stays with it.
