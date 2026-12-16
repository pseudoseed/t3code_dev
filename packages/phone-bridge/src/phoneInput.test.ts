import { describe, expect, it } from "vite-plus/test";
import { panelMessage, readPanelMessage, viewerRequests } from "./phoneInput.ts";

const TOUCH = 0x03;
const BUTTON = 0x04;
const KEY = 0x06;

describe("panel input", () => {
  it("reads the panel's touch, button and key messages", () => {
    expect(readPanelMessage(panelMessage(TOUCH, { type: "begin", x: 0.25, y: 0.5 }))).toEqual({
      kind: "touch",
      phase: "begin",
      x: 0.25,
      y: 0.5,
    });
    expect(readPanelMessage(panelMessage(BUTTON, { button: "home" }))).toEqual({
      kind: "button",
      name: "home",
    });
    expect(readPanelMessage(panelMessage(KEY, { type: "down", usage: 4 }))).toEqual({
      kind: "key",
      phase: "down",
      usage: 4,
    });
  });

  it("keeps a touch on the screen and drops what a phone cannot do", () => {
    expect(readPanelMessage(panelMessage(TOUCH, { type: "move", x: 1.4, y: -2 }))).toMatchObject({
      x: 1,
      y: 0,
    });
    expect(readPanelMessage(panelMessage(TOUCH, { type: "begin", x: "0.5", y: 0.5 }))).toBeNull();
    expect(readPanelMessage(panelMessage(BUTTON, { button: "erase" }))).toBeNull();
    expect(readPanelMessage(panelMessage(0x07, { orientation: "landscape_left" }))).toBeNull();
    expect(readPanelMessage(Uint8Array.of(TOUCH, 0x7b))).toBeNull();
  });

  it("turns a touch into the viewer's contact and release on its 0 to 65535 scale", () => {
    const held = new Set<number>();
    expect(viewerRequests({ kind: "touch", phase: "move", x: 0.5, y: 1 }, held)).toEqual([
      { path: "/touch", body: { type: "contact", x: 32768, y: 65535 } },
    ]);
    expect(viewerRequests({ kind: "touch", phase: "end", x: 0, y: 0 }, held)).toEqual([
      { path: "/touch", body: { type: "release", x: 0, y: 0 } },
    ]);
  });

  it("opens the app switcher with two presses of Home", () => {
    expect(viewerRequests({ kind: "button", name: "app_switcher" }, new Set())).toEqual([
      { path: "/button", body: { name: "home", state: "press" } },
      { path: "/button", body: { name: "home", state: "press" } },
    ]);
  });

  it("sends the whole set of held keys on every key change", () => {
    const held = new Set<number>();
    viewerRequests({ kind: "key", phase: "down", usage: 225 }, held);
    expect(viewerRequests({ kind: "key", phase: "down", usage: 4 }, held)).toEqual([
      { path: "/key", body: { usages: [225, 4] } },
    ]);
    expect(viewerRequests({ kind: "key", phase: "up", usage: 225 }, held)).toEqual([
      { path: "/key", body: { usages: [4] } },
    ]);
  });
});
