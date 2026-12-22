import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";

/** The active theme's gradient stops, when it draws one behind the conversation. */
export function useThemeBackdropStops(): ReadonlyArray<string> | null {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const stops = BUILT_IN_THEMES.find((theme) => theme.id === themeId)?.backdrop?.[themeAppearance];
  return stops !== undefined && stops.length > 1 ? stops : null;
}

/** The canvas behind the conversation, with the active theme's gradient when it has one. */
export function ThemeBackdrop(props: { readonly className: string }) {
  const stops = useThemeBackdropStops();
  return (
    <View pointerEvents="none" className={props.className}>
      {stops !== null ? (
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="theme-backdrop" x1="0" y1="0" x2="1" y2="1">
              {stops.map((color, index) => (
                <Stop key={color} offset={index / (stops.length - 1)} stopColor={color} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#theme-backdrop)" />
        </Svg>
      ) : null}
    </View>
  );
}
