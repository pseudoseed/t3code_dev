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

/** The color of `tint` laid over `base`. */
const tinted = (base: ReturnType<typeof rgbOf>, tint: string) => {
  const over = toRgb(parse(tint)!)!;
  const alpha = over.alpha ?? 1;
  const channel = (from: number, to: number) => from * (1 - alpha) + to * 255 * alpha;
  return {
    r: channel(base.r, over.r),
    g: channel(base.g, over.g),
    b: channel(base.b, over.b),
  };
};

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
      {
        name: `${theme.id} ${appearance}`,
        tint: theme.panelTint?.[appearance],
        colors,
        backgrounds,
        backdrop: theme.scene ? [colors.canvas] : theme.backdrop?.[appearance],
        scene: theme.scene?.[appearance],
      },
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

  it.each(cases)("$name sets its sidebar apart from the chat at every height", (theme) => {
    const { colors, tint, backdrop } = theme;
    // A flat theme paints the sidebar its own color; over a backdrop it is the backdrop, tinted.
    const columns =
      backdrop === undefined
        ? [{ chat: colors.canvas, sidebar: rgbOf(colors.sidebar) }]
        : backdrop.map((chat) => ({
            chat,
            sidebar: tint === undefined ? rgbOf(chat) : tinted(rgbOf(chat), tint),
          }));
    for (const { chat, sidebar } of columns) {
      const selected = tinted(sidebar, colors.sidebarRowSelected);
      expect(themeContrastRatio(sidebar, rgbOf(chat))).toBeGreaterThanOrEqual(1.2);
      if (backdrop !== undefined)
        expect(themeContrastRatio(selected, sidebar)).toBeGreaterThanOrEqual(1.15);
      for (const surface of backdrop === undefined ? [sidebar] : [sidebar, selected]) {
        expect(themeContrastRatio(rgbOf(colors.sidebarForeground), surface)).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          themeContrastRatio(rgbOf(colors.sidebarMutedForeground), surface),
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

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
