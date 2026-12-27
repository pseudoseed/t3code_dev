import { themeContrastRatio } from "@t3tools/shared/themeColors";
import { MOBILE_THEME_IDS, type MobileThemeId } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";
import { flattenThemeColor } from "../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../lib/mobileThemeVariables";
import { createLiveActivityTheme, createWidgetTheme } from "./widgetTheme";

function parseHexRgb(hex: string) {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  expect(match, `expected hex color, got ${hex}`).not.toBeNull();
  return {
    r: Number.parseInt(match![1]!, 16),
    g: Number.parseInt(match![2]!, 16),
    b: Number.parseInt(match![3]!, 16),
  };
}

function contrastAgainst(fgHex: string, bgHex: string): number {
  return themeContrastRatio(parseHexRgb(fgHex), parseHexRgb(bgHex));
}

function rgbHue(hex: string): number {
  const rgb = parseHexRgb(hex);
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let hue = 0;
  if (max === r) hue = (((g - b) / delta) % 6) * 60;
  else if (max === g) hue = ((b - r) / delta + 2) * 60;
  else hue = ((r - g) / delta + 4) * 60;
  return hue < 0 ? hue + 360 : hue;
}

describe("createWidgetTheme", () => {
  it("derives readable contrast-checked palettes across every built-in mobile theme", () => {
    for (const themeId of MOBILE_THEME_IDS) {
      const theme = createWidgetTheme(
        "system",
        {
          light: getMobileThemeRuntimeVariables(themeId, "light", "ios"),
          dark: getMobileThemeRuntimeVariables(themeId, "dark", "ios"),
        },
        { light: themeId, dark: themeId },
      );

      for (const appearance of ["light", "dark"] as const) {
        const palette = theme[appearance];
        const surfaces = [
          palette.background,
          palette.backgroundEnd!,
          flattenThemeColor(palette.surface!, palette.background),
        ];

        for (const surface of surfaces) {
          for (const token of [
            palette.accent!,
            palette.info!,
            palette.success!,
            palette.warning!,
            palette.danger,
          ]) {
            expect(
              contrastAgainst(token, surface),
              `${themeId} (${appearance}) ${token} on ${surface}`,
            ).toBeGreaterThanOrEqual(4.45);
          }
        }
      }
    }
  });

  it("maps Gibson themes to static widget scene assets and scrims while leaving solid themes without scenes", () => {
    const gibsonCases: ReadonlyArray<readonly [MobileThemeId, string, string]> = [
      ["pc-gibson-95-v4", "WidgetSceneGibsonV4Light", "WidgetSceneGibsonV4Dark"],
      ["pc-gibson-95-v3", "WidgetSceneGibsonV3Light", "WidgetSceneGibsonV3Dark"],
      ["pc-gibson-95-pcb", "WidgetSceneGibsonPcbLight", "WidgetSceneGibsonPcbDark"],
    ];

    for (const [themeId, lightAsset, darkAsset] of gibsonCases) {
      const theme = createWidgetTheme(
        "dark",
        {
          light: getMobileThemeRuntimeVariables(themeId, "light", "ios"),
          dark: getMobileThemeRuntimeVariables(themeId, "dark", "ios"),
        },
        { light: themeId, dark: themeId },
      );
      expect(theme.light.sceneAsset).toBe(lightAsset);
      expect(theme.dark.sceneAsset).toBe(darkAsset);
      expect(theme.light.scrimTop).toBeDefined();
      expect(theme.dark.scrimBottom).toBeDefined();
    }

    const solid = createWidgetTheme(
      "system",
      {
        light: getMobileThemeRuntimeVariables("t3-code", "light", "ios"),
        dark: getMobileThemeRuntimeVariables("t3-code", "dark", "ios"),
      },
      { light: "t3-code", dark: "t3-code" },
    );
    expect(solid.light.sceneAsset).toBeUndefined();
    expect(solid.dark.sceneAsset).toBeUndefined();
    expect(solid.dark.scrimTop).toBeUndefined();
  });

  it("keeps success tokens green-hued even when a theme's update token is pink or blue", () => {
    for (const themeId of ["t3-chat", "t3-code", "ember", "iris"] as const) {
      const theme = createWidgetTheme(
        "dark",
        {
          light: getMobileThemeRuntimeVariables(themeId, "light", "ios"),
          dark: getMobileThemeRuntimeVariables(themeId, "dark", "ios"),
        },
        { light: themeId, dark: themeId },
      );
      for (const appearance of ["light", "dark"] as const) {
        const hue = rgbHue(theme[appearance].success!);
        expect(hue, `${themeId} ${appearance} success hue`).toBeGreaterThanOrEqual(115);
        expect(hue, `${themeId} ${appearance} success hue`).toBeLessThanOrEqual(195);
      }
    }
  });

  it("builds a compact Live Activity theme carrying semantic tint colors only", () => {
    const liveTheme = createLiveActivityTheme(
      "dark",
      {
        light: getMobileThemeRuntimeVariables("pc-gibson-95-v4", "light", "ios"),
        dark: getMobileThemeRuntimeVariables("pc-gibson-95-v4", "dark", "ios"),
      },
      { light: "pc-gibson-95-v4", dark: "pc-gibson-95-v4" },
    );
    expect(liveTheme.mode).toBe("dark");
    expect(Object.keys(liveTheme.dark).sort()).toEqual([
      "accent",
      "danger",
      "info",
      "success",
      "warning",
    ]);
    expect(Object.keys(liveTheme.light).sort()).toEqual([
      "accent",
      "danger",
      "info",
      "success",
      "warning",
    ]);
  });
});
