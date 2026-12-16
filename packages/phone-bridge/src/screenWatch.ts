// The bridge watches the phone through tiny grayscale copies of each video picture
// ("thumbs"). Comparing them tells it, without a model, whether a step changed the screen
// and when the screen has stopped moving.

/** A pixel counts as changed when its brightness moves by more than this (of 255). */
const PIXEL_TOLERANCE = 14;
/** The screen changed when at least this share of its pixels did. A blinking cursor is below it. */
export const CHANGE_SHARE = 0.004;
/** The screen is still when this many pictures in a row match the one before. About 0.2 s. */
export const STILL_FRAMES = 12;

/** The share of pixels that differ between two thumbs of the same size. */
export const thumbDifference = (left: Uint8Array, right: Uint8Array) => {
  if (left.byteLength !== right.byteLength || left.byteLength === 0) return 1;
  let changed = 0;
  for (let index = 0; index < left.byteLength; index++) {
    if (Math.abs(left[index]! - right[index]!) > PIXEL_TOLERANCE) changed += 1;
  }
  return changed / left.byteLength;
};

export type WatchState = "waiting" | "changed" | "still";

/**
 * Follows one step. `waiting` until a thumb differs from `baseline`; `changed` while the
 * screen moves; `still` once it has stopped. With `expectChange` false it only waits for still.
 */
export const makeStepWatch = (baseline: Uint8Array, expectChange: boolean) => {
  let state: WatchState = expectChange ? "waiting" : "changed";
  let previous = baseline;
  let quiet = 0;
  return {
    state: () => state,
    feed(thumb: Uint8Array): WatchState {
      if (state === "waiting") {
        if (thumbDifference(baseline, thumb) >= CHANGE_SHARE) state = "changed";
      } else if (state === "changed") {
        quiet = thumbDifference(previous, thumb) < CHANGE_SHARE ? quiet + 1 : 0;
        if (quiet >= STILL_FRAMES) state = "still";
      }
      previous = thumb;
      return state;
    },
  };
};

/** Cuts whole fixed-size thumbs off the front of ffmpeg's raw output. */
export const takeThumbs = (buffered: Uint8Array, size: number) => {
  const thumbs: Array<Uint8Array> = [];
  let offset = 0;
  while (offset + size <= buffered.byteLength) {
    thumbs.push(buffered.slice(offset, offset + size));
    offset += size;
  }
  return { thumbs, rest: buffered.subarray(offset) };
};

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const PNG_CHUNK_OVERHEAD = 12;
const PNG_END = 0x49454e44;

/** Cuts whole PNG files off the front of a stream of PNGs written one after another. */
export const takePngs = (buffered: Uint8Array) => {
  const pngs: Array<Uint8Array> = [];
  const view = new DataView(buffered.buffer, buffered.byteOffset, buffered.byteLength);
  let start = 0;
  for (;;) {
    if (start + PNG_SIGNATURE.byteLength > buffered.byteLength) break;
    if (!PNG_SIGNATURE.every((byte, index) => buffered[start + index] === byte)) {
      // Not at a PNG: the stream is out of step, so drop what is buffered.
      return { pngs, rest: new Uint8Array() };
    }
    let offset = start + PNG_SIGNATURE.byteLength;
    let end = -1;
    while (offset + PNG_CHUNK_OVERHEAD <= buffered.byteLength) {
      const next = offset + PNG_CHUNK_OVERHEAD + view.getUint32(offset);
      if (next > buffered.byteLength) break;
      if (view.getUint32(offset + 4) === PNG_END) {
        end = next;
        break;
      }
      offset = next;
    }
    if (end < 0) break;
    pngs.push(buffered.slice(start, end));
    start = end;
  }
  return { pngs, rest: buffered.subarray(start) };
};
