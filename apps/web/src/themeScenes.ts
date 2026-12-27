import type { GibsonThemeId } from "@t3tools/shared/gibsonTheme";
import type { ThemeAppearance } from "@t3tools/shared/themePalettes";

const SCENES = import.meta.glob<string>("../../../assets/theme-scenes/*.webp", {
  eager: true,
  import: "default",
  query: "?url",
});

/** The URL of the picture a theme draws behind the conversation, or undefined when it has none. */
export function themeSceneUrl(themeId: string, appearance: ThemeAppearance): string | undefined {
  return SCENES[`../../../assets/theme-scenes/${themeId}-${appearance}.webp`];
}

/** The 4 connected-component tower light mask URLs for a Gibson theme, or undefined. */
export function gibsonTowerLightUrls(themeId: GibsonThemeId): readonly string[] | undefined {
  if (themeId !== "pc-gibson-95-v4" && themeId !== "pc-gibson-95-v3") return undefined;
  const urls: string[] = [];
  for (let index = 0; index < 4; index += 1) {
    const url = SCENES[`../../../assets/theme-scenes/${themeId}-lights-${index}.webp`];
    if (url) urls.push(url);
  }
  return urls.length === 4 ? urls : undefined;
}
