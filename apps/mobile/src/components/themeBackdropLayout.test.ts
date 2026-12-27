import { describe, expect, it } from "vite-plus/test";
import { resolveThemeSceneFrame, SCENE_ASPECT } from "./themeBackdropLayout";

describe("resolveThemeSceneFrame", () => {
  it("scales Gibson scenes to cover and center horizontally inside portrait phone panes", () => {
    const frame = resolveThemeSceneFrame({
      themeId: "pc-gibson-95-v4",
      window: { width: 390, height: 844 },
      pane: { width: 390, height: 844 },
      origin: { x: 0, y: 0 },
      inspector: false,
    });
    expect(frame.height).toBe(844);
    expect(frame.width).toBeCloseTo(844 * SCENE_ASPECT, 4);
    expect(frame.top).toBe(0);
    // Scene center lands at exact horizontal midpoint of the chat pane.
    expect((frame.left ?? 0) + frame.width / 2).toBeCloseTo(195, 4);
  });

  it("centers Gibson scenes inside the iPad split chat pane without shifting right", () => {
    const frame = resolveThemeSceneFrame({
      themeId: "pc-gibson-95-v3",
      window: { width: 834, height: 1210 },
      pane: { width: 554, height: 1210 },
      origin: { x: 280, y: 0 },
      inspector: false,
    });
    expect(frame.height).toBe(1210);
    expect(frame.width).toBeCloseTo(1210 * SCENE_ASPECT, 4);
    expect(frame.top).toBe(0);
    expect((frame.left ?? 0) + frame.width / 2).toBeCloseTo(277, 4);
  });

  it("centers Gibson scenes inside the visible column area when a native split backdrop spans beneath a sidebar", () => {
    const frame = resolveThemeSceneFrame({
      themeId: "pc-gibson-95-v4",
      window: { width: 834, height: 1210 },
      pane: { width: 834, height: 1210 },
      origin: { x: 0, y: 0 },
      inspector: false,
      horizontalInsets: { left: 280, right: 0 },
    });
    expect(frame.height).toBe(1210);
    expect(frame.top).toBe(0);
    // Visible chat column is x=280..834 (midpoint 557), while the scene still bleeds past 0 and 834.
    expect((frame.left ?? 0) + frame.width / 2).toBeCloseTo(557, 4);
    expect(frame.left ?? 0).toBeLessThanOrEqual(0);
    expect((frame.left ?? 0) + frame.width).toBeGreaterThanOrEqual(834);
  });

  it("fills wide landscape viewports by width and anchors the PCB floor to the bottom", () => {
    const frame = resolveThemeSceneFrame({
      themeId: "pc-gibson-95-pcb",
      window: { width: 844, height: 390 },
      pane: { width: 844, height: 390 },
      origin: { x: 0, y: 0 },
      inspector: false,
    });
    expect(frame.width).toBe(844);
    expect(frame.height).toBeCloseTo(844 / SCENE_ASPECT, 4);
    expect(frame.left).toBe(0);
    expect((frame.top ?? 0) + frame.height).toBeCloseTo(390, 4);
  });

  it("preserves bottom-right window alignment for non-Gibson corner scenes", () => {
    const frame = resolveThemeSceneFrame({
      themeId: "group-b",
      window: { width: 834, height: 1210 },
      pane: { width: 554, height: 1210 },
      origin: { x: 280, y: 0 },
      inspector: false,
    });
    const expectedWidth = 1210 * 0.8;
    expect(frame.width).toBeCloseTo(expectedWidth, 4);
    expect(frame.left).toBeCloseTo(834 - expectedWidth - 280, 4);
    expect(frame.top).toBeCloseTo(1210 - expectedWidth / SCENE_ASPECT, 4);
  });
});
