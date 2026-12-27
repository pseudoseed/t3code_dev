import { describe, expect, it } from "vite-plus/test";

import {
  GIBSON_DISK_KEYFRAMES,
  GIBSON_HOP_KEYFRAMES,
  GIBSON_PATCH_FRAMES,
  GIBSON_PCB_PULSES,
  GIBSON_SCENE_SIZE,
  GIBSON_THEME_IDS,
  isGibsonThemeId,
  resolveGibsonBackdropPlan,
  resolveGibsonComposerStrip,
  sampleGibsonDisk,
  sampleGibsonHop,
  sampleGibsonPatchCol,
  sampleGibsonTracePoint,
} from "./gibsonTheme.js";

describe("gibsonTheme", () => {
  it("recognizes only the three bundled Gibson theme ids", () => {
    for (const id of GIBSON_THEME_IDS) {
      expect(isGibsonThemeId(id)).toBe(true);
    }
    expect(isGibsonThemeId(undefined)).toBe(false);
    expect(isGibsonThemeId("gibson-95-v4")).toBe(false);
    expect(isGibsonThemeId("group-b")).toBe(false);
  });

  it("gates composer strip visibility, banner width, and animation state cleanly", () => {
    expect(
      resolveGibsonComposerStrip({
        themeId: "pc-gibson-95-v4",
        visible: true,
        composerWidth: 360,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ rendered: true, showBanner: true, animate: true });

    expect(
      resolveGibsonComposerStrip({
        themeId: "pc-gibson-95-v4",
        visible: true,
        composerWidth: 260,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ rendered: true, showBanner: false, animate: true });

    expect(
      resolveGibsonComposerStrip({
        themeId: "pc-gibson-95-v4",
        visible: true,
        composerWidth: 360,
        appActive: true,
        reducedMotion: true,
      }),
    ).toEqual({ rendered: true, showBanner: true, animate: false });

    expect(
      resolveGibsonComposerStrip({
        themeId: "pc-gibson-95-v4",
        visible: true,
        composerWidth: 360,
        appActive: false,
        reducedMotion: false,
      }),
    ).toEqual({ rendered: true, showBanner: true, animate: false });

    expect(
      resolveGibsonComposerStrip({
        themeId: "pc-gibson-95-v4",
        visible: false,
        composerWidth: 360,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ rendered: false, showBanner: false, animate: false });

    expect(
      resolveGibsonComposerStrip({
        themeId: "group-b",
        visible: true,
        composerWidth: 360,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ rendered: false, showBanner: false, animate: false });
  });

  it("selects backdrop animation layers per Gibson variant and skips panels or paused states", () => {
    expect(
      resolveGibsonBackdropPlan({
        themeId: "pc-gibson-95-v4",
        isPanel: false,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ themeId: "pc-gibson-95-v4", showTowerLights: true, showPcbPulses: true });

    expect(
      resolveGibsonBackdropPlan({
        themeId: "pc-gibson-95-v3",
        isPanel: false,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ themeId: "pc-gibson-95-v3", showTowerLights: true, showPcbPulses: false });

    expect(
      resolveGibsonBackdropPlan({
        themeId: "pc-gibson-95-pcb",
        isPanel: false,
        appActive: true,
        reducedMotion: false,
      }),
    ).toEqual({ themeId: "pc-gibson-95-pcb", showTowerLights: false, showPcbPulses: true });

    expect(
      resolveGibsonBackdropPlan({
        themeId: "pc-gibson-95-v4",
        isPanel: true,
        appActive: true,
        reducedMotion: false,
      }),
    ).toBeNull();
    expect(
      resolveGibsonBackdropPlan({
        themeId: "pc-gibson-95-v4",
        isPanel: false,
        appActive: false,
        reducedMotion: false,
      }),
    ).toBeNull();
    expect(
      resolveGibsonBackdropPlan({
        themeId: "pc-gibson-95-v4",
        isPanel: false,
        appActive: true,
        reducedMotion: true,
      }),
    ).toBeNull();
    expect(
      resolveGibsonBackdropPlan({
        themeId: "group-b",
        isPanel: false,
        appActive: true,
        reducedMotion: false,
      }),
    ).toBeNull();
  });

  it("keeps patch, hop, and disk keyframes monotonically ordered", () => {
    for (let i = 1; i < GIBSON_PATCH_FRAMES.length; i += 1) {
      expect(GIBSON_PATCH_FRAMES[i]!.at).toBeGreaterThan(GIBSON_PATCH_FRAMES[i - 1]!.at);
    }
    for (let i = 1; i < GIBSON_HOP_KEYFRAMES.length; i += 1) {
      expect(GIBSON_HOP_KEYFRAMES[i]!.at).toBeGreaterThan(GIBSON_HOP_KEYFRAMES[i - 1]!.at);
    }
    for (let i = 1; i < GIBSON_DISK_KEYFRAMES.length; i += 1) {
      expect(GIBSON_DISK_KEYFRAMES[i]!.at).toBeGreaterThan(GIBSON_DISK_KEYFRAMES[i - 1]!.at);
    }
  });

  it("samples Patch sprite frames across catch, blink, and twinkle", () => {
    expect(sampleGibsonPatchCol(0)).toBe(0);
    expect(sampleGibsonPatchCol(0.32)).toBe(8);
    expect(sampleGibsonPatchCol(0.37)).toBe(12);
    expect(sampleGibsonPatchCol(0.776)).toBe(15);
    expect(sampleGibsonPatchCol(0.95)).toBe(0);
  });

  it("moves the floppy disk left-to-right and hides it after Patch catches it", () => {
    const start = sampleGibsonDisk(0.03, 400);
    const mid = sampleGibsonDisk(0.24, 400);
    const caught = sampleGibsonDisk(0.5, 400);
    expect(start.opacity).toBe(1);
    expect(mid.translateX).toBeGreaterThan(start.translateX);
    expect(caught.opacity).toBe(0);
  });

  it("keeps Patch hop keyframes valid across the cycle", () => {
    expect(sampleGibsonHop(0)).toEqual({ translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 });
    expect(sampleGibsonHop(0.368).translateY).toBeLessThan(0);
    expect(sampleGibsonHop(1)).toEqual({ translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 });
  });

  it("projects V4 and PCB traces onto the floor of the 2304x1536 scene", () => {
    const configs = [
      GIBSON_PCB_PULSES["pc-gibson-95-v4"],
      GIBSON_PCB_PULSES["pc-gibson-95-pcb"],
    ] as const;
    for (const config of configs) {
      expect(config.traces.length).toBeGreaterThan(0);
      for (const trace of config.traces) {
        expect(trace.length).toBeGreaterThan(100);
        expect(trace.pathD.startsWith("M ")).toBe(true);
        const start = sampleGibsonTracePoint(trace, 0);
        const end = sampleGibsonTracePoint(trace, 1);
        expect(start.y).toBeGreaterThan(GIBSON_SCENE_SIZE.height * 0.55);
        expect(end.y).toBeLessThanOrEqual(GIBSON_SCENE_SIZE.height);
        expect(end.x).toBeGreaterThanOrEqual(0);
        expect(end.x).toBeLessThanOrEqual(GIBSON_SCENE_SIZE.width);
      }
    }
  });
});
