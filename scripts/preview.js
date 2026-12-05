/**
 * The GM's preview: a video from the History loaded into the GM's own window only. The pure parts, with no
 * Foundry or browser globals, so they can be unit-tested with Node (`npm test`). A preview is a state object
 * in the same shape as the shared state, applied through the same player code, but never saved or sent.
 */
import { historyKey } from "./history.js";

/** The video from `source` (a sourceFromUrl() result), paused at the start. */
export function previewStateFor(source, now) {
  const { provider, source: id, embedUrl, videoUrl } = source;
  return { provider, source: id, embedUrl, videoUrl, time: 0, playing: false, updatedAt: now };
}

/** Whether `source` is the video the table is watching (however its link is written). */
export function isTableVideo(source, tableState) {
  if (!tableState?.source) return false;
  return historyKey(source) === historyKey(tableState);
}

export function togglePreview(preview, currentTime, now) {
  return { ...preview, playing: !preview.playing, time: currentTime, updatedAt: now };
}

export function restartPreview(preview, now) {
  return { ...preview, time: 0, updatedAt: now };
}

/** Button labels, so a control that acts only on the GM's preview never reads like the table's control. */
export function transportLabels(previewing, playing) {
  const play = playing ? "Pause" : "Play";
  return previewing ? { play: `${play} preview`, restart: "Restart preview" } : { play, restart: "Restart" };
}
