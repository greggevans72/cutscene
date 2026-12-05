import test from "node:test";
import assert from "node:assert/strict";
import { previewStateFor, isTableVideo, togglePreview, restartPreview, transportLabels } from "../scripts/preview.js";

const yt = (id, href) => ({ provider: "youtube", source: id, embedUrl: "", videoUrl: href });
const vimeo = href => ({ provider: "vimeo", source: href, embedUrl: "", videoUrl: href });
const table = (source, extra = {}) => ({ ...source, time: 40, playing: true, updatedAt: 500, ...extra });

test("previewStateFor: the video, paused at the start", () => {
  const link = "https://youtu.be/aqz-KE-bpKQ";
  assert.deepEqual(previewStateFor(yt("aqz-KE-bpKQ", link), 1000), {
    provider: "youtube", source: "aqz-KE-bpKQ", embedUrl: "", videoUrl: link, time: 0, playing: false, updatedAt: 1000
  });
});

test("isTableVideo", () => {
  const tableState = table(yt("aqz-KE-bpKQ", "https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=30"));
  assert.equal(isTableVideo(yt("aqz-KE-bpKQ", "https://youtu.be/aqz-KE-bpKQ"), tableState), true);
  assert.equal(isTableVideo(yt("dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ"), tableState), false);
  assert.equal(isTableVideo(yt("aqz-KE-bpKQ", "https://youtu.be/aqz-KE-bpKQ"), { provider: "", source: "", embedUrl: "", videoUrl: "" }), false);
  assert.equal(isTableVideo(vimeo("https://vimeo.com/76979871"), tableState), false);
});

test("togglePreview plays and pauses locally from where it is", () => {
  const paused = previewStateFor(yt("x", "https://youtu.be/x"), 1000);
  const copy = structuredClone(paused);
  const playing = togglePreview(paused, 12.5, 2000);
  assert.equal(playing.playing, true);
  assert.equal(playing.time, 12.5);
  assert.equal(playing.updatedAt, 2000);
  assert.deepEqual(paused, copy);
  const again = togglePreview(playing, 20, 3000);
  assert.equal(again.playing, false);
  assert.equal(again.time, 20);
});

test("restartPreview goes back to 0 and keeps playing or paused", () => {
  const playing = togglePreview(previewStateFor(yt("x", "https://youtu.be/x"), 1000), 12.5, 2000);
  const restarted = restartPreview(playing, 3000);
  assert.equal(restarted.time, 0);
  assert.equal(restarted.updatedAt, 3000);
  assert.equal(restarted.playing, true);
});

test("transportLabels", () => {
  assert.deepEqual(transportLabels(false, false), { play: "Play", restart: "Restart" });
  assert.deepEqual(transportLabels(false, true), { play: "Pause", restart: "Restart" });
  assert.deepEqual(transportLabels(true, false), { play: "Play preview", restart: "Restart preview" });
  assert.deepEqual(transportLabels(true, true), { play: "Pause preview", restart: "Restart preview" });
});
