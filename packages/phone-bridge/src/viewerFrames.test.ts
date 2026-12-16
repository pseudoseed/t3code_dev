import { describe, expect, it } from "vite-plus/test";
import { readViewerFrame, takeViewerFrames, viewerFrameToAnnexB } from "./viewerFrames.ts";

const length = (value: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
};

const join = (...parts: ReadonlyArray<Uint8Array>) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const frameBody = (...units: ReadonlyArray<ReadonlyArray<number>>) =>
  join(Uint8Array.of(0), ...units.flatMap((unit) => [length(unit.length), Uint8Array.from(unit)]));

const framed = (body: Uint8Array) => join(length(body.byteLength), body);

describe("viewer video frames", () => {
  it("cuts whole frames out of a stream that arrives in pieces", () => {
    const first = frameBody([0x40, 0x01], [0x42, 0x01, 0x07]);
    const second = frameBody([0x02, 0x01, 0x09]);
    const stream = join(framed(first), framed(second));

    const early = takeViewerFrames(stream.subarray(0, first.byteLength + 6));
    expect(early.frames).toEqual([first]);

    const late = takeViewerFrames(join(early.rest, stream.subarray(first.byteLength + 6)));
    expect(late.frames).toEqual([second]);
    expect(late.rest.byteLength).toBe(0);
  });

  it("turns a frame's NAL units into Annex-B without the flag byte", () => {
    expect(viewerFrameToAnnexB(frameBody([0x40, 0x01], [0x42, 0x01, 0x07]))).toEqual(
      Uint8Array.of(0, 0, 0, 1, 0x40, 0x01, 0, 0, 0, 1, 0x42, 0x01, 0x07),
    );
  });

  it("tells video from the viewer's rotation and online notices", () => {
    const json = (type: number, body: unknown) =>
      join(Uint8Array.of(type), new TextEncoder().encode(JSON.stringify(body)));
    expect(readViewerFrame(Uint8Array.of(0, 0, 0, 0, 1, 0x26))).toEqual({
      kind: "video",
      key: true,
    });
    expect(readViewerFrame(Uint8Array.of(1, 0, 0, 0, 1, 0x02))).toEqual({
      kind: "video",
      key: false,
    });
    expect(readViewerFrame(Uint8Array.of(2, 0, 0, 0, 1, 0x26))).toEqual({
      kind: "video",
      key: true,
    });
    expect(readViewerFrame(json(4, { rotation: 90 }))).toEqual({ kind: "rotation", degrees: 90 });
    expect(readViewerFrame(json(5, { online: false }))).toEqual({ kind: "online", online: false });
    expect(readViewerFrame(json(3, { codec: "hev1.1.6.L150.B0" }))).toEqual({ kind: "other" });
    expect(readViewerFrame(join(Uint8Array.of(4), Uint8Array.of(0x7b)))).toEqual({ kind: "other" });
  });

  it("rejects a frame whose NAL length runs past its end", () => {
    expect(viewerFrameToAnnexB(join(Uint8Array.of(0), length(9), Uint8Array.of(0x40)))).toBeNull();
  });
});
