import { describe, expect, it } from "vite-plus/test";
import {
  makeStepWatch,
  STILL_FRAMES,
  takePngs,
  takeThumbs,
  thumbDifference,
} from "./screenWatch.ts";

const THUMB_PIXELS = 1000;

const thumb = (brightness: number, changedPixels = 0, changedTo = 255) => {
  const pixels = new Uint8Array(THUMB_PIXELS).fill(brightness);
  pixels.fill(changedTo, 0, changedPixels);
  return pixels;
};

const feedAll = (watch: ReturnType<typeof makeStepWatch>, thumbs: ReadonlyArray<Uint8Array>) =>
  thumbs.map((next) => watch.feed(next));

const length = (value: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
};

const join = (...parts: ReadonlyArray<Uint8Array>) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const chunk = (type: string, data: ReadonlyArray<number>) =>
  join(
    length(data.length),
    new TextEncoder().encode(type),
    Uint8Array.from(data),
    Uint8Array.of(0, 0, 0, 0),
  );

const png = (...body: ReadonlyArray<number>) =>
  join(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", [1, 2, 3]),
    chunk("IDAT", body),
    chunk("IEND", []),
  );

describe("screen watch", () => {
  it("ignores video noise and counts the share of pixels that really changed", () => {
    expect(thumbDifference(thumb(100), thumb(108))).toBe(0);
    expect(thumbDifference(thumb(100), thumb(100, 50))).toBe(0.05);
    expect(thumbDifference(thumb(100), new Uint8Array(3))).toBe(1);
  });

  it("waits for a step to change the screen, then for the screen to stop moving", () => {
    const before = thumb(40);
    const after = thumb(40, 300);
    const watch = makeStepWatch(before, true);

    expect(feedAll(watch, [before, before])).toEqual(["waiting", "waiting"]);
    expect(watch.feed(thumb(40, 150))).toBe("changed");
    expect(watch.feed(after)).toBe("changed");
    const settling = feedAll(
      watch,
      Array.from({ length: STILL_FRAMES }, () => after),
    );
    expect(settling.slice(0, -1).every((state) => state === "changed")).toBe(true);
    expect(settling.at(-1)).toBe("still");
  });

  it("does not take a blinking cursor for a reaction", () => {
    const watch = makeStepWatch(thumb(40), true);
    expect(watch.feed(thumb(40, 2))).toBe("waiting");
  });

  it("starts the still count again whenever the screen moves", () => {
    const watch = makeStepWatch(thumb(40), false);
    const frame = thumb(40, 300);
    feedAll(
      watch,
      Array.from({ length: STILL_FRAMES }, () => frame),
    );
    expect(watch.feed(thumb(40, 600))).toBe("changed");
    const moved = thumb(40, 600);
    expect(
      feedAll(
        watch,
        Array.from({ length: STILL_FRAMES }, () => moved),
      ).at(-1),
    ).toBe("still");
  });

  it("cuts fixed-size thumbs and whole PNGs out of streams that arrive in pieces", () => {
    const thumbs = takeThumbs(Uint8Array.of(1, 2, 3, 4, 5, 6, 7), 3);
    expect(thumbs.thumbs).toEqual([Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6)]);
    expect(thumbs.rest).toEqual(Uint8Array.of(7));

    const first = png(9, 9);
    const second = png(7);
    const stream = join(first, second);
    const early = takePngs(stream.subarray(0, first.byteLength + 10));
    expect(early.pngs).toEqual([first]);
    const late = takePngs(join(early.rest, stream.subarray(first.byteLength + 10)));
    expect(late.pngs).toEqual([second]);
    expect(late.rest.byteLength).toBe(0);
  });

  it("drops a stream that is not at the start of a PNG", () => {
    expect(takePngs(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9))).toEqual({
      pngs: [],
      rest: new Uint8Array(),
    });
  });
});
