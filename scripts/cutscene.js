import {
  historyKey, fallbackTitle, addToHistory, removeFromHistory, updateEntryInfo,
  formatUsedDate, panelPlacement, lookupVideoInfo, rowStatus
} from "./history.js";
import { previewStateFor, isTableVideo, togglePreview, restartPreview, transportLabels } from "./preview.js";
import { captionsControl, toggleCaptions } from "./captions.js";

const MODULE_ID = "cutscene";
const SOCKET = `module.${MODULE_ID}`;
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

// Providers played through an HTML5 <video> element (fully synchronized).
const VIDEO_PROVIDERS = new Set(["file", "drive", "dropbox"]);
const SYNC_PROVIDERS = new Set(["youtube", "vimeo", ...VIDEO_PROVIDERS]);
const VIDEO_EXTENSIONS = /\.(mp4|m4v|webm|ogv|ogg|mov)$/i;
const PROVIDER_NAMES = { youtube: "YouTube", vimeo: "Vimeo", drive: "Google Drive", dropbox: "Dropbox", file: "video file" };
// Seconds a client may drift from the shared position before it is corrected.
const DRIFT_LIMIT = 1.5;
// Periodic corrections during playback use a wider margin: each seek makes the player buffer briefly,
// so small differences are cheaper to live with than to fix.
const PERIODIC_DRIFT_LIMIT = 2.5;
const DRIFT_CHECK_MS = 4000;
// "Go" is scheduled this far ahead: the 3-2-1 steps plus a short margin for the message to reach players.
const COUNTDOWN_LEAD_MS = 3600;
const PREVIEW_COUNTDOWN_TOOLTIP = "Countdown starts the video for the table. Show it to players first.";

/** Foundry's server-synchronized clock, so clients with wrong system clocks still agree. */
function now() {
  return game.time?.serverTime ?? Date.now();
}

/**
 * A copy of relay/youtube.html published on a static web host with a real hostname (it can't be served by
 * Foundry: Foundry serves every .html file in its data folders as plain text with scripts blocked).
 * Published with GitHub Pages from the greggevans72/cutscene repository; the world setting
 * "youtubeRelay" can override it.
 */
const DEFAULT_YOUTUBE_RELAY = "https://greggevans72.github.io/cutscene/relay/youtube.html";

/**
 * YouTube refuses embeds on pages opened by a bare IP address (error 150/153), but it only checks the
 * page that directly holds the player. When Foundry is reached by IP, the YouTube player is hosted in
 * the relay page above and driven with postMessage.
 */
function youtubeRelayUrl() {
  const setting = String(game.settings.get(MODULE_ID, "youtubeRelay") ?? "").trim();
  if (setting.toLowerCase() === "off") return "";
  const host = window.location.hostname;
  const isIP = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || host.startsWith("[");
  if (!isIP) return "";
  return setting || DEFAULT_YOUTUBE_RELAY;
}

/** Same interface as the parts of YT.Player the module uses, backed by the relay page. */
class RelayYoutubePlayer {
  constructor(iframe, relayUrl, { onReady, onError, onTimeout }) {
    this.iframe = iframe;
    this.origin = new URL(relayUrl, window.location.href).origin;
    this.state = -1;
    this.time = 0;
    this.reportedAt = performance.now();
    this.ready = false;
    this._listener = event => {
      if (event.source !== iframe.contentWindow || !event.data?.cutsceneRelay) return;
      const data = event.data;
      if (data.type === "ready") { this.ready = true; window.clearTimeout(this._timeout); onReady?.(); }
      else if (data.type === "status") { this.state = data.state; this.time = data.time; this.reportedAt = performance.now(); }
      else if (data.type === "error") onError?.({ data: data.code });
    };
    window.addEventListener("message", this._listener);
    this._timeout = window.setTimeout(() => { if (!this.ready) onTimeout?.(); }, 20000);
  }

  _send(method, ...args) {
    this.iframe.contentWindow?.postMessage({ cutsceneRelay: true, type: "command", method, args }, this.origin);
  }

  getPlayerState() { return this.state; }
  getCurrentTime() { return this.time + (this.state === 1 ? (performance.now() - this.reportedAt) / 1000 : 0); }
  seekTo(seconds, allowSeekAhead) { this.time = seconds; this.reportedAt = performance.now(); this._send("seekTo", seconds, allowSeekAhead); }
  playVideo() { this._send("playVideo"); }
  pauseVideo() { this._send("pauseVideo"); }
  stopVideo() { this._send("pauseVideo"); }
  loadVideoById(options) { this._send("loadVideoById", options); }
  cueVideoById(options) { this._send("cueVideoById", options); }
  /** The relay page turns captions on or off itself, and keeps them that way when YouTube changes them. */
  setCaptions(on) { this._send("setCaptions", on); }
  destroy() { window.clearTimeout(this._timeout); window.removeEventListener("message", this._listener); }
}

let youtubeApi;
let vimeoApi;
let app;

function blankState() {
  return { provider: "", source: "", embedUrl: "", videoUrl: "", time: 0, playing: false, updatedAt: 0 };
}

function getState() {
  const saved = foundry.utils.deepClone(game.settings.get(MODULE_ID, "state") || {});
  // Convert the first iteration's YouTube-only state without losing a current video.
  if (!saved.source && saved.videoId) saved.source = saved.videoId;
  if (!saved.provider && saved.source) saved.provider = "youtube";
  // Convert earlier Drive state, which stored only the file ID and played through an iframe.
  if (saved.provider === "drive" && saved.source && !/^https?:/i.test(saved.source)) Object.assign(saved, driveSource(saved.source, saved.videoUrl));
  // A video left playing when the world shut down: its timestamp is too old to trust, so treat it as
  // paused where it was instead of starting it by itself for everyone who logs in.
  if (saved.playing && elapsedSince(saved.updatedAt) === null) saved.playing = false;
  return foundry.utils.mergeObject(blankState(), saved);
}

/**
 * Seconds since `updatedAt` on the server clock, or null when the timestamp can't be trusted: a negative or
 * huge value means it was written with a different clock (an older cached copy of this module, or before
 * the world was relaunched, which restarts Foundry's server clock).
 */
function elapsedSince(updatedAt) {
  const elapsed = (now() - updatedAt) / 1000;
  if (!Number.isFinite(elapsed) || elapsed < -5 || elapsed > 6 * 3600) return null;
  return Math.max(0, elapsed);
}

/**
 * The GM's link box remembers what was typed, pasted or browsed, saved on the GM's own user so it follows
 * them across restarts and computers without being shown to players (unlike the world setting above).
 */
function getDraftUrl() {
  if (!game.user.isGM) return "";
  return String(game.user.getFlag(MODULE_ID, "draftUrl") ?? "");
}

async function saveDraftUrl(text) {
  if (!game.user.isGM) return;
  const value = String(text ?? "").trim();
  if (value === getDraftUrl()) return;
  if (value) await game.user.setFlag(MODULE_ID, "draftUrl", value);
  else await game.user.unsetFlag(MODULE_ID, "draftUrl");
}

/**
 * The GM's video history, saved on the GM's own user beside the remembered link: every video they show,
 * paste or pick, newest first (see scripts/history.js for the list rules).
 */
function getHistory() {
  if (!game.user.isGM) return [];
  const list = game.user.getFlag(MODULE_ID, "history");
  return Array.isArray(list) ? list : [];
}

async function saveHistory(list) {
  if (!game.user.isGM) return;
  await game.user.setFlag(MODULE_ID, "history", list);
}

/**
 * Add the video in `text` to the top of the history (or move it there), then look up its title and
 * thumbnail in the background. Reads the flag fresh before each write, so another tab's newer entries survive.
 */
async function recordVideo(text) {
  if (!game.user.isGM) return;
  const source = sourceFromUrl(text);
  if (!source || source.unsupported) return;
  const key = historyKey(source);
  const entry = { key, url: extractUrl(text), provider: source.provider, title: fallbackTitle(source), thumb: "", usedAt: Date.now(), infoFound: false };
  try {
    const list = addToHistory(getHistory(), entry);
    await saveHistory(list);
    app?.refreshHistory?.();
    if (list[0].infoFound) return;
    lookupVideoInfo(source).then(async info => {
      if (info.title) await saveHistory(updateEntryInfo(getHistory(), key, info));
      else if (info.thumb) await saveHistory(getHistory().map(item => item.key === key && !item.thumb ? { ...item, thumb: info.thumb } : item));
      else return;
      app?.refreshHistory?.();
    }).catch(error => console.warn(`${MODULE_ID} | couldn't save a video's title to the history`, error));
  } catch (error) {
    console.warn(`${MODULE_ID} | couldn't save a video to the history`, error);
  }
}

/** Accept a pasted <iframe ...> embed snippet as well as a plain link. */
function extractUrl(value) {
  const text = String(value ?? "").trim();
  const src = text.match(/<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i)?.[1];
  return (src ?? text).replace(/&amp;/g, "&");
}

function driveSource(id, videoUrl) {
  const direct = new URL("https://drive.usercontent.google.com/download");
  direct.searchParams.set("id", id);
  direct.searchParams.set("export", "download");
  // Skips Drive's "can't scan this file for viruses" page for larger files where Drive allows it.
  direct.searchParams.set("confirm", "t");
  return {
    provider: "drive",
    source: direct.href,
    embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`,
    videoUrl: videoUrl || `https://drive.google.com/file/d/${id}/view`
  };
}

function sourceFromUrl(value) {
  const text = extractUrl(value);
  if (!text) return null;
  // A file served by Foundry itself (picked with the file browser or typed as a relative path).
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text) && VIDEO_EXTENSIONS.test(text.split(/[?#]/)[0])) {
    return { provider: "file", source: text, embedUrl: "", videoUrl: text };
  }
  try {
    const url = new URL(text);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") return { provider: "youtube", source: url.pathname.slice(1), embedUrl: "", videoUrl: url.href };
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      const id = url.searchParams.get("v") || url.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1];
      if (id) return { provider: "youtube", source: id, embedUrl: "", videoUrl: url.href };
    }
    if (host === "vimeo.com" || host.endsWith(".vimeo.com")) {
      const id = url.pathname.match(/(?:video\/)?(\d+)/)?.[1];
      if (id) return { provider: "vimeo", source: url.href, embedUrl: "", videoUrl: url.href };
    }
    if (host === "drive.google.com" || host === "docs.google.com" || host === "drive.usercontent.google.com") {
      const id = url.pathname.match(/\/d\/([^/]+)/)?.[1] || url.searchParams.get("id");
      if (id) return driveSource(id, url.href);
    }
    // OneDrive isn't supported (tested 2026-11-28): Microsoft requires viewers to sign in for the file and
    // blocks its viewer page from being embedded. Recognise the links so the GM gets a clear message.
    if (host === "1drv.ms" || host === "onedrive.live.com" || host.endsWith(".sharepoint.com")) {
      return { unsupported: "onedrive" };
    }
    // Dropbox share links point at a web page; raw=1 gives the file itself. (Not yet tested.)
    if (host === "dropbox.com" || host.endsWith(".dropbox.com") || host.endsWith(".dropboxusercontent.com")) {
      const direct = new URL(url.href);
      direct.searchParams.delete("dl");
      direct.searchParams.set("raw", "1");
      return { provider: "dropbox", source: direct.href, embedUrl: "", videoUrl: url.href };
    }
    // Any other web link is tried as a direct video file: cloud storage (Backblaze B2, S3, R2, Wasabi…),
    // CDNs and signed links often have no file extension. If it isn't a video, the player reports it.
    if (url.protocol === "http:" || url.protocol === "https:") return { provider: "file", source: url.href, embedUrl: "", videoUrl: url.href };
  } catch (_) { /* The user receives a helpful message below. */ }
  return null;
}

/**
 * Load an external API script and wait until `ready()` returns its object. The script's load event is not
 * enough: YouTube's iframe_api fires it first and only defines YT.Player after fetching a second script.
 */
function loadScript(id, src, ready) {
  if (ready()) return Promise.resolve(ready());
  return new Promise((resolve, reject) => {
    const timer = window.setInterval(() => {
      if (ready()) { window.clearInterval(timer); window.clearTimeout(timeout); resolve(ready()); }
    }, 50);
    const timeout = window.setTimeout(() => { window.clearInterval(timer); reject(new Error(`Timed out loading ${id}.`)); }, 20000);
    if (document.getElementById(id)) return;
    const script = document.createElement("script");
    script.id = id;
    script.src = src;
    script.onerror = () => { window.clearInterval(timer); window.clearTimeout(timeout); script.remove(); reject(new Error(`Could not load ${id}.`)); };
    document.head.appendChild(script);
  });
}

async function loadYoutubeApi() {
  if (window.YT?.Player) return window.YT;
  if (!youtubeApi) {
    youtubeApi = loadScript("cutscene-youtube-api", "https://www.youtube.com/iframe_api", () => window.YT?.Player ? window.YT : null)
      .catch(error => { youtubeApi = null; throw error; });
  }
  return youtubeApi;
}

async function loadVimeoApi() {
  if (window.Vimeo?.Player) return window.Vimeo;
  if (!vimeoApi) {
    vimeoApi = loadScript("cutscene-vimeo-api", "https://player.vimeo.com/api/player.js", () => window.Vimeo?.Player ? window.Vimeo : null)
      .catch(error => { vimeoApi = null; throw error; });
  }
  return vimeoApi;
}

class CutsceneApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "cutscene-app", tag: "div",
    window: { title: "Cutscene", icon: "fas fa-film", resizable: true, minimizable: true },
    position: { width: 720, height: 500 }, actions: {}
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/player.hbs` } };

  constructor(options = {}) {
    super(options);
    this.player = null;
    this.playerTarget = null;
    this.loadedSource = "";
    this.provider = "";
    this.fallback = false;
    this.pendingState = null;
    this.driftTimer = null;
    // The GM's preview of a history video (a state in the shared-state shape), or null. Never saved or sent.
    this.preview = null;
    this._saveDraftSoon = foundry.utils.debounce(text => saveDraftUrl(text), 500);
  }

  async _prepareContext() {
    const state = getState();
    return {
      isGM: game.user.isGM,
      hasVideo: Boolean(state.source),
      // Before a draft has been saved (first use after upgrading), show the current video's link as before.
      videoUrl: game.user.isGM ? (getDraftUrl() || state.videoUrl) : "",
      playLabel: state.playing ? "Pause" : "Play",
      playIcon: state.playing ? "fa-pause" : "fa-play"
    };
  }

  _onRender() {
    this._bindEvents();
    const renderState = this.pendingState || getState();
    this._syncEmptyState(renderState);
    this._refreshControls(renderState);
    this._createPlayer();
    this.driftTimer ??= window.setInterval(() => this._checkDrift(), DRIFT_CHECK_MS);
  }

  async _preClose(options) {
    await super._preClose?.(options);
    // Save now rather than wait for the typing debounce, in case the window closes right after an edit.
    // (_onClose is too late: the window's DOM has already been removed by then.) Only an edited box is
    // saved, so a window left open on another computer can't overwrite a newer link when it closes.
    const draft = this.element?.querySelector('[name="url"]')?.value;
    if (this._draftEdited && typeof draft === "string") await saveDraftUrl(draft);
    this._draftEdited = false;
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    if (game.user.isGM) this._buildHistory();
  }

  _onPosition(position) {
    super._onPosition?.(position);
    if (this.historyDock?.classList.contains("is-open")) this.placeHistory();
  }

  /**
   * The History panel: built once per opened window (it starts closed) and appended to the window element
   * itself, outside .window-content, so it can hang past the window's edge. Updated in place, never by
   * re-rendering the window, which would rebuild the video player.
   */
  _buildHistory() {
    this.historyDock?.remove();
    const dock = document.createElement("div");
    dock.className = "cutscene__history-dock";
    dock.inert = true;
    dock.innerHTML = `
      <aside class="cutscene__history" aria-label="History">
        <header class="cutscene__history-head">
          <strong>History</strong><span data-history-count></span>
          <button type="button" class="cutscene__history-close" data-history-close title="Close history"><i class="fas fa-xmark"></i></button>
        </header>
        <ul class="cutscene__history-list" data-history-list></ul>
        <p class="cutscene__history-empty">Videos you show or paste will appear here.</p>
        <footer class="cutscene__history-foot" data-history-foot>
          <button type="button" class="cutscene__history-clear" data-history-clear><i class="fas fa-trash-can"></i> Clear history</button>
          <div class="cutscene__history-confirm">
            <span data-history-ask></span>
            <button type="button" class="cutscene__history-yes" data-history-yes>Clear</button>
            <button type="button" data-history-no>Cancel</button>
          </div>
        </footer>
      </aside>`;
    dock.addEventListener("click", event => this._onHistoryClick(event));
    this.element.append(dock);
    this.historyDock = dock;
    this.refreshHistory();
  }

  /** Redraw the list and counts from the saved history. Titles come from YouTube/Vimeo: text only. */
  refreshHistory() {
    const dock = this.historyDock;
    if (!dock) return;
    const list = getHistory();
    const today = new Date();
    dock.querySelector("[data-history-list]").replaceChildren(...list.map(entry => this._historyRow(entry, today)));
    const count = list.length;
    const videos = `${count} ${count === 1 ? "video" : "videos"}`;
    dock.querySelector("[data-history-count]").textContent = count ? videos : "Empty";
    dock.querySelector("[data-history-ask]").textContent = `Clear all ${videos}?`;
    dock.querySelector(".cutscene__history").classList.toggle("is-empty", count === 0);
    if (!count) this._askClearHistory(false);
    this.markInBox();
  }

  _historyRow(entry, today) {
    const icon = () => {
      const i = document.createElement("i");
      const web = /^https?:/i.test(entry.url ?? "");
      i.className = { youtube: "fab fa-youtube", vimeo: "fab fa-vimeo-v", drive: "fab fa-google-drive", dropbox: "fab fa-dropbox" }[entry.provider]
        ?? (web ? "fas fa-file-video" : "fas fa-folder-open");
      return i;
    };
    const span = (className, text) => {
      const element = document.createElement("span");
      element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const tableTag = (className, iconName, text, tooltip) => {
      const tag = span(className);
      tag.title = tooltip;
      const i = document.createElement("i");
      i.className = `fas ${iconName}`;
      tag.append(i, document.createTextNode(` ${text}`));
      return tag;
    };
    const previewingTag = () => {
      const tag = span("cutscene__history-previewing");
      tag.innerHTML = '<i class="fas fa-eye"></i> Previewing';
      return tag;
    };
    const row = document.createElement("li");
    row.dataset.key = entry.key;

    const main = document.createElement("button");
    main.type = "button";
    main.className = "cutscene__history-main";
    main.title = String(entry.url ?? "");
    const thumb = span("cutscene__history-thumb");
    if (/^https:\/\//i.test(entry.thumb ?? "")) {
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => { img.remove(); thumb.append(icon()); }, { once: true });
      img.src = entry.thumb;
      thumb.append(img);
    } else thumb.append(icon());
    const text = span("cutscene__history-text");
    const meta = span("cutscene__history-meta");
    meta.append(icon(), document.createTextNode(` ${formatUsedDate(entry.usedAt, today)} `), span("cutscene__history-tag", "In the box"), previewingTag(),
      tableTag("cutscene__history-playing", "fa-play", "Now playing", "Your players are watching this"),
      tableTag("cutscene__history-paused", "fa-pause", "Paused", "Your players are watching this (paused)"));
    text.append(span("cutscene__history-title", String(entry.title ?? "")), meta);
    main.append(thumb, text);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "cutscene__history-remove";
    remove.dataset.historyRemove = "";
    remove.title = "Remove from history";
    remove.setAttribute("aria-label", "Remove from history");
    remove.innerHTML = '<i class="fas fa-xmark"></i>';

    row.append(main, remove);
    return row;
  }

  _onHistoryClick(event) {
    const target = event.target;
    if (target.closest("[data-history-close]")) return this.toggleHistory(false);
    if (target.closest("[data-history-clear]")) return this._askClearHistory(true);
    if (target.closest("[data-history-no]")) return this._askClearHistory(false);
    if (target.closest("[data-history-yes]")) {
      this._askClearHistory(false);
      return saveHistory([]).then(() => this.refreshHistory());
    }
    const row = target.closest("li[data-key]");
    if (!row) return;
    const key = row.dataset.key;
    if (target.closest("[data-history-remove]")) {
      // Fold the row away first: saving triggers a redraw (updateUser), which would cut the animation short.
      row.classList.add("is-gone");
      window.setTimeout(() => saveHistory(removeFromHistory(getHistory(), key)).then(() => this.refreshHistory()), 200);
      return;
    }
    const entry = getHistory().find(item => item.key === key);
    if (entry) this._useHistoryEntry(entry);
  }

  /** Put an entry's link in the box. Nothing reaches players, and the list order stays as it is. */
  _useHistoryEntry(entry) {
    const box = this.element?.querySelector('[name="url"]');
    if (!box) return;
    box.value = entry.url;
    this._draftEdited = false;
    saveDraftUrl(entry.url);
    box.classList.add("is-flash");
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => box.classList.remove("is-flash")));
    this.startPreview(entry);
    this.markInBox();
  }

  /**
   * Load a history video into the GM's own window, paused, as a preview players never see. The table's
   * video is left alone; it is read back from the world setting when the preview ends. Clicking the video
   * the table is already watching just returns to it.
   */
  startPreview(entry) {
    const source = sourceFromUrl(entry?.url ?? "");
    if (!source || source.unsupported) return;
    if (isTableVideo(source, getState())) return this.endPreview();
    // A countdown still running for the table: stop showing it, but still record "playing" at Go.
    const countdown = this.countdown?.goAt > now() ? this.countdown : null;
    if (countdown) { this._clearCountdown(); this.recordCountdownStart(countdown); }
    this.preview = previewStateFor(source, now());
    this.refreshPreviewUi();
    this.applyState(this.preview, true);
  }

  /** Leave the preview and show the table's video where the table is (or the empty state). */
  endPreview() {
    if (!this.preview) return;
    this._clearPreview();
    this.applyState(getState(), true);
  }

  _clearPreview() {
    this.preview = null;
    this.refreshPreviewUi();
  }

  /** Banner, outline, labels and title, so a preview never looks like what the table sees. */
  refreshPreviewUi() {
    const root = this.element;
    if (!root) return;
    const previewing = Boolean(this.preview);
    root.querySelector(".cutscene")?.classList.toggle("is-previewing", previewing);
    const banner = root.querySelector("[data-preview-banner]");
    if (banner) {
      banner.hidden = !previewing;
      banner.querySelector('[data-action="preview-back"]').hidden = !getState().source;
    }
    if (this.window?.title) this.window.title.textContent = previewing ? `${this.title} (preview)` : this.title;
    const countdown = root.querySelector('[data-action="countdown"]');
    if (countdown) {
      countdown.dataset.tooltipNormal ??= countdown.title;
      countdown.disabled = previewing;
      countdown.title = previewing ? PREVIEW_COUNTDOWN_TOOLTIP : countdown.dataset.tooltipNormal;
    }
    this._refreshControls(this.preview ?? getState());
    this.markInBox();
  }

  /**
   * A countdown started by another GM while this GM previews: show nothing and leave the preview alone,
   * but if this is the active GM, still save "playing" at Go as runCountdown would, so the shared state
   * matches what players are doing.
   */
  recordCountdownStart({ source, goAt }) {
    if (!this._isLeader()) return;
    window.setTimeout(async () => {
      const state = getState();
      if (state.source !== source || state.playing) return;
      await game.settings.set(MODULE_ID, "state", { ...state, playing: true, updatedAt: now() });
    }, Math.max(0, goAt - now()));
  }

  _askClearHistory(asking) {
    this.historyDock?.querySelector("[data-history-foot]")?.classList.toggle("is-asking", asking);
  }

  toggleHistory(open) {
    const dock = this.historyDock;
    if (!dock) return;
    open ??= !dock.classList.contains("is-open");
    if (open) this.placeHistory();
    dock.classList.toggle("is-open", open);
    dock.inert = !open;
    const button = this.element?.querySelector('[data-action="history"]');
    button?.classList.toggle("is-on", open);
    button?.setAttribute("aria-expanded", String(open));
    if (!open) this._askClearHistory(false);
  }

  /** Mark the entry whose video is the one in the link box. */
  markInBox() {
    const dock = this.historyDock;
    if (!dock) return;
    const source = sourceFromUrl(this.element?.querySelector('[name="url"]')?.value ?? "");
    const table = getState();
    const marks = {
      boxKey: source && !source.unsupported ? historyKey(source) : "",
      previewKey: this.preview ? historyKey(this.preview) : "",
      tableKey: table.source ? historyKey(table) : "",
      tablePlaying: Boolean(table.playing)
    };
    dock.querySelectorAll("li[data-key]").forEach(row => {
      const status = rowStatus(row.dataset.key, marks);
      row.classList.toggle("is-in-box", status.inBox);
      row.classList.toggle("is-on-table", status.onTable);
      row.classList.toggle("is-previewing", status.tag === "previewing");
      row.dataset.tag = status.tag;
    });
  }

  /** Open on the side with room; with room on neither side, slide back over the window just enough to fit. */
  placeHistory() {
    const dock = this.historyDock;
    if (!dock || !this.element) return;
    const rect = this.element.getBoundingClientRect();
    // The window's own document: a window detached into its own browser window lives in another one.
    const { side, overlap } = panelPlacement({ left: rect.left, width: rect.width }, this.element.ownerDocument.documentElement.clientWidth);
    dock.classList.toggle("is-left", side === "left");
    dock.style.left = side === "right" && overlap ? `calc(100% - ${overlap}px)` : "";
    dock.style.right = side === "left" && overlap ? `calc(100% - ${overlap}px)` : "";
    // Overlapping the window, it covers only the video's edge: it stops above the controls bar, so
    // Show players and Close video stay reachable.
    const controls = overlap ? this.element.querySelector("[data-gm-controls]") : null;
    dock.style.bottom = controls ? `${Math.ceil(rect.bottom - controls.getBoundingClientRect().top) + 8}px` : "";
  }

  _onClose(options) {
    super._onClose?.(options);
    // Forget a preview completely, so reopening shows the table's video and not an unmarked preview.
    if (this.preview) this.pendingState = null;
    this.preview = null;
    this.historyDock?.remove();
    this.historyDock = null;
    window.clearInterval(this.driftTimer);
    this.driftTimer = null;
    this._clearCountdown();
    this._destroyPlayer();
    this.player = null;
    this.playerTarget = null;
    this.loadedSource = "";
    this.provider = "";
    this.fallback = false;
  }

  /** Gently pull a playing client back to the shared position during long videos. */
  _checkDrift() {
    // A previewing GM's player shows the preview: no position reports, no corrections.
    if (this.preview) return;
    const state = this.pendingState;
    if (!state?.source || !state.playing || this.fallback || !this.player) return;
    if (!SYNC_PROVIDERS.has(state.provider) || this.provider !== state.provider) return;
    // The GM's video is the reference: it reports where it really is instead of correcting itself.
    if (this.player instanceof HTMLVideoElement && this._healVideo(state)) return;
    if (this._isLeader()) return void this._sendPosition(state);
    if (state.provider === "youtube") {
      const playerState = this.player.getPlayerState?.();
      // Unstarted (-1), paused (2) or cued (5) while the GM is playing, on two checks in a row: the browser
      // blocked playback (or the viewer clicked the video to pause it), so offer the start prompt.
      if ([-1, 2, 5].includes(playerState)) {
        this.notStartedChecks = (this.notStartedChecks ?? 0) + 1;
        if (this.notStartedChecks >= 2) this._showStartPrompt(true);
        return;
      }
      this.notStartedChecks = 0;
      // Don't fight a client that is still buffering; seeking would only make it worse.
      if (playerState !== 1) return;
      this._showStartPrompt(false);
    }
    if (this.player instanceof HTMLVideoElement && (this.player.paused || this.player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)) return;
    // Without a trustworthy timestamp we can't know where the GM is, so leave playback alone.
    if (!this._gmPosition(state) && this._elapsed(state) === null) {
      if (!this.clockWarned) console.warn(`${MODULE_ID} | shared timestamp doesn't match this client's server clock; skipping drift correction. Have everyone reload (Ctrl+F5).`, { updatedAt: state.updatedAt, serverTime: now() });
      this.clockWarned = true;
      return;
    }
    this.applyState(state, false, true);
  }

  /**
   * Recover a file video (Google Drive, cloud storage, web server, Foundry file) that stopped while the GM is
   * playing. Returns true when it is not healthy, so the caller skips drift correction this round.
   */
  _healVideo(state) {
    const video = this.player;
    // Errored mid-stream (network drop): reload and resume at the shared position, up to 3 times in a row.
    if (video.error && video.dataset.hasPlayed) {
      this.healAttempts = (this.healAttempts ?? 0) + 1;
      if (this.healAttempts <= 3) {
        const resumeAt = this._targetTime(state);
        console.warn(`${MODULE_ID} | reloading the video after a stream error, resuming at ${resumeAt.toFixed(1)}s (attempt ${this.healAttempts})`);
        video.addEventListener("loadedmetadata", () => { video.currentTime = resumeAt; video.play().catch(() => {}); }, { once: true });
        video.load();
      }
      return true;
    }
    // Paused although the GM is playing (and not waiting on the start prompt): resume.
    const promptShown = this.element?.querySelector('[data-action="start"]')?.hidden === false;
    if (video.paused) {
      if (!promptShown && video.dataset.hasPlayed && !video.ended) {
        console.warn(`${MODULE_ID} | video was paused while the GM is playing; resuming`);
        video.play().catch(error => { if (error?.name === "NotAllowedError") this._showStartPrompt(true); });
      }
      return true;
    }
    // Stuck waiting for data for ~12 s: ask the server again from the current shared position.
    if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
      this.stalledChecks = (this.stalledChecks ?? 0) + 1;
      if (this.stalledChecks >= 3) {
        this.stalledChecks = 0;
        const resumeAt = this._targetTime(state);
        console.warn(`${MODULE_ID} | video stalled; re-requesting from ${resumeAt.toFixed(1)}s`);
        video.currentTime = resumeAt;
      }
      return true;
    }
    this.stalledChecks = 0;
    this.healAttempts = 0;
    return false;
  }

  /** One GM (the active one) leads playback; any other GMs follow like players. */
  _isLeader() {
    return game.user.isGM && (game.users.activeGM ? game.users.activeGM.isSelf : true);
  }

  /** Broadcast the GM's actual playback position, so players follow the real video, not a theoretical clock. */
  async _sendPosition(state) {
    if (state.provider === "youtube" && this.player.getPlayerState?.() !== 1) return;
    if (this.player instanceof HTMLVideoElement && this.player.paused) return;
    const time = await this._currentTime(state);
    if (!Number.isFinite(time)) return;
    game.socket.emit(SOCKET, { type: "position", source: state.source, updatedAt: state.updatedAt, time, at: now() });
  }

  receivePosition(message) {
    this.gmPosition = message;
  }

  /** Where the GM's video should be right now, from its latest report, or null if there is no usable report. */
  _gmPosition(state) {
    const report = this.gmPosition;
    if (!state.playing || !report || report.source !== state.source || report.updatedAt !== state.updatedAt) return null;
    const elapsed = (now() - report.at) / 1000;
    if (!Number.isFinite(elapsed) || elapsed < -5 || elapsed > 30) return null;
    return report.time + Math.max(0, elapsed);
  }

  _syncEmptyState(state) {
    const empty = this.element?.querySelector("[data-empty-state]");
    if (!empty) return;
    const hasVideo = Boolean(state?.source);
    empty.hidden = hasVideo;
    empty.classList.toggle("is-hidden", hasVideo);
  }

  _bindEvents() {
    const root = this.element;
    root.querySelector("[data-gm-controls]")?.addEventListener("submit", event => {
      event.preventDefault();
      this.showVideo(new FormData(event.currentTarget).get("url"));
    });
    const urlInput = root.querySelector('[name="url"]');
    this._draftEdited = false;
    urlInput?.addEventListener("input", () => { this._draftEdited = true; this._saveDraftSoon(urlInput.value); });
    urlInput?.addEventListener("change", () => { this._draftEdited = false; saveDraftUrl(urlInput.value); recordVideo(urlInput.value); this.endPreview(); this.markInBox(); });
    // Pasted text is in the box only after the paste event, so record on the next tick. Typing records
    // nothing until the box is committed (change), which keeps half-typed links out of the history.
    // Record what was pasted, not the whole box: pasting into a box that already holds text would join the two.
    urlInput?.addEventListener("paste", event => {
      const pasted = event.clipboardData?.getData("text");
      window.setTimeout(() => { recordVideo(pasted || urlInput.value); this.endPreview(); this.markInBox(); }, 0);
    });
    // Editing the box ends a preview, so the screen never shows one video while the box holds another.
    urlInput?.addEventListener("input", () => { this.endPreview(); this.markInBox(); });
    root.querySelector('[data-action="history"]')?.addEventListener("click", () => this.toggleHistory());
    root.querySelector('[data-action="browse"]')?.addEventListener("click", () => this.browseFiles());
    root.querySelector('[data-action="toggle-play"]')?.addEventListener("click", () => this.togglePlayback());
    root.querySelector('[data-action="restart"]')?.addEventListener("click", () => this.restart());
    root.querySelector('[data-action="countdown"]')?.addEventListener("click", () => this.startCountdown());
    root.querySelector('[data-action="captions"]')?.addEventListener("click", () => this.toggleCaptions());
    root.querySelector('[data-action="stop"]')?.addEventListener("click", () => this.closeVideo());
    root.querySelector('[data-action="start"]')?.addEventListener("click", () => this.startPlayback());
    root.querySelector('[data-action="preview-back"]')?.addEventListener("click", () => this.endPreview());
    // In a preview, clicking the video plays and pauses it (outside one, the shield keeps clicks off the player).
    root.querySelector(".cutscene__screen")?.addEventListener("click", event => {
      if (!this.preview || event.target.closest("[data-preview-banner], [data-action=\"start\"]")) return;
      this.togglePlayback();
    });
    root.querySelectorAll('[data-action="fullscreen"]').forEach(button => button.addEventListener("click", () => this.toggleFullscreen()));
  }

  browseFiles() {
    const input = this.element?.querySelector('[name="url"]');
    const FilePickerClass = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    const current = input?.value && !/^https?:/i.test(input.value) ? input.value : "";
    new FilePickerClass({ type: "video", current, callback: path => { if (input) input.value = path; saveDraftUrl(path); recordVideo(path); this.endPreview(); this.markInBox(); } }).render(true);
  }

  _destroyPlayer() {
    const player = this.player;
    if (player instanceof HTMLVideoElement) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    } else {
      Promise.resolve(player?.destroy?.()).catch(() => {});
    }
  }

  _resetPlayer(target, force = false) {
    if (!force && this.playerTarget === target) return;
    this._destroyPlayer();
    target?.replaceChildren();
    this.player = null;
    this.playerTarget = target;
    this.loadedSource = "";
    this.provider = "";
    this.fallback = false;
  }

  /** Rendering and incoming state can both ask for a player at once; only build one at a time. */
  _createPlayer() {
    if (this.creating) return this.creating;
    const started = this.pendingState;
    this.creating = this._buildPlayer().finally(() => {
      this.creating = null;
      // If the GM switched videos while this player was being built, build again for the new one.
      const latest = this.pendingState;
      if (latest !== started && latest?.source && this.element && this.provider !== latest.provider) this._createPlayer();
    });
    return this.creating;
  }

  async _buildPlayer() {
    const target = this.element?.querySelector("[data-player-target]");
    if (!target) return;
    const state = this.pendingState || getState();
    const changed = this.provider !== state.provider || (this.fallback && this.loadedSource !== state.source);
    this._resetPlayer(target, Boolean(this.player && changed));
    if (this.player || !state.source) return;
    try {
      if (state.provider === "youtube") await this._createYoutubePlayer(target, state);
      else if (state.provider === "vimeo") await this._createVimeoPlayer(target, state);
      else if (VIDEO_PROVIDERS.has(state.provider)) this._createVideoPlayer(target, state);
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
      ui.notifications.error(`Cutscene could not load the ${PROVIDER_NAMES[state.provider] || "selected"} player.`);
    }
  }

  async _createYoutubePlayer(target, state) {
    const relayUrl = youtubeRelayUrl();
    if (relayUrl) return this._createRelayYoutubePlayer(target, state, relayUrl);
    const YT = await loadYoutubeApi();
    const latest = this.pendingState || getState();
    if (!this.element || this.player || latest.provider !== "youtube" || !latest.source) return;
    const iframe = document.createElement("iframe");
    const parameters = new URLSearchParams({ enablejsapi: "1", origin: window.location.origin, autoplay: "0", controls: "0", disablekb: "1", fs: "1", rel: "0", playsinline: "1" });
    iframe.src = `https://www.youtube.com/embed/${state.source}?${parameters}`;
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.title = "Cutscene player";
    target.replaceChildren(iframe);
    this.provider = "youtube";
    this.player = new YT.Player(iframe, {
      events: {
        onReady: () => this.applyState(this.pendingState || getState(), true),
        // YouTube switches captions on by itself (the viewer's own settings, or the video's) when it loads
        // its captions module or starts playing; put the table's setting back each time.
        onApiChange: () => window.setTimeout(() => this._syncCaptions(true), 0),
        onStateChange: event => { if (event.data === 1) window.setTimeout(() => this._syncCaptions(true), 300); },
        onError: event => {
          // YouTube refuses embeds on pages opened by a bare IP address (e.g. http://203.0.113.5:30000)
          // with error 150/152/153, even for embeddable videos. A hostname works, even over http.
          const host = window.location.hostname;
          const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
          if (isIp && [101, 150, 152, 153].includes(event.data)) {
            ui.notifications.error(`Cutscene: YouTube blocks videos on pages opened by an IP address (${host}), and the automatic relay is turned off or unavailable. Join Foundry using a hostname instead (YouTube error ${event.data}).`, { permanent: true });
          } else {
            ui.notifications.error(`Cutscene: YouTube rejected this embedded session (YouTube error ${event.data}).`);
          }
        }
      }
    });
  }

  _createRelayYoutubePlayer(target, state, relayUrl) {
    const iframe = document.createElement("iframe");
    const url = new URL(relayUrl, window.location.href);
    url.searchParams.set("v", state.source);
    iframe.src = url.href;
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.title = "Cutscene player";
    target.replaceChildren(iframe);
    this.provider = "youtube";
    this.player = new RelayYoutubePlayer(iframe, url.href, {
      onReady: () => this.applyState(this.pendingState || getState(), true),
      onError: event => ui.notifications.error(`Cutscene: YouTube rejected this video (YouTube error ${event.data}).`),
      onTimeout: () => ui.notifications.error(`Cutscene: the YouTube relay at ${url.host} did not respond. Check the "YouTube relay page" module setting, or join Foundry using a hostname instead of an IP address.`, { permanent: true })
    });
  }

  async _createVimeoPlayer(target, state) {
    const Vimeo = await loadVimeoApi();
    const latest = this.pendingState || getState();
    if (!this.element || this.player || latest.provider !== "vimeo" || !latest.source) return;
    const mount = document.createElement("div");
    target.replaceChildren(mount);
    this.provider = "vimeo";
    this.loadedSource = state.source;
    // transparent: false gives a solid black background (the default see-through one showed white bars).
    // Hiding controls/title/byline only applies to videos from paid Vimeo accounts; the click shield in the
    // template keeps the mouse away from Vimeo's controls for everyone else.
    this.player = new Vimeo.Player(mount, {
      url: state.source, autoplay: false, autopause: false, dnt: true, responsive: true,
      controls: false, title: false, byline: false, portrait: false, keyboard: false, transparent: false
    });
    this.player.ready().then(() => this.applyState(this.pendingState || getState(), true)).catch(error => {
      console.error(`${MODULE_ID} | Vimeo player`, error);
      ui.notifications.error("Cutscene: Vimeo could not load this link. For an unlisted Vimeo video, paste its full link including the privacy hash.");
    });
  }

  _createVideoPlayer(target, state) {
    const video = document.createElement("video");
    video.playsInline = true;
    video.preload = "auto";
    video.controls = false;
    video.disablePictureInPicture = true;
    video.addEventListener("error", () => this._onVideoError(video));
    video.addEventListener("playing", () => {
      if (this.player !== video) return;
      video.dataset.hasPlayed = "1";
      this._showStartPrompt(false);
    });
    video.addEventListener("loadedmetadata", () => {
      // Seek again once the duration is known, using the latest shared position.
      if (this.player === video) this.applyState(this.pendingState || getState(), false);
    });
    target.replaceChildren(video);
    this.provider = state.provider;
    this.player = video;
    this.loadedSource = "";
    this._applyVideo(state, this._targetTime(state), true);
  }

  _onVideoError(video) {
    if (this.player !== video || !video.getAttribute("src")) return;
    // It already played, so the link works: this is a network hiccup mid-stream, which the periodic
    // check repairs by reloading at the shared position. Don't switch to the unsynced viewer for it.
    if (video.dataset.hasPlayed) return void console.warn(`${MODULE_ID} | video stream error mid-playback; will reload`, video.error);
    const state = this.pendingState || getState();
    const name = PROVIDER_NAMES[state.provider] || "the video host";
    console.warn(`${MODULE_ID} | ${name} direct playback failed`, video.error, state.source);
    if (state.embedUrl) return this._mountFallback(state);
    const tips = {
      drive: "Check that the file is shared as 'Anyone with the link' and is an MP4 (H.264/AAC).",
      dropbox: "Check that the Dropbox link is a public share link and the file is an MP4.",
      file: "Check that the link opens the video file itself (not a web page about it), that the file is public, and that it is an MP4 (H.264/AAC) or WebM."
    };
    ui.notifications.error(`Cutscene: ${name} would not stream this video. ${tips[state.provider] || ""}`);
  }

  /** Show the host's own viewer page. It works more often but cannot be synchronized. */
  _mountFallback(state) {
    const target = this.playerTarget;
    if (!target) return;
    this._destroyPlayer();
    const iframe = document.createElement("iframe");
    iframe.src = state.embedUrl;
    iframe.allow = "autoplay; encrypted-media; fullscreen";
    iframe.allowFullscreen = true;
    iframe.title = "Cutscene player";
    target.replaceChildren(iframe);
    this.player = iframe;
    this.provider = state.provider;
    this.loadedSource = state.source;
    this.fallback = true;
    this._refreshControls(state);
    ui.notifications.warn(`Cutscene: ${PROVIDER_NAMES[state.provider]} would not stream the file directly, so its own viewer is shown instead. Press play inside the video; it will not stay in sync with the GM.`);
  }

  async setSharedState(state) {
    // The world setting reaches every client through its onChange handler; no separate socket message,
    // which previously made each client apply (and rebuild) the player twice per GM action.
    await game.settings.set(MODULE_ID, "state", state);
    this.applyState(state, false);
    this._refreshControls(state);
  }

  async showVideo(url, playing = false) {
    const source = sourceFromUrl(url);
    if (source?.unsupported === "onedrive") {
      return ui.notifications.warn("Cutscene: OneDrive links can't be used, because Microsoft requires viewers to sign in. Use YouTube, Vimeo, Google Drive, a link to a video file (such as cloud storage), or Browse for a file in Foundry.", { permanent: true });
    }
    if (!source) return ui.notifications.warn("Paste a YouTube, Vimeo, or Google Drive link, or a link to a video file, or pick a file with Browse.");
    // Clear the preview first: the setting's onChange skips a previewing window.
    this._clearPreview();
    await this.setSharedState({ ...source, time: 0, playing, updatedAt: now() });
    await saveDraftUrl(String(url ?? ""));
    await recordVideo(String(url ?? ""));
    if (source.provider === "drive") {
      ui.notifications.info(`${PROVIDER_NAMES[source.provider]}: the file must be shared as 'Anyone with the link'. MP4 files work best.`);
    }
  }

  async togglePlayback() {
    if (this.preview) return this._togglePreviewPlayback();
    const state = getState();
    if (!state.source) return this.showVideo(this.element?.querySelector('[name="url"]')?.value || "", true);
    // Call play() immediately while still in user-gesture context (before any await).
    if (!state.playing) {
      if (state.provider === "vimeo" && this.player?.play) this.player.play().catch(() => {});
      if (this.player instanceof HTMLVideoElement) this.player.play().catch(() => {});
    }
    const time = await this._currentTime(state);
    await this.setSharedState({ ...state, time, playing: !state.playing, updatedAt: now() });
  }

  /** Play or pause the preview for this GM only; the shared state is never written. */
  async _togglePreviewPlayback() {
    const preview = this.preview;
    // Call play() immediately while still in user-gesture context (before any await).
    if (!preview.playing) {
      if (preview.provider === "vimeo" && this.player?.play) this.player.play().catch(() => {});
      if (this.player instanceof HTMLVideoElement) this.player.play().catch(() => {});
    }
    const time = await this._currentTime(preview);
    if (this.preview !== preview) return;
    this.preview = togglePreview(preview, time, now());
    this.applyState(this.preview, false);
  }

  async restart() {
    if (this.preview) {
      this.preview = restartPreview(this.preview, now());
      return this.applyState(this.preview, true);
    }
    const state = getState();
    if (state.source) await this.setSharedState({ ...state, time: 0, updatedAt: now() });
  }

  /** Close the video and its window for the GM and every player (each client closes on the setting change). */
  async closeVideo() {
    if (this.preview) return;
    await this.setSharedState(blankState());
    this.close();
  }

  /**
   * GM: count everyone down "3, 2, 1, Go" and start the video together. The moment of "Go" is a point on
   * Foundry's shared server clock, so every client reaches it at the same instant however late the
   * message arrived. Clients whose video is synchronized start automatically; clients showing a host's
   * own viewer (no sync) are told to press play.
   */
  startCountdown() {
    if (this.preview) return;
    const state = getState();
    if (!state.source) return;
    const message = { type: "countdown", source: state.source, goAt: now() + COUNTDOWN_LEAD_MS };
    game.socket.emit(SOCKET, message);
    this.runCountdown(message);
  }

  runCountdown({ source, goAt }) {
    this._clearCountdown();
    this.countdown = { source, goAt };
    const steps = [["3", -3000], ["2", -2000], ["1", -1000], ["go", 0]];
    for (const [label, offset] of steps) {
      const delay = goAt + offset - now();
      // Skip steps that already passed (a late message); keep "go" if it is less than a second late.
      if (delay < (label === "go" ? -1000 : -200)) continue;
      this.countdownTimers.push(window.setTimeout(() => this._countdownStep(label, source), Math.max(0, delay)));
    }
  }

  _countdownStep(label, source) {
    const overlay = this.element?.querySelector("[data-countdown]");
    const state = this.pendingState || getState();
    if (label === "go") {
      if (state.source !== source) return;
      const synced = SYNC_PROVIDERS.has(state.provider) && !this.fallback && this.player;
      if (synced) this._goPlayback(state);
      label = synced ? "Go!" : "Press play";
    }
    if (!overlay) return;
    const span = document.createElement("span");
    span.textContent = label;
    if (label === "Go!" || label === "Press play") span.classList.add("is-go");
    overlay.replaceChildren(span);
    span.addEventListener("animationend", () => span.remove(), { once: true });
  }

  /** At "Go": start this client's synchronized video; the leading GM also records it in the shared state. */
  async _goPlayback(state) {
    if (this.player instanceof HTMLVideoElement) this.player.play().catch(error => { if (error?.name === "NotAllowedError") this._showStartPrompt(true); });
    else if (state.provider === "vimeo") Promise.resolve(this.player.play?.()).catch(error => { if (error?.name === "NotAllowedError") this._showStartPrompt(true); });
    else if (state.provider === "youtube") this.player.playVideo?.();
    if (this._isLeader() && !state.playing) {
      const time = state.time;
      await this.setSharedState({ ...state, time, playing: true, updatedAt: now() });
    }
  }

  _clearCountdown() {
    (this.countdownTimers ?? []).forEach(timer => window.clearTimeout(timer));
    this.countdownTimers = [];
    this.countdown = null;
    this.element?.querySelector("[data-countdown]")?.replaceChildren();
  }

  /**
   * The "Click to start the video" prompt. Browsers block videos with sound from starting until the viewer
   * has clicked the page; this click starts playback inside that gesture, at the GM's current position.
   */
  startPlayback() {
    const state = this.preview ?? getState();
    this._showStartPrompt(false);
    this.notStartedChecks = 0;
    if (this.player instanceof HTMLVideoElement) this.player.play().catch(() => {});
    else if (state.provider === "vimeo") Promise.resolve(this.player?.play?.()).catch(() => {});
    else if (state.provider === "youtube") this.player?.playVideo?.();
    this.applyState(state, false);
  }

  _showStartPrompt(show) {
    const prompt = this.element?.querySelector('[data-action="start"]');
    if (prompt) prompt.hidden = !show;
  }

  async _currentTime(state) {
    try {
      if (state.provider === "youtube") return this.player?.getCurrentTime?.() ?? state.time;
      if (state.provider === "vimeo") return await this.player?.getCurrentTime?.() ?? state.time;
      if (this.player instanceof HTMLVideoElement) return this.player.currentTime;
    } catch (_) { /* Use the synchronized time when a provider is still loading. */ }
    return this._targetTime(state);
  }

  /** Seconds since the GM's last action while playing, or null when the timestamp can't be trusted. */
  _elapsed(state) {
    return state.playing ? elapsedSince(state.updatedAt) : 0;
  }

  _targetTime(state) {
    return this._gmPosition(state) ?? state.time + (this._elapsed(state) ?? 0);
  }

  /**
   * Decide whether to seek. Periodic drift corrections are limited to one every 12 seconds, so a player
   * whose position can't be corrected (slow connection, odd clock) is never stuck in a seek loop.
   */
  _shouldSeek(current, target, force, periodic) {
    if (force) { this.lastSeekAt = performance.now(); return true; }
    const drift = Math.abs(current - target);
    if (drift <= (periodic ? PERIODIC_DRIFT_LIMIT : DRIFT_LIMIT)) return false;
    if (periodic) {
      if (performance.now() - (this.lastSeekAt ?? -Infinity) < 12000) return false;
      console.log(`${MODULE_ID} | correcting drift of ${drift.toFixed(1)}s (at ${current.toFixed(1)}s, expected ${target.toFixed(1)}s)`);
    }
    this.lastSeekAt = performance.now();
    return true;
  }

  async applyState(state, force = false, periodic = false) {
    this.pendingState = state;
    this._syncEmptyState(state);
    if (!state.playing || !state.source) { this._showStartPrompt(false); this.notStartedChecks = 0; }
    if (!state.source) {
      this.player?.stopVideo?.();
      Promise.resolve(this.player?.pause?.()).catch(() => {});
      if (this.fallback) this._resetPlayer(this.playerTarget, true);
      this.loadedSource = "";
      this._refreshControls(state);
      return;
    }
    const changed = this.provider !== state.provider || (this.fallback && this.loadedSource !== state.source);
    if (!this.player || changed) { await this._createPlayer(); return; }
    const targetTime = this._targetTime(state);
    if (state.provider === "youtube") return this._applyYoutube(state, targetTime, force, periodic);
    if (state.provider === "vimeo") return this._applyVimeo(state, targetTime, force, periodic);
    if (this.fallback) return this._refreshControls(state);
    if (VIDEO_PROVIDERS.has(state.provider)) return this._applyVideo(state, targetTime, force, periodic);
  }

  _applyYoutube(state, targetTime, force, periodic = false) {
    if (!this.player?.getPlayerState) return;
    if (this.loadedSource !== state.source) {
      this.loadedSource = state.source;
      if (state.playing) this.player.loadVideoById({ videoId: state.source, startSeconds: targetTime });
      else this.player.cueVideoById({ videoId: state.source, startSeconds: targetTime });
    } else {
      if (this._shouldSeek(this.player.getCurrentTime?.() || 0, targetTime, force, periodic)) this.player.seekTo(targetTime, true);
      if (state.playing) this.player.playVideo(); else this.player.pauseVideo();
    }
    this._refreshControls(state);
  }

  async _applyVimeo(state, targetTime, force, periodic = false) {
    try {
      if (this.loadedSource !== state.source) {
        this.loadedSource = state.source;
        await this.player.loadVideo(state.source);
      }
      const current = await this.player.getCurrentTime();
      if (this._shouldSeek(current, targetTime, force, periodic)) await this.player.setCurrentTime(targetTime);
      if (state.playing) await this.player.play(); else await this.player.pause();
    } catch (error) {
      if (error?.name === "NotAllowedError") this._showStartPrompt(true);
      else console.warn(`${MODULE_ID} | Vimeo sync`, error);
    }
    this._refreshControls(state);
  }

  _applyVideo(state, targetTime, force, periodic = false) {
    const video = this.player;
    if (!(video instanceof HTMLVideoElement)) return;
    if (this.loadedSource !== state.source) {
      this.loadedSource = state.source;
      video.src = state.source;
    }
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      const end = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.25) : targetTime;
      const target = Math.min(targetTime, end);
      if (this._shouldSeek(video.currentTime, target, force, periodic)) video.currentTime = target;
    }
    if (state.playing) {
      video.play().catch(error => { if (error?.name === "NotAllowedError") this._showStartPrompt(true); });
    } else {
      video.pause();
    }
    this._refreshControls(state);
  }

  _refreshControls(state) {
    this._syncCaptions();
    const cc = this.element?.querySelector('[data-action="captions"]');
    if (cc) {
      const control = captionsControl(state, getState(), this.fallback);
      cc.hidden = control.hidden;
      cc.disabled = control.disabled;
      cc.classList.toggle("is-on", control.pressed);
      cc.setAttribute("aria-pressed", String(control.pressed));
    }
    const isSync = SYNC_PROVIDERS.has(state.provider) && !this.fallback;
    const hasSource = Boolean(state.source);
    // Shield the embedded YouTube/Vimeo players; never a host's fallback viewer, which needs clicks.
    const shield = this.element?.querySelector("[data-shield]");
    if (shield) shield.hidden = !(hasSource && isSync && (state.provider === "youtube" || state.provider === "vimeo"));
    const button = this.element?.querySelector('[data-action="toggle-play"]');
    const restartBtn = this.element?.querySelector('[data-action="restart"]');
    const labels = transportLabels(Boolean(this.preview), state.playing);
    if (button) {
      button.hidden = !isSync && hasSource;
      button.querySelector("i").className = `fas ${state.playing ? "fa-pause" : "fa-play"}`;
      button.querySelector("[data-play-label]").textContent = labels.play;
    }
    if (restartBtn) {
      restartBtn.hidden = !isSync && hasSource;
      const label = restartBtn.querySelector("[data-restart-label]");
      if (label) label.textContent = labels.restart;
    }
  }

  /** CC for the whole table: saved in the shared state, so every screen (and a GM's preview) follows it. */
  async toggleCaptions() {
    const state = getState();
    if (!state.source) return;
    await this.setSharedState(toggleCaptions(state));
    this._refreshControls(this.preview ?? getState());
  }

  /**
   * Show or hide captions in this window's player to match the table's setting. Captions start off for every
   * video (a new video's state has no `captions`). `force` re-applies after YouTube changed them by itself.
   */
  _syncCaptions(force = false) {
    const player = this.player;
    if (!player || this.fallback) return;
    const on = Boolean(getState().captions);
    const key = `${this.provider}|${this.loadedSource}|${on}`;
    if (!force && this._captionsPlayer === player && this._captionsKey === key) return;
    if (this.provider === "youtube") {
      if (player instanceof RelayYoutubePlayer) {
        if (!player.ready) return;
        player.setCaptions(on);
      } else {
        if (typeof player.loadModule !== "function") return;
        if (on) player.loadModule("captions"); else player.unloadModule("captions");
      }
    } else if (this.provider === "vimeo" && typeof player.getTextTracks === "function") {
      (async () => {
        if (!on) return player.disableTextTrack();
        const [track] = await player.getTextTracks();
        if (track) await player.enableTextTrack(track.language, track.kind);
      })().catch(error => console.warn(`${MODULE_ID} | Vimeo captions`, error));
    } else return;
    this._captionsPlayer = player;
    this._captionsKey = key;
  }

  toggleFullscreen() {
    const root = this.element.querySelector(".cutscene");
    if (document.fullscreenElement) document.exitFullscreen?.(); else root?.requestFullscreen?.();
  }
}

/**
 * Open the window, or bring it forward if it is already open. Re-rendering an open window replaces its
 * DOM, which destroys and reloads the video player, so it is only rendered when it is not showing.
 * `rendered` stays false until a render finishes, so a call during the first render (a state change
 * arriving while the window opens) must not start a second one: it would replace the element the first
 * render is still building a YouTube/Vimeo player into, leaving a blank window.
 */
let opening = null;
function openPlayer() {
  app ??= new CutsceneApp();
  if (app.rendered) {
    if (app.minimized) app.maximize();
    app.bringToFront?.();
  } else {
    opening ??= app.render({ force: true }).finally(() => { opening = null; });
  }
  return app;
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "state", {
    name: "Current Cutscene", scope: "world", config: false, type: Object, default: blankState(),
    onChange: state => {
      // A previewing GM keeps the preview; Back reads the table's latest state from the setting.
      // If the table is now showing the previewed video (another GM), the preview is over.
      if (app?.preview) {
        if (!isTableVideo(app.preview, state)) return void app.refreshPreviewUi();
        app._clearPreview();
      }
      if (state.source || state.videoId) openPlayer().applyState(getState(), false);
      // "Close video" closes the window for everyone.
      else if (app?.rendered) { app.applyState(state, false); app.close(); }
      // The History's "Now playing" / "Paused" row follows the table.
      app?.markInBox?.();
    }
  });
  game.settings.register(MODULE_ID, "youtubeRelay", {
    name: "YouTube relay page",
    hint: "YouTube refuses to play videos on pages opened by an IP address (error 150). When players join by IP, Cutscene plays YouTube through a small relay page hosted on the web. Leave blank to use the built-in relay, type off to disable it, or enter the address of your own copy of relay/youtube.html.",
    scope: "world", config: true, type: String, default: ""
  });
});

Hooks.once("ready", async () => {
  game.modules.get(MODULE_ID).api = { open: openPlayer, parse: sourceFromUrl, relayUrl: youtubeRelayUrl };
  // Only lightweight GM position reports travel by socket; video changes go through the world setting.
  // One-time import: a GM upgrading from 0.2.2 starts their history with the link already in their box.
  // Only when the flag has never been set, so a history they cleared stays empty.
  if (game.user.isGM && game.user.getFlag(MODULE_ID, "history") === undefined && getDraftUrl()) recordVideo(getDraftUrl());
  game.socket.on(SOCKET, message => {
    if (message?.type === "position") app?.receivePosition(message);
    else if (message?.type === "countdown" && getState().source === message.source) {
      if (app?.preview) app.recordCountdownStart(message);
      else openPlayer().runCountdown(message);
    }
  });
  // Store the paused state getState() reports for a video left playing at shutdown, so the GM's next Play
  // starts from where it stopped and clients that load later read a plain paused state. The setting's
  // onChange opens the window then; opening it again here would start a second render while the first is
  // still building the player, leaving YouTube/Vimeo inside a detached element (a blank window).
  if (game.users.activeGM?.isSelf && game.settings.get(MODULE_ID, "state")?.playing && !getState().playing) {
    await game.settings.set(MODULE_ID, "state", { ...getState(), updatedAt: now() });
  } else if (getState().source) openPlayer();
});

// The history is saved on the user, so a change made in another tab or on another computer (or by this
// tab, through the server) arrives here: redraw an open panel in place.
Hooks.on("updateUser", (user, changes) => {
  if (!user.isSelf) return;
  const flags = changes?.flags?.[MODULE_ID];
  if (flags && ("history" in flags || "-=history" in flags)) app?.refreshHistory?.();
});

Hooks.on("getSceneControlButtons", controls => {
  const tool = { name: "cutscene", title: "Cutscene", icon: "fas fa-film", visible: true, button: true, onChange: openPlayer };
  if (Array.isArray(controls)) controls.find(control => control.name === "token")?.tools.push(tool);
  else { const token = controls.token || controls.tokens; if (token?.tools) token.tools[tool.name] = tool; }
});
