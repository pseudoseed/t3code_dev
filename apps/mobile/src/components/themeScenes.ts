import type { GibsonThemeId } from "@t3tools/shared/gibsonTheme";
import type { ThemeAppearance } from "@t3tools/shared/themePalettes";

/** Metro only bundles pictures it can see required by name. */
export const GIBSON_COMPOSER_SPRITES: number = require("../../../../assets/gibson-composer.webp");

const GIBSON_TOWER_LIGHTS: Readonly<
  Partial<Record<GibsonThemeId, readonly [number, number, number, number]>>
> = {
  "pc-gibson-95-v4": [
    require("../../../../assets/theme-scenes/pc-gibson-95-v4-lights-0.webp"),
    require("../../../../assets/theme-scenes/pc-gibson-95-v4-lights-1.webp"),
    require("../../../../assets/theme-scenes/pc-gibson-95-v4-lights-2.webp"),
    require("../../../../assets/theme-scenes/pc-gibson-95-v4-lights-3.webp"),
  ],
  "pc-gibson-95-v3": [
    require("../../../../assets/theme-scenes/pc-gibson-95-v3-lights-0.webp"),
    require("../../../../assets/theme-scenes/pc-gibson-95-v3-lights-1.webp"),
    require("../../../../assets/theme-scenes/pc-gibson-95-v3-lights-2.webp"),
    require("../../../../assets/theme-scenes/pc-gibson-95-v3-lights-3.webp"),
  ],
};

/** The 4 connected-component tower light overlays for a Gibson theme, or undefined. */
export function gibsonTowerLights(
  themeId: GibsonThemeId,
): readonly [number, number, number, number] | undefined {
  return GIBSON_TOWER_LIGHTS[themeId];
}

const THEME_SCENES: Readonly<Record<string, Readonly<Record<ThemeAppearance, number>>>> = {
  "group-b": {
    dark: require("../../../../assets/theme-scenes/group-b-dark.webp"),
    light: require("../../../../assets/theme-scenes/group-b-light.webp"),
  },
  "snow-stage": {
    dark: require("../../../../assets/theme-scenes/snow-stage-dark.webp"),
    light: require("../../../../assets/theme-scenes/snow-stage-light.webp"),
  },
  avant: {
    dark: require("../../../../assets/theme-scenes/avant-dark.webp"),
    light: require("../../../../assets/theme-scenes/avant-light.webp"),
  },
  "hot-hatch": {
    dark: require("../../../../assets/theme-scenes/hot-hatch-dark.webp"),
    light: require("../../../../assets/theme-scenes/hot-hatch-light.webp"),
  },
  forecourt: {
    dark: require("../../../../assets/theme-scenes/forecourt-dark.webp"),
    light: require("../../../../assets/theme-scenes/forecourt-light.webp"),
  },
  cutaway: {
    dark: require("../../../../assets/theme-scenes/cutaway-dark.webp"),
    light: require("../../../../assets/theme-scenes/cutaway-light.webp"),
  },
  "pc-gibson-95-v4": {
    dark: require("../../../../assets/theme-scenes/pc-gibson-95-v4-dark.webp"),
    light: require("../../../../assets/theme-scenes/pc-gibson-95-v4-light.webp"),
  },
  "pc-gibson-95-v3": {
    dark: require("../../../../assets/theme-scenes/pc-gibson-95-v3-dark.webp"),
    light: require("../../../../assets/theme-scenes/pc-gibson-95-v3-light.webp"),
  },
  "pc-gibson-95-pcb": {
    dark: require("../../../../assets/theme-scenes/pc-gibson-95-pcb-dark.webp"),
    light: require("../../../../assets/theme-scenes/pc-gibson-95-pcb-light.webp"),
  },
};

/** The picture a theme draws behind the app, or undefined when it has none. */
export function themeScene(themeId: string, appearance: ThemeAppearance): number | undefined {
  return THEME_SCENES[themeId]?.[appearance];
}
