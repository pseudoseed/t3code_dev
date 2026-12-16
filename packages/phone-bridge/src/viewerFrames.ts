const LENGTH_BYTES = 4;
const START_CODE = Uint8Array.of(0, 0, 0, 1);

const lengthAt = (bytes: Uint8Array, offset: number) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset);

// pymobiledevice3's `display serve-web` sends /stream.bin as frames: a 4-byte big-endian
// length, then one type byte. Types 0 (keyframe), 1 (delta) and 2 (keyframe after a reset)
// carry HEVC NAL units each behind a 4-byte length; 4 and 5 carry JSON.
const VIEWER_KEYFRAME = 0;
const VIEWER_DELTA = 1;
const VIEWER_RESET_KEYFRAME = 2;
const VIEWER_ROTATION = 4;
const VIEWER_ONLINE = 5;

export type ViewerMessage =
  | { readonly kind: "video"; readonly key: boolean }
  | { readonly kind: "rotation"; readonly degrees: number }
  | { readonly kind: "online"; readonly online: boolean }
  | { readonly kind: "other" };

const jsonBody = (frame: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(frame.subarray(1)));
  } catch {
    return null;
  }
};

const field = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;

/** What one frame of /stream.bin is. */
export const readViewerFrame = (frame: Uint8Array): ViewerMessage => {
  const type = frame[0];
  if (type === VIEWER_KEYFRAME || type === VIEWER_RESET_KEYFRAME)
    return { kind: "video", key: true };
  if (type === VIEWER_DELTA) return { kind: "video", key: false };
  if (type === VIEWER_ROTATION) {
    const degrees = field(jsonBody(frame), "rotation");
    return typeof degrees === "number" ? { kind: "rotation", degrees } : { kind: "other" };
  }
  if (type === VIEWER_ONLINE) {
    const online = field(jsonBody(frame), "online");
    return typeof online === "boolean" ? { kind: "online", online } : { kind: "other" };
  }
  return { kind: "other" };
};

/** Cuts whole frames off the front of what has arrived and returns the unfinished tail. */
export const takeViewerFrames = (buffered: Uint8Array) => {
  const frames: Array<Uint8Array> = [];
  let offset = 0;
  while (offset + LENGTH_BYTES <= buffered.byteLength) {
    const end = offset + LENGTH_BYTES + lengthAt(buffered, offset);
    if (end > buffered.byteLength) break;
    frames.push(buffered.subarray(offset + LENGTH_BYTES, end));
    offset = end;
  }
  return { frames, rest: buffered.subarray(offset) };
};

/** One frame as Annex-B, the form ffmpeg reads. Null when its NAL lengths do not add up. */
export const viewerFrameToAnnexB = (frame: Uint8Array) => {
  const units: Array<Uint8Array> = [];
  let offset = 1;
  while (offset < frame.byteLength) {
    if (offset + LENGTH_BYTES > frame.byteLength) return null;
    const start = offset + LENGTH_BYTES;
    const end = start + lengthAt(frame, offset);
    if (end === start || end > frame.byteLength) return null;
    units.push(frame.subarray(start, end));
    offset = end;
  }
  if (units.length === 0) return null;
  const annexB = new Uint8Array(
    units.reduce((total, unit) => total + START_CODE.byteLength + unit.byteLength, 0),
  );
  let written = 0;
  for (const unit of units) {
    annexB.set(START_CODE, written);
    annexB.set(unit, written + START_CODE.byteLength);
    written += START_CODE.byteLength + unit.byteLength;
  }
  return annexB;
};
