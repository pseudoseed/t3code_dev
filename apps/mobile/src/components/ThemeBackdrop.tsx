import { isGibsonThemeId } from "@t3tools/shared/gibsonTheme";
import { BUILT_IN_THEMES, type ThemeAppearance } from "@t3tools/shared/themePalettes";
import { Image } from "expo-image";
import { useRef, useState, type ComponentRef } from "react";
import { StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useNativeLayoutMetrics } from "../native/native-layout-metrics";
import { GibsonBackdropLayers } from "./GibsonBackdropLayers";
import { themeScene } from "./themeScenes";
import { usePaneRole } from "./ui/Pane";

const SCENE_ASPECT = 3 / 2;

/** What the active theme draws behind the app: a gradient, a scene or nothing. */
function useThemeBackdrop(): {
  readonly themeId: string;
  readonly appearance: ThemeAppearance;
  readonly gradient: ViewStyle | undefined;
  readonly scene: number | undefined;
  /** Over the backdrop in the columns beside the chat, so they stand apart from it. */
  readonly panelTint: string | undefined;
} {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === themeId);
  const stops = theme?.backdrop?.[themeAppearance];
  return {
    themeId,
    appearance: themeAppearance,
    // Straight down, so equally tall columns side by side read as one gradient.
    gradient:
      stops === undefined
        ? undefined
        : { experimental_backgroundImage: `linear-gradient(180deg, ${stops.join(", ")})` },
    scene: themeScene(themeId, themeAppearance),
    panelTint: theme?.panelTint?.[themeAppearance],
  };
}

/** Whether surfaces over the backdrop should stay clear to show it. */
export function useHasThemeBackdrop(): boolean {
  const { gradient, scene } = useThemeBackdrop();
  return gradient !== undefined || scene !== undefined;
}

/** The thread list column's surface: clear over a backdrop, which the column draws itself. */
export function useSidebarSurfaceClassName(): "bg-drawer" | "bg-transparent" {
  return useHasThemeBackdrop() ? "bg-transparent" : "bg-drawer";
}

/** A column's surface: clear over a backdrop, else the chat's color or, beside it, the sidebar's. */
export function useColumnSurfaceClassName(): "bg-drawer" | "bg-screen" | "bg-transparent" {
  const role = usePaneRole();
  if (useHasThemeBackdrop()) return "bg-transparent";
  return role === "sidebar" || role === "inspector" ? "bg-drawer" : "bg-screen";
}

/** The canvas behind the app's columns and conversation, with the active theme's backdrop. */
export function ThemeBackdrop(props: { readonly className: string }) {
  const { themeId, appearance, gradient, scene, panelTint } = useThemeBackdrop();
  const role = usePaneRole();
  const panel = role === "sidebar" || role === "inspector";
  return (
    <View pointerEvents="none" className={props.className} style={gradient}>
      {scene === undefined ? null : (
        <ThemeScene source={scene} themeId={themeId} appearance={appearance} animate={!panel} />
      )}
      {panel && panelTint !== undefined ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: panelTint }]} />
      ) : null}
    </View>
  );
}

/**
 * The part of the window's scene behind this view, so columns side by side show one picture. It
 * sits on the window's bottom right, where the drawing is; its top fades into the canvas color.
 */
function ThemeScene(props: {
  readonly source: number;
  readonly themeId: string;
  readonly appearance: ThemeAppearance;
  readonly animate: boolean;
}) {
  // After an iPad rotation, React Native's dimensions still hold the previous orientation's.
  const dimensions = useWindowDimensions();
  const window = useNativeLayoutMetrics() ?? dimensions;
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  // The inspector is laid out off screen and slides in unmeasured, but always ends at the corner.
  const inspector = usePaneRole() === "inspector";
  const width = Math.max(window.width, window.height * 0.8);
  const height = width / SCENE_ASPECT;
  return (
    <View
      ref={frame}
      // The picture's top fades into the canvas color, so a tall window continues in it.
      className="absolute inset-0 overflow-hidden bg-screen"
      onLayout={() => frame.current?.measureInWindow((x, y) => setOrigin({ x, y }))}
    >
      <View
        style={[
          { position: "absolute", width, height },
          inspector
            ? { right: 0, bottom: 0 }
            : { left: window.width - width - origin.x, top: window.height - height - origin.y },
        ]}
      >
        <Image source={props.source} style={StyleSheet.absoluteFill} />
        {props.animate && isGibsonThemeId(props.themeId) ? (
          <GibsonBackdropLayers
            themeId={props.themeId}
            appearance={props.appearance}
            width={width}
            height={height}
          />
        ) : null}
      </View>
    </View>
  );
}
