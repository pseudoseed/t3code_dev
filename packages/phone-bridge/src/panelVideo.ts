const FILE_HEADER_BYTES = 13;
const TAG_HEADER_BYTES = 11;
const TRAILER_BYTES = 4;
const VIDEO_TAG = 9;
const VIDEO_PREFIX_BYTES = 5;
const H264 = 7;

// The Device panel reads stream.avcc as frames: a 4-byte big-endian length, a 1-byte tag,
// then the payload. These are the tags its player acts on.
const PANEL_TAGS = { description: 1, keyframe: 2, delta: 3 } as const;

export type PanelVideoKind = keyof typeof PANEL_TAGS;

const uint24At = (bytes: Uint8Array, offset: number) =>
  (bytes[offset]! << 16) | (bytes[offset + 1]! << 8) | bytes[offset + 2]!;

// ffmpeg's FLV output carries H.264 the way the panel wants it: the decoder description
// first, then one tag per picture with length-prefixed NAL units and a keyframe marker.

/** Reads H.264 packets off the front of ffmpeg's FLV output. `atStart` is true until the file header has been read. */
export const takeFlvVideo = (buffered: Uint8Array, atStart: boolean) => {
  const packets: Array<{ readonly kind: PanelVideoKind; readonly payload: Uint8Array }> = [];
  if (atStart && buffered.byteLength < FILE_HEADER_BYTES) {
    return { packets, rest: buffered, atStart };
  }
  let offset = atStart ? FILE_HEADER_BYTES : 0;
  while (offset + TAG_HEADER_BYTES <= buffered.byteLength) {
    const body = offset + TAG_HEADER_BYTES;
    const end = body + uint24At(buffered, offset + 1);
    if (end + TRAILER_BYTES > buffered.byteLength) break;
    if (
      buffered[offset] === VIDEO_TAG &&
      end - body > VIDEO_PREFIX_BYTES &&
      (buffered[body]! & 0x0f) === H264
    ) {
      const payload = buffered.subarray(body + VIDEO_PREFIX_BYTES, end);
      if (buffered[body + 1] === 0) packets.push({ kind: "description", payload });
      else if (buffered[body + 1] === 1)
        packets.push({ kind: buffered[body]! >> 4 === 1 ? "keyframe" : "delta", payload });
    }
    offset = end + TRAILER_BYTES;
  }
  return { packets, rest: buffered.subarray(offset), atStart: false };
};

/** One frame of the panel's stream.avcc. */
export const panelVideoFrame = (kind: PanelVideoKind, payload: Uint8Array) => {
  const frame = new Uint8Array(5 + payload.byteLength);
  new DataView(frame.buffer).setUint32(0, 1 + payload.byteLength);
  frame[4] = PANEL_TAGS[kind];
  frame.set(payload, 5);
  return frame;
};
