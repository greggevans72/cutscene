/**
 * Captions (CC) for the whole table: off for every new video, turned on or off by the GM and saved in the
 * shared state as `captions`. Pure parts only, with no Foundry or browser globals, so they can be unit-tested.
 */

const CAPTION_PROVIDERS = new Set(["youtube", "vimeo"]);

/**
 * How the GM's CC button looks. `shown` is the state on the GM's screen (a preview or the table's video),
 * `table` the shared state; `fallback` is true when a host's own viewer is showing (no captions control).
 */
export function captionsControl(shown, table, fallback) {
  const hidden = !shown?.source || !CAPTION_PROVIDERS.has(shown.provider) || Boolean(fallback);
  return { hidden, disabled: !table?.source, pressed: Boolean(table?.captions) };
}

/** The shared state with captions flipped; the position and clock stay as they are. */
export function toggleCaptions(state) {
  return { ...state, captions: !state.captions };
}
