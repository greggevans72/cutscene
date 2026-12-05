import test from "node:test";
import assert from "node:assert/strict";
import { captionsControl, toggleCaptions } from "../scripts/captions.js";

const yt = (extra = {}) => ({ provider: "youtube", source: "aqz-KE-bpKQ", embedUrl: "", videoUrl: "https://youtu.be/aqz-KE-bpKQ", time: 0, playing: false, updatedAt: 1, ...extra });
const file = (extra = {}) => ({ provider: "file", source: "a.webm", embedUrl: "", videoUrl: "a.webm", time: 0, playing: false, updatedAt: 1, ...extra });
const blank = { provider: "", source: "", embedUrl: "", videoUrl: "", time: 0, playing: false, updatedAt: 0 };

test("captionsControl: off by default for a YouTube or Vimeo video", () => {
  assert.deepEqual(captionsControl(yt(), yt(), false), { hidden: false, disabled: false, pressed: false });
  assert.deepEqual(captionsControl(yt({ provider: "vimeo", source: "https://vimeo.com/1" }), yt({ provider: "vimeo", source: "https://vimeo.com/1" }), false), { hidden: false, disabled: false, pressed: false });
});

test("captionsControl: pressed when the table has captions on", () => {
  assert.equal(captionsControl(yt(), yt({ captions: true }), false).pressed, true);
});

test("captionsControl: hidden for video files, Drive's fallback viewer and no video", () => {
  assert.equal(captionsControl(file(), file(), false).hidden, true);
  assert.equal(captionsControl(yt({ provider: "drive" }), yt({ provider: "drive" }), true).hidden, true);
  assert.equal(captionsControl(blank, blank, false).hidden, true);
});

test("captionsControl: in a preview it follows the table's setting, and is disabled with no table video", () => {
  assert.deepEqual(captionsControl(yt(), file({ captions: true }), false), { hidden: false, disabled: false, pressed: true });
  assert.deepEqual(captionsControl(yt(), blank, false), { hidden: false, disabled: true, pressed: false });
});

test("toggleCaptions flips captions and keeps the position and clock", () => {
  const state = yt({ time: 12, playing: true, updatedAt: 500 });
  const on = toggleCaptions(state);
  assert.deepEqual(on, { ...state, captions: true });
  assert.equal(toggleCaptions(on).captions, false);
  assert.equal(state.captions, undefined);
});
