import type { ThemeAppearance } from "@t3tools/shared/themePalettes";

/** Metro only bundles pictures it can see required by name. */
export const GIBSON_COMPOSER_SPRITES: number = require("../../../../assets/gibson-composer.webp");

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
