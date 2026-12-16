const LENGTH_BYTES = 4;
const START_CODE = Uint8Array.of(0, 0, 0, 1);

const lengthAt = (bytes: Uint8Array, offset: number) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset);

// pymobiledevice3's `display serve-web` sends video on /stream.bin as frames: a 4-byte
// big-endian length, then one flag byte, then HEVC NAL units each behind a 4-byte length.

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
