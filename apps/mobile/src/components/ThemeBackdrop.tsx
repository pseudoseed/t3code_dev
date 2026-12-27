import { isGibsonThemeId } from "@t3tools/shared/gibsonTheme";
import { BUILT_IN_THEMES, type ThemeAppearance } from "@t3tools/shared/themePalettes";
import { Image } from "expo-image";
import { useRef, useState, type ComponentRef } from "react";
import { StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useNativeLayoutMetrics } from "../native/native-layout-metrics";
import { GibsonBackdropLayers } from "./GibsonBackdropLayers";
import { resolveThemeSceneFrame } from "./themeBackdropLayout";
import { themeScene } from "./themeScenes";
import { usePaneRole } from "./ui/Pane";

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
export function ThemeBackdrop(props: {
  readonly className: string;
  /** Horizontal insets reserved by adjacent split columns when this backdrop spans beneath them. */
  readonly horizontalInsets?: { readonly left: number; readonly right: number };
}) {
  const { themeId, appearance, gradient, scene, panelTint } = useThemeBackdrop();
  const role = usePaneRole();
  const panel = role === "sidebar" || role === "inspector";
  return (
    <View pointerEvents="none" className={props.className} style={gradient}>
      {scene === undefined ? null : (
        <ThemeScene
          source={scene}
          themeId={themeId}
          appearance={appearance}
          animate={!panel}
          horizontalInsets={props.horizontalInsets}
        />
      )}
      {panel && panelTint !== undefined ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: panelTint }]} />
      ) : null}
    </View>
  );
}

/**
 * Draws the theme's scene behind this view. Full-bleed Gibson scenes scale to cover and center in
 * each pane; corner-anchored scenes span across side-by-side columns from the window's bottom right.
 */
function ThemeScene(props: {
  readonly source: number;
  readonly themeId: string;
  readonly appearance: ThemeAppearance;
  readonly animate: boolean;
  readonly horizontalInsets?: { readonly left: number; readonly right: number };
}) {
  // After an iPad rotation, React Native's dimensions still hold the previous orientation's.
  const dimensions = useWindowDimensions();
  const window = useNativeLayoutMetrics() ?? dimensions;
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const [pane, setPane] = useState<{ readonly width: number; readonly height: number } | null>(
    null,
  );
  // The inspector is laid out off screen and slides in unmeasured, but always ends at the corner.
  const inspector = usePaneRole() === "inspector";
  const gibson = isGibsonThemeId(props.themeId);
  const sceneFrame = resolveThemeSceneFrame({
    themeId: props.themeId,
    window,
    pane,
    origin,
    inspector,
    horizontalInsets: props.horizontalInsets,
  });
  return (
    <View
      ref={frame}
      // The picture's top fades into the canvas color, so a tall window continues in it.
      className="absolute inset-0 overflow-hidden bg-screen"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (gibson) {
          setPane((current) =>
            current &&
            Math.abs(current.width - width) < 0.5 &&
            Math.abs(current.height - height) < 0.5
              ? current
              : { width, height },
          );
          return;
        }
        frame.current?.measureInWindow((x, y) => setOrigin({ x, y }));
      }}
    >
      <View
        style={{
          position: "absolute",
          width: sceneFrame.width,
          height: sceneFrame.height,
          ...(sceneFrame.left !== undefined ? { left: sceneFrame.left } : {}),
          ...(sceneFrame.top !== undefined ? { top: sceneFrame.top } : {}),
          ...(sceneFrame.right !== undefined ? { right: sceneFrame.right } : {}),
          ...(sceneFrame.bottom !== undefined ? { bottom: sceneFrame.bottom } : {}),
        }}
      >
        <Image source={props.source} style={StyleSheet.absoluteFill} />
        {props.animate && gibson ? (
          <GibsonBackdropLayers
            themeId={props.themeId}
            appearance={props.appearance}
            width={sceneFrame.width}
            height={sceneFrame.height}
          />
        ) : null}
      </View>
    </View>
  );
}
