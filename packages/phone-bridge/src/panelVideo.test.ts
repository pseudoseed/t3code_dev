import { AvccDemuxer, avcCodecString } from "@t3tools/client-runtime/device/stream";
import { describe, expect, it } from "vite-plus/test";
import { panelVideoFrame, takeFlvVideo } from "./panelVideo.ts";

const join = (...parts: ReadonlyArray<Uint8Array>) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const uint = (value: number, bytes: number) =>
  Uint8Array.from({ length: bytes }, (_, index) => (value >> (8 * (bytes - 1 - index))) & 0xff);

const flvTag = (type: number, body: Uint8Array) =>
  join(
    Uint8Array.of(type),
    uint(body.byteLength, 3),
    new Uint8Array(7),
    body,
    uint(11 + body.byteLength, 4),
  );

const videoTag = (frameType: number, packetType: number, payload: ReadonlyArray<number>) =>
  flvTag(
    9,
    join(Uint8Array.of((frameType << 4) | 7, packetType, 0, 0, 0), Uint8Array.from(payload)),
  );

const description = [0x01, 0x42, 0xc0, 0x0d, 0xff, 0xe1];
const keyframe = [0, 0, 0, 2, 0x65, 0x88];
const delta = [0, 0, 0, 2, 0x41, 0x9a];

const flv = join(
  Uint8Array.of(0x46, 0x4c, 0x56, 1, 1, 0, 0, 0, 9, 0, 0, 0, 0),
  flvTag(18, Uint8Array.of(2, 0, 10)),
  videoTag(1, 0, description),
  videoTag(1, 1, keyframe),
  videoTag(2, 1, delta),
);

describe("panel video", () => {
  it("turns ffmpeg's FLV output into frames the Device panel's player reads", () => {
    const demuxer = new AvccDemuxer();
    const played = [];
    let buffered: Uint8Array = new Uint8Array();
    let atStart = true;
    // Seven-byte pieces split the file header, every tag header and every payload.
    for (let offset = 0; offset < flv.byteLength; offset += 7) {
      const taken = takeFlvVideo(join(buffered, flv.subarray(offset, offset + 7)), atStart);
      buffered = taken.rest;
      atStart = taken.atStart;
      for (const packet of taken.packets) {
        played.push(...demuxer.push(panelVideoFrame(packet.kind, packet.payload)));
      }
    }

    expect(played).toEqual([
      { type: "description", payload: Uint8Array.from(description) },
      { type: "keyframe", payload: Uint8Array.from(keyframe) },
      { type: "delta", payload: Uint8Array.from(delta) },
    ]);
    expect(avcCodecString(played[0]!.payload)).toBe("avc1.42c00d");
    expect(buffered.byteLength).toBe(0);
  });
});
