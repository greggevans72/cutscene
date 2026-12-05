import test from "node:test";
import assert from "node:assert/strict";
import {
  HISTORY_LIMIT, PANEL_WIDTH, historyKey, fallbackTitle, addToHistory, removeFromHistory,
  updateEntryInfo, formatUsedDate, panelPlacement, lookupVideoInfo, rowStatus
} from "../scripts/history.js";

const yt = (id, href) => ({ provider: "youtube", source: id, embedUrl: "", videoUrl: href });
const vimeo = href => ({ provider: "vimeo", source: href, embedUrl: "", videoUrl: href });
const drive = id => ({ provider: "drive", source: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, embedUrl: `https://drive.google.com/file/d/${id}/preview`, videoUrl: `https://drive.google.com/file/d/${id}/view?usp=sharing` });
const file = path => ({ provider: "file", source: path, embedUrl: "", videoUrl: path });
const entry = (key, usedAt, extra = {}) => ({ key, url: key, provider: "file", title: key, thumb: "", usedAt, infoFound: false, ...extra });

test("constants", () => {
  assert.equal(HISTORY_LIMIT, 50);
  assert.equal(PANEL_WIDTH, 272);
});

test("historyKey: the same YouTube video written three ways is one key", () => {
  assert.equal(historyKey(yt("Qm4bY7pT1xE", "https://youtu.be/Qm4bY7pT1xE")), "youtube:Qm4bY7pT1xE");
  assert.equal(historyKey(yt("Qm4bY7pT1xE", "https://www.youtube.com/watch?v=Qm4bY7pT1xE&t=30")), "youtube:Qm4bY7pT1xE");
  assert.equal(historyKey(yt("Qm4bY7pT1xE", "https://www.youtube.com/shorts/Qm4bY7pT1xE")), "youtube:Qm4bY7pT1xE");
});

test("historyKey: Vimeo by number, Drive by file ID, files by link", () => {
  assert.equal(historyKey(vimeo("https://vimeo.com/893301245")), "vimeo:893301245");
  assert.equal(historyKey(vimeo("https://player.vimeo.com/video/893301245?h=abc")), "vimeo:893301245");
  assert.equal(historyKey(drive("1hR8x")), "drive:1hR8x");
  assert.equal(historyKey(file("worlds/a/dragon-reveal.webm")), "file:worlds/a/dragon-reveal.webm");
  assert.equal(historyKey({ provider: "dropbox", source: "https://www.dropbox.com/s/a/b.mp4?raw=1", embedUrl: "", videoUrl: "https://www.dropbox.com/s/a/b.mp4?dl=0" }), "dropbox:https://www.dropbox.com/s/a/b.mp4?dl=0");
});

test("fallbackTitle", () => {
  assert.equal(fallbackTitle(yt("x", "https://youtu.be/x")), "YouTube video");
  assert.equal(fallbackTitle(vimeo("https://vimeo.com/1")), "Vimeo video");
  assert.equal(fallbackTitle(drive("1hR8x")), "Google Drive video");
  assert.equal(fallbackTitle(file("https://cdn.example.com/v/Harbor%20flyover.mp4?sig=1")), "Harbor flyover.mp4");
  assert.equal(fallbackTitle(file("worlds/a/dragon-reveal.webm")), "dragon-reveal.webm");
  assert.equal(fallbackTitle(file("https://cdn.example.com/")), "Video file");
});

test("addToHistory: a new entry goes first", () => {
  const list = [entry("a", 1)];
  assert.deepEqual(addToHistory(list, entry("b", 2)).map(e => e.key), ["b", "a"]);
});

test("addToHistory: an existing video moves to the top with the new link and time", () => {
  const list = [entry("a", 3), entry("b", 2), entry("c", 1)];
  const result = addToHistory(list, entry("c", 9, { url: "new-link" }));
  assert.deepEqual(result.map(e => e.key), ["c", "a", "b"]);
  assert.equal(result[0].usedAt, 9);
  assert.equal(result[0].url, "new-link");
});

test("addToHistory: the 51st video drops the oldest", () => {
  const list = Array.from({ length: 50 }, (_, i) => entry(`k${i}`, 100 - i));
  const result = addToHistory(list, entry("new", 200));
  assert.equal(result.length, 50);
  assert.equal(result[0].key, "new");
  assert.equal(result.at(-1).key, "k48");
});

test("addToHistory: a looked-up title survives re-adding with a fallback", () => {
  const list = [entry("youtube:x", 1, { title: "The Sunken Bell", thumb: "t.jpg", infoFound: true })];
  const result = addToHistory(list, entry("youtube:x", 5, { title: "YouTube video" }));
  assert.equal(result[0].title, "The Sunken Bell");
  assert.equal(result[0].thumb, "t.jpg");
  assert.equal(result[0].infoFound, true);
  assert.equal(result[0].usedAt, 5);
});

test("addToHistory: does not change the list it is given", () => {
  const list = [entry("a", 2), entry("b", 1)];
  const copy = structuredClone(list);
  addToHistory(list, entry("b", 3));
  assert.deepEqual(list, copy);
});

test("removeFromHistory removes only that video", () => {
  assert.deepEqual(removeFromHistory([entry("a", 2), entry("b", 1)], "a").map(e => e.key), ["b"]);
});

test("updateEntryInfo sets the title and thumbnail on the match only", () => {
  const result = updateEntryInfo([entry("a", 2), entry("b", 1)], "b", { title: "T", thumb: "u" });
  assert.deepEqual(result[1], { ...entry("b", 1), title: "T", thumb: "u", infoFound: true });
  assert.deepEqual(result[0], entry("a", 2));
});

test("formatUsedDate", () => {
  const today = new Date(2026, 11, 4, 15, 0);
  assert.equal(formatUsedDate(new Date(2026, 11, 4, 0, 5).getTime(), today), "Today");
  assert.equal(formatUsedDate(new Date(2026, 11, 3, 23, 59).getTime(), today), "Yesterday");
  assert.equal(formatUsedDate(new Date(2026, 10, 27, 12).getTime(), today), "Nov 27");
  assert.equal(formatUsedDate(new Date(2025, 10, 27, 12).getTime(), today), "Nov 27, 2025");
});

test("panelPlacement", () => {
  assert.deepEqual(panelPlacement({ left: 100, width: 720 }, 1920), { side: "right", overlap: 0 });
  assert.deepEqual(panelPlacement({ left: 1150, width: 720 }, 1920), { side: "left", overlap: 0 });
  assert.deepEqual(panelPlacement({ left: 200, width: 1000 }, 1366), { side: "left", overlap: 72 });
  assert.deepEqual(panelPlacement({ left: 166, width: 1000 }, 1366), { side: "right", overlap: 72 });
  assert.deepEqual(panelPlacement({ left: 0, width: 1366 }, 1366), { side: "right", overlap: 272 });
});

const answer = body => async () => ({ ok: true, status: 200, json: async () => body });

test("lookupVideoInfo: YouTube title and thumbnail", async () => {
  const calls = [];
  const link = "https://www.youtube.com/watch?v=Qm4bY7pT1xE";
  const fetchFn = async url => { calls.push(url); return answer({ title: "The Sunken Bell", thumbnail_url: "https://i.ytimg.com/vi/x/hqdefault.jpg" })(); };
  assert.deepEqual(await lookupVideoInfo(yt("Qm4bY7pT1xE", link), fetchFn), { title: "The Sunken Bell", thumb: "https://i.ytimg.com/vi/x/hqdefault.jpg" });
  assert.deepEqual(calls, [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link)}`]);
});

test("lookupVideoInfo: Vimeo title and thumbnail", async () => {
  const calls = [];
  const link = "https://vimeo.com/76979871";
  const fetchFn = async url => { calls.push(url); return answer({ title: "Vimeo thing", thumbnail_url: "https://i.vimeocdn.com/x.jpg" })(); };
  assert.deepEqual(await lookupVideoInfo(vimeo(link), fetchFn), { title: "Vimeo thing", thumb: "https://i.vimeocdn.com/x.jpg" });
  assert.deepEqual(calls, [`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(link)}`]);
});

test("lookupVideoInfo: failures", async () => {
  const refused = async () => ({ ok: false, status: 401, json: async () => ({}) });
  assert.deepEqual(await lookupVideoInfo(yt("Qm4bY7pT1xE", "https://youtu.be/Qm4bY7pT1xE"), refused), { thumb: "https://i.ytimg.com/vi/Qm4bY7pT1xE/mqdefault.jpg" });
  assert.deepEqual(await lookupVideoInfo(vimeo("https://vimeo.com/1"), async () => { throw new TypeError("offline"); }), {});
  assert.deepEqual(await lookupVideoInfo(vimeo("https://vimeo.com/1"), answer({ thumbnail_url: "x" })), {});
  let called = false;
  assert.deepEqual(await lookupVideoInfo(drive("1hR8x"), async () => { called = true; }), {});
  assert.equal(called, false);
});

test("lookupVideoInfo: YouTube embed links are looked up as a plain watch link (oEmbed refuses embed links)", async () => {
  const calls = [];
  const fetchFn = async url => { calls.push(url); return answer({ title: "T", thumbnail_url: "https://i.ytimg.com/vi/x/hqdefault.jpg" })(); };
  await lookupVideoInfo(yt("aqz-KE-bpKQ", "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?start=5"), fetchFn);
  assert.deepEqual(calls, [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=aqz-KE-bpKQ")}`]);
});

test("rowStatus: the table's row says playing or paused, with the table bar", () => {
  const marks = { boxKey: "", previewKey: "", tableKey: "youtube:a", tablePlaying: true };
  assert.deepEqual(rowStatus("youtube:a", marks), { tag: "playing", onTable: true, inBox: false });
  assert.deepEqual(rowStatus("youtube:a", { ...marks, tablePlaying: false }), { tag: "paused", onTable: true, inBox: false });
  assert.deepEqual(rowStatus("youtube:b", marks), { tag: "", onTable: false, inBox: false });
});

test("rowStatus: one tag per row, Previewing over the table over In the box", () => {
  const marks = { boxKey: "file:x", previewKey: "file:x", tableKey: "youtube:a", tablePlaying: false };
  assert.deepEqual(rowStatus("file:x", marks), { tag: "previewing", onTable: false, inBox: true });
  assert.deepEqual(rowStatus("youtube:a", { ...marks, boxKey: "youtube:a", previewKey: "" }), { tag: "paused", onTable: true, inBox: true });
  assert.deepEqual(rowStatus("file:x", { ...marks, previewKey: "" }), { tag: "box", onTable: false, inBox: true });
});

test("rowStatus: no table video, nothing in the box", () => {
  assert.deepEqual(rowStatus("youtube:a", { boxKey: "", previewKey: "", tableKey: "", tablePlaying: false }), { tag: "", onTable: false, inBox: false });
});
