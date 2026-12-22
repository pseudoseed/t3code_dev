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
