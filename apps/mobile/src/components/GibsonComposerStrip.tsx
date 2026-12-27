import {
  GIBSON_COMPOSER_CYCLE_MS,
  GIBSON_DISK_KEYFRAMES,
  GIBSON_HOP_KEYFRAMES,
  GIBSON_PATCH_FRAMES,
  resolveGibsonComposerStrip,
} from "@t3tools/shared/gibsonTheme";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useAppActive } from "../lib/appState";
import { GIBSON_COMPOSER_SPRITES } from "./themeScenes";

const STRIP_HEIGHT = 44;
const PATCH_SIZE = 50;
const PATCH_SHEET_WIDTH = PATCH_SIZE * 16;
const PATCH_SHEET_HEIGHT = PATCH_SIZE * 2;
const DISK_SIZE = 22;
const DISK_SHEET_WIDTH = DISK_SIZE * 16;
const DISK_SHEET_HEIGHT = DISK_SIZE * 2;
const BANNER_WIDTH = 126;
const BANNER_HEIGHT = 18;
const BANNER_SHEET_WIDTH = 288;
const BANNER_SHEET_HEIGHT = 36;

function patchColWorklet(progress: number): number {
  "worklet";
  let col = 0;
  for (let i = 0; i < GIBSON_PATCH_FRAMES.length; i += 1) {
    const frame = GIBSON_PATCH_FRAMES[i]!;
    if (progress >= frame.at) col = frame.col;
    else break;
  }
  return col;
}

export function GibsonComposerStrip(props: { readonly visible: boolean }) {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const appActive = useAppActive();
  const reducedMotion = useReducedMotion();
  const [measuredWidth, setMeasuredWidth] = useState(360);
  const composerWidth = useSharedValue(360);
  const clock = useSharedValue(0);

  const strip = resolveGibsonComposerStrip({
    themeId,
    visible: props.visible,
    composerWidth: measuredWidth,
    appActive,
    reducedMotion,
  });
  const active = strip.rendered;
  const shouldAnimate = strip.animate;
  const showBanner = strip.showBanner;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize native Reanimated loop with app foreground and Reduce Motion state.
  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(clock);
      clock.set(0);
      return;
    }
    clock.set(0);
    clock.set(
      withRepeat(
        withTiming(1, { duration: GIBSON_COMPOSER_CYCLE_MS, easing: Easing.linear }),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(clock);
  }, [clock, shouldAnimate]);

  const patchSpriteStyle = useAnimatedStyle(() => {
    const col = shouldAnimate ? patchColWorklet(clock.get()) : 0;
    return {
      transform: [{ translateX: -col * PATCH_SIZE }],
    };
  });

  const patchHopStyle = useAnimatedStyle(() => {
    if (!shouldAnimate) {
      return {
        transform: [{ translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }, { rotate: "0deg" }],
      };
    }
    const t = clock.get();
    for (let i = 1; i < GIBSON_HOP_KEYFRAMES.length; i += 1) {
      const prev = GIBSON_HOP_KEYFRAMES[i - 1]!;
      const next = GIBSON_HOP_KEYFRAMES[i]!;
      if (t <= next.at) {
        const span = next.at - prev.at;
        const u = span > 0 ? (t - prev.at) / span : 0;
        const translateY = prev.translateY + (next.translateY - prev.translateY) * u;
        const scaleX = prev.scaleX + (next.scaleX - prev.scaleX) * u;
        const scaleY = prev.scaleY + (next.scaleY - prev.scaleY) * u;
        const rotateDeg = prev.rotateDeg + (next.rotateDeg - prev.rotateDeg) * u;
        return {
          transform: [{ translateY }, { scaleX }, { scaleY }, { rotate: `${rotateDeg}deg` }],
        };
      }
    }
    return {
      transform: [{ translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }, { rotate: "0deg" }],
    };
  });

  const diskStyle = useAnimatedStyle(() => {
    if (!shouldAnimate) {
      return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 0.07 }] };
    }
    const t = clock.get();
    const width = composerWidth.get();
    for (let i = 1; i < GIBSON_DISK_KEYFRAMES.length; i += 1) {
      const prev = GIBSON_DISK_KEYFRAMES[i - 1]!;
      const next = GIBSON_DISK_KEYFRAMES[i]!;
      if (t <= next.at) {
        const span = next.at - prev.at;
        const u = span > 0 ? (t - prev.at) / span : 0;
        const prevX = Math.min(0, prev.edgeOffset - prev.spanFactor * width);
        const nextX = Math.min(0, next.edgeOffset - next.spanFactor * width);
        const translateX = prevX + (nextX - prevX) * u;
        const translateY = prev.translateY + (next.translateY - prev.translateY) * u;
        const rotateDeg = prev.rotateDeg + (next.rotateDeg - prev.rotateDeg) * u;
        const scale = prev.scale + (next.scale - prev.scale) * u;
        const opacity = prev.opacity + (next.opacity - prev.opacity) * u;
        return {
          opacity,
          transform: [{ translateX }, { translateY }, { rotate: `${rotateDeg}deg` }, { scale }],
        };
      }
    }
    return { opacity: 0, transform: [{ translateX: 0 }, { translateY: -4 }, { scale: 0.07 }] };
  });

  if (!active) return null;

  const isDark = themeAppearance === "dark";

  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      testID="gibson-composer-strip"
      onLayout={(event) => {
        const width = event.nativeEvent.layout.width;
        if (width <= 0) return;
        composerWidth.set(width);
        setMeasuredWidth((current) => (Math.abs(current - width) < 1 ? current : width));
      }}
      style={{
        height: STRIP_HEIGHT,
        width: "100%",
        position: "relative",
        zIndex: 1,
      }}
    >
      {showBanner ? (
        <View
          testID="gibson-composer-banner"
          style={{
            position: "absolute",
            left: 15,
            bottom: 2,
            width: BANNER_WIDTH,
            height: BANNER_HEIGHT,
            overflow: "hidden",
            opacity: 0.84,
          }}
        >
          <Image
            accessible={false}
            source={GIBSON_COMPOSER_SPRITES}
            contentFit="fill"
            allowDownscaling={false}
            transition={null}
            style={{
              position: "absolute",
              left: isDark ? -36 : -162,
              top: -BANNER_HEIGHT,
              width: BANNER_SHEET_WIDTH,
              height: BANNER_SHEET_HEIGHT,
            }}
          />
        </View>
      ) : null}

      <Animated.View
        testID="gibson-composer-disk"
        style={[
          {
            position: "absolute",
            right: 39,
            bottom: -1,
            width: DISK_SIZE,
            height: DISK_SIZE,
            overflow: "hidden",
          },
          diskStyle,
        ]}
      >
        <Image
          accessible={false}
          source={GIBSON_COMPOSER_SPRITES}
          contentFit="fill"
          allowDownscaling={false}
          transition={null}
          style={{
            position: "absolute",
            left: isDark ? 0 : -DISK_SIZE,
            top: -DISK_SIZE,
            width: DISK_SHEET_WIDTH,
            height: DISK_SHEET_HEIGHT,
          }}
        />
      </Animated.View>

      <Animated.View
        testID="gibson-composer-patch"
        style={[
          {
            position: "absolute",
            right: 22,
            bottom: -6,
            width: PATCH_SIZE,
            height: PATCH_SIZE,
            transformOrigin: "50% 91%",
          },
          patchHopStyle,
        ]}
      >
        <View style={{ width: PATCH_SIZE, height: PATCH_SIZE, overflow: "hidden" }}>
          <Animated.View
            style={[{ width: PATCH_SHEET_WIDTH, height: PATCH_SHEET_HEIGHT }, patchSpriteStyle]}
          >
            <Image
              accessible={false}
              source={GIBSON_COMPOSER_SPRITES}
              contentFit="fill"
              allowDownscaling={false}
              transition={null}
              style={{ width: PATCH_SHEET_WIDTH, height: PATCH_SHEET_HEIGHT }}
            />
          </Animated.View>
        </View>
      </Animated.View>
    </View>
  );
}
