/**
 * The GM's video history: the pure parts, with no Foundry or browser globals, so they can be unit-tested
 * with Node (`npm test`). Entries look like { key, url, provider, title, thumb, usedAt, infoFound }, newest first.
 */

export const HISTORY_LIMIT = 50;
export const PANEL_WIDTH = 272;

const FALLBACK_TITLES = { youtube: "YouTube video", vimeo: "Vimeo video", drive: "Google Drive video" };

/** One key per video, however its link is written (youtu.be, watch?v=…&t=30, shorts/…). */
export function historyKey(source) {
  if (source.provider === "youtube") return `youtube:${source.source}`;
  if (source.provider === "vimeo") {
    const id = pathOf(source.videoUrl).match(/(?:video\/)?(\d+)/)?.[1];
    if (id) return `vimeo:${id}`;
  }
  if (source.provider === "drive") {
    const id = String(source.embedUrl ?? "").match(/\/file\/d\/([^/]+)/)?.[1];
    if (id) return `drive:${id}`;
  }
  return `${source.provider}:${source.videoUrl}`;
}

/** What an entry is called until (or unless) its real title is found. */
export function fallbackTitle(source) {
  if (FALLBACK_TITLES[source.provider]) return FALLBACK_TITLES[source.provider];
  const name = pathOf(source.videoUrl).split("/").pop();
  if (!name) return "Video file";
  try { return decodeURIComponent(name); } catch (_) { return name; }
}

/** The path part of a web address or a Foundry file path, without query or hash. */
function pathOf(link) {
  const text = String(link ?? "");
  try { return new URL(text).pathname; } catch (_) { return text.split(/[?#]/)[0]; }
}

/** Put `entry` at the top, replacing the same video lower down, and keep at most `limit` entries. */
export function addToHistory(list, entry, limit = HISTORY_LIMIT) {
  const previous = list.find(item => item.key === entry.key);
  let added = { ...entry };
  if (previous?.infoFound && !entry.infoFound) {
    added = { ...added, title: previous.title, thumb: previous.thumb, infoFound: true };
  }
  return [added, ...list.filter(item => item.key !== entry.key)].slice(0, limit);
}

export function removeFromHistory(list, key) {
  return list.filter(item => item.key !== key);
}

export function updateEntryInfo(list, key, { title, thumb }) {
  return list.map(item => item.key === key ? { ...item, title, thumb, infoFound: true } : item);
}

/** "Today", "Yesterday", "Nov 27", or "Nov 27, 2025" for another year, by local calendar day. */
export function formatUsedDate(usedAt, today) {
  const used = new Date(usedAt);
  const dayNumber = date => Math.round(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86400000);
  const days = dayNumber(today) - dayNumber(used);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const options = { month: "short", day: "numeric" };
  if (used.getFullYear() !== today.getFullYear()) options.year = "numeric";
  return used.toLocaleDateString("en-US", options);
}

/**
 * Which side of the window the panel opens on, and how far it has to slide back over the window to stay on
 * screen when neither side has room for it.
 */
/**
 * What a History row shows. One tag at most, so the narrow meta line never wraps: Previewing, then the
 * table's video (playing or paused), then In the box. `onTable` gives the row the table's bar, `inBox` its tint.
 */
export function rowStatus(key, { boxKey, previewKey, tableKey, tablePlaying }) {
  const onTable = Boolean(tableKey) && key === tableKey;
  const inBox = Boolean(boxKey) && key === boxKey;
  const previewing = Boolean(previewKey) && key === previewKey;
  const tag = previewing ? "previewing" : onTable ? (tablePlaying ? "playing" : "paused") : inBox ? "box" : "";
  return { tag, onTable, inBox };
}

export function panelPlacement({ left, width }, viewportWidth, panelWidth = PANEL_WIDTH) {
  const rightRoom = viewportWidth - (left + width);
  const leftRoom = left;
  if (rightRoom >= panelWidth) return { side: "right", overlap: 0 };
  if (leftRoom >= panelWidth) return { side: "left", overlap: 0 };
  const side = rightRoom >= leftRoom ? "right" : "left";
  const room = side === "right" ? rightRoom : leftRoom;
  return { side, overlap: Math.ceil(panelWidth - Math.max(0, room)) };
}

/**
 * Ask YouTube or Vimeo for a video's title and thumbnail (oEmbed: no account or key needed). Returns {} when
 * there is nothing to ask or the answer is unusable; for YouTube it still returns the thumbnail it can build.
 */
export async function lookupVideoInfo(source, fetchFn = globalThis.fetch) {
  const link = encodeURIComponent(source.videoUrl);
  let endpoint;
  // YouTube's oEmbed refuses embed links (youtube.com/embed/…, youtube-nocookie.com): ask with a plain watch link.
  const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${source.source}`);
  if (source.provider === "youtube") endpoint = `https://www.youtube.com/oembed?format=json&url=${watch}`;
  else if (source.provider === "vimeo") endpoint = `https://vimeo.com/api/oembed.json?url=${link}`;
  else return {};
  try {
    const response = await fetchFn(endpoint);
    if (response?.ok) {
      const data = await response.json();
      if (typeof data?.title === "string" && data.title.trim()) {
        return { title: data.title, thumb: typeof data.thumbnail_url === "string" ? data.thumbnail_url : "" };
      }
    }
  } catch (_) { /* Offline, blocked or bad JSON: fall through to the fallback. */ }
  return source.provider === "youtube" ? { thumb: `https://i.ytimg.com/vi/${encodeURIComponent(source.source)}/mqdefault.jpg` } : {};
}
