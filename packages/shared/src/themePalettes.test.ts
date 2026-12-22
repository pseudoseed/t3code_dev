import "culori/css";
import { converter, parse } from "culori/fn";
import { describe, expect, it } from "vite-plus/test";

import { themeContrastRatio } from "./themeColors.ts";
import { BUILT_IN_THEMES, getThemeColorsForAppearance } from "./themePalettes.ts";

const toRgb = converter("rgb");
const rgbOf = (value: string) => {
  const color = toRgb(parse(value)!)!;
  return { r: color.r * 255, g: color.g * 255, b: color.b * 255 };
};
const contrast = (foreground: string, background: string) =>
  themeContrastRatio(rgbOf(foreground), rgbOf(background));

const cases = BUILT_IN_THEMES.flatMap((theme) =>
  (["light", "dark"] as const).flatMap((appearance) => {
    const colors = getThemeColorsForAppearance(theme, appearance);
    if (colors === null) return [];
    const backgrounds = [
      colors.canvas,
      ...(theme.backdrop?.[appearance] ?? []),
      ...(theme.scene ? [theme.scene[appearance]] : []),
    ];
    return [
      { name: `${theme.id} ${appearance}`, colors, backgrounds, scene: theme.scene?.[appearance] },
    ];
  }),
);

describe("built-in themes", () => {
  it.each(cases)("$name keeps text readable on its canvas, gradient and scene", (theme) => {
    for (const background of theme.backgrounds) {
      expect(contrast(theme.colors.text, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.colors.textMuted, background)).toBeGreaterThanOrEqual(3);
      if (background === theme.colors.canvas) continue;
      expect(contrast(theme.colors.mutedForeground, background)).toBeGreaterThanOrEqual(3);
      expect(contrast(theme.colors.sidebarForeground, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.colors.sidebarMutedForeground, background)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(cases.filter((theme) => theme.scene !== undefined))(
    "$name keeps small gray text readable on its scene",
    (theme) => {
      expect(contrast(theme.colors.textMuted, theme.scene!)).toBeGreaterThanOrEqual(4);
    },
  );

  it.each(cases)("$name keeps message text readable on its bubble", (theme) => {
    expect(
      contrast(theme.colors.messageForeground, theme.colors.messageSurface),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(cases)("$name keeps the send button's label readable", (theme) => {
    expect(
      contrast(theme.colors.messageActionForeground, theme.colors.messageAction),
    ).toBeGreaterThanOrEqual(3);
  });
});
