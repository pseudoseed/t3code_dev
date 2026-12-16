import { describe, expect, it } from "vite-plus/test";
import { keyStrokes, strokeKeySets } from "./phoneKeys.ts";

const LEFT_SHIFT = 0xe1;

describe("phone typing", () => {
  it("turns text into US keyboard strokes, with shift where a key needs it", () => {
    expect(keyStrokes("aZ 0!\n")).toEqual({
      ok: true,
      strokes: [
        { usage: 0x04, shift: false },
        { usage: 0x1d, shift: true },
        { usage: 0x2c, shift: false },
        { usage: 0x27, shift: false },
        { usage: 0x1e, shift: true },
        { usage: 0x28, shift: false },
      ],
    });
  });

  it("names the first character a hardware keyboard cannot type", () => {
    expect(keyStrokes("café ok")).toEqual({ ok: false, character: "é" });
  });

  it("holds shift around a shifted key and lets every key go", () => {
    expect(strokeKeySets({ usage: 0x04, shift: false })).toEqual([[0x04], []]);
    expect(strokeKeySets({ usage: 0x1e, shift: true })).toEqual([
      [LEFT_SHIFT],
      [LEFT_SHIFT, 0x1e],
      [LEFT_SHIFT],
      [],
    ]);
  });
});
