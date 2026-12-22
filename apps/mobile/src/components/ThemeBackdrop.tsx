import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { View, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";

/**
 * The active theme's gradient as a view style, or undefined when it has none. It runs straight
 * down, so equally tall columns side by side read as one gradient.
 */
export function useThemeBackdropStyle(): ViewStyle | undefined {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const stops = BUILT_IN_THEMES.find((theme) => theme.id === themeId)?.backdrop?.[themeAppearance];
  return stops === undefined
    ? undefined
    : { experimental_backgroundImage: `linear-gradient(180deg, ${stops.join(", ")})` };
}

/** The thread list column's surface: clear over a theme gradient, which the column draws itself. */
export function useSidebarSurfaceClassName(): "bg-drawer" | "bg-transparent" {
  return useThemeBackdropStyle() === undefined ? "bg-drawer" : "bg-transparent";
}

/** The canvas behind the conversation, with the active theme's gradient when it has one. */
export function ThemeBackdrop(props: { readonly className: string }) {
  const style = useThemeBackdropStyle();
  return <View pointerEvents="none" className={props.className} style={style} />;
}
