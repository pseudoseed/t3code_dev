import type {
  DirectLiveActivityPalette,
  DirectLiveActivityTheme,
} from "@t3tools/contracts/directPush";
import {
  flattenThemeColor,
  isDarkThemeColor,
  themeAccentWithContrast,
  themeColorWithAlpha,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
  type MobileThemeVariables,
} from "../lib/mobileTheme";

export interface WidgetPalette {
  background: string;
  backgroundEnd?: string;
  foreground: string;
  secondary: string;
  track: string;
  surface?: string;
  border?: string;
  accent?: string;
  info?: string;
  success?: string;
  warning?: string;
  danger: string;
  scrimTop?: string;
  scrimBottom?: string;
  sceneAsset?: string;
}

export interface WidgetTheme {
  mode: MobileThemeMode;
  light: WidgetPalette;
  dark: WidgetPalette;
}

const WIDGET_SCENE_ASSETS: Readonly<
  Partial<Record<MobileThemeId, Readonly<Record<MobileThemeAppearance, string>>>>
> = {
  "pc-gibson-95-v4": {
    dark: "WidgetSceneGibsonV4Dark",
    light: "WidgetSceneGibsonV4Light",
  },
  "pc-gibson-95-v3": {
    dark: "WidgetSceneGibsonV3Dark",
    light: "WidgetSceneGibsonV3Light",
  },
  "pc-gibson-95-pcb": {
    dark: "WidgetSceneGibsonPcbDark",
    light: "WidgetSceneGibsonPcbLight",
  },
};

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!match) return null;
  return [
    Number.parseInt(match[1]!, 16),
    Number.parseInt(match[2]!, 16),
    Number.parseInt(match[3]!, 16),
  ];
}

function isGreenishHue(hex: string): boolean {
  const rgb = parseHexRgb(hex);
  if (!rgb) return false;
  const [r, g, b] = rgb.map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.08) return false;
  let hue = 0;
  if (max === r) hue = (((g - b) / delta) % 6) * 60;
  else if (max === g) hue = ((b - r) / delta + 2) * 60;
  else hue = ((r - g) / delta + 4) * 60;
  if (hue < 0) hue += 360;
  return hue >= 115 && hue <= 195;
}

function areColorsClose(first: string, second: string): boolean {
  const a = parseHexRgb(first);
  const b = parseHexRgb(second);
  if (!a || !b) return first.toLowerCase() === second.toLowerCase();
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 36;
}

function buildPalette(
  variables: MobileThemeVariables,
  appearance: MobileThemeAppearance,
  themeId?: MobileThemeId,
): WidgetPalette {
  const defaultBg = appearance === "dark" ? "#111111" : "#ffffff";
  const defaultFg = appearance === "dark" ? "#f5f5f5" : "#111111";
  const defaultSecondary = appearance === "dark" ? "#9ca3af" : "#666666";
  const rawScreen = variables["--color-screen"] ?? defaultBg;
  const rawCard = variables["--color-card"] ?? rawScreen;
  const background = flattenThemeColor(rawCard, rawScreen);
  const screen = flattenThemeColor(rawScreen, background);
  const drawer = flattenThemeColor(variables["--color-drawer"] ?? screen, screen);
  const dark = isDarkThemeColor(background);
  const sceneAsset = themeId ? WIDGET_SCENE_ASSETS[themeId]?.[appearance] : undefined;

  // Blend the theme's canvas and sidebar tones for subtle depth on solid cards.
  const backgroundEnd = flattenThemeColor(themeColorWithAlpha(drawer, dark ? 0.35 : 0.25), screen);
  const foreground = flattenThemeColor(variables["--color-foreground"] ?? defaultFg, background);
  const secondary = flattenThemeColor(
    variables["--color-foreground-secondary"] ?? defaultSecondary,
    background,
  );
  // Surface tokens can coincide; a foreground blend keeps the unfilled track visible.
  const track = flattenThemeColor(themeColorWithAlpha(foreground, 0.07), background);
  const cardAlt = flattenThemeColor(variables["--color-card-alt"] ?? background, background);
  const opaqueSurface = sceneAsset
    ? flattenThemeColor(themeColorWithAlpha(cardAlt, dark ? 0.78 : 0.8), background)
    : track;
  const surface = sceneAsset ? themeColorWithAlpha(cardAlt, dark ? 0.72 : 0.78) : track;
  const border = themeColorWithAlpha(
    flattenThemeColor(variables["--color-border"] ?? track, background),
    dark ? 0.6 : 0.48,
  );
  const contrastSurfaces = [background, backgroundEnd, opaqueSurface];

  const focusBase = flattenThemeColor(
    variables["--color-focus"] ?? (dark ? "#60a5fa" : "#2563eb"),
    background,
  );
  const primaryBase = flattenThemeColor(variables["--color-primary"] ?? focusBase, background);
  const updateBase = flattenThemeColor(
    variables["--color-update-foreground"] ?? (dark ? "#34d399" : "#047857"),
    background,
  );
  const warningBase = flattenThemeColor(
    variables["--color-warning-foreground"] ?? (dark ? "#fbbf24" : "#b45309"),
    background,
  );
  const dangerBase = flattenThemeColor(
    variables["--color-danger-foreground"] ?? (dark ? "#f87171" : "#dc2626"),
    background,
  );

  const accent = themeAccentWithContrast(focusBase, contrastSurfaces, 4.5);
  const infoCandidate = !areColorsClose(primaryBase, focusBase)
    ? primaryBase
    : dark
      ? "#c4b5fd"
      : "#6d28d9";
  const info = themeAccentWithContrast(infoCandidate, contrastSurfaces, 4.5);
  const successCandidate = isGreenishHue(updateBase) ? updateBase : dark ? "#34d399" : "#047857";
  const success = themeAccentWithContrast(successCandidate, contrastSurfaces, 4.5);
  const warning = themeAccentWithContrast(warningBase, contrastSurfaces, 4.5);
  const danger = themeAccentWithContrast(dangerBase, contrastSurfaces, 4.5);

  const scrimBase = dark ? screen : background;
  return {
    background,
    backgroundEnd,
    foreground,
    secondary,
    track,
    surface,
    border,
    accent,
    info,
    success,
    warning,
    danger,
    ...(sceneAsset
      ? {
          sceneAsset,
          scrimTop: themeColorWithAlpha(scrimBase, dark ? 0.6 : 0.56),
          scrimBottom: themeColorWithAlpha(scrimBase, dark ? 0.42 : 0.38),
        }
      : {}),
  };
}

export function createWidgetTheme(
  mode: MobileThemeMode,
  palettes: Readonly<Record<MobileThemeAppearance, MobileThemeVariables>>,
  themeIds?: MobileThemeIds,
): WidgetTheme {
  return {
    mode,
    light: buildPalette(palettes.light, "light", themeIds?.light),
    dark: buildPalette(palettes.dark, "dark", themeIds?.dark),
  };
}

function toLiveActivityPalette(palette: WidgetPalette): DirectLiveActivityPalette {
  return {
    accent: palette.accent ?? "#60a5fa",
    info: palette.info ?? "#c4b5fd",
    success: palette.success ?? "#34d399",
    warning: palette.warning ?? "#fbbf24",
    danger: palette.danger,
  };
}

export function createLiveActivityTheme(
  mode: MobileThemeMode,
  palettes: Readonly<Record<MobileThemeAppearance, MobileThemeVariables>>,
  themeIds?: MobileThemeIds,
): DirectLiveActivityTheme {
  const widgetTheme = createWidgetTheme(mode, palettes, themeIds);
  return {
    mode,
    light: toLiveActivityPalette(widgetTheme.light),
    dark: toLiveActivityPalette(widgetTheme.dark),
  };
}
