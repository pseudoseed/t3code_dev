import {
  GIBSON_PCB_PULSES,
  GIBSON_SCENE_SIZE,
  GIBSON_TOWER_LIGHT_STYLES,
  GIBSON_TOWER_LIGHT_TIMINGS,
  resolveGibsonBackdropPlan,
  type GibsonPcbPulseConfig,
  type GibsonPcbTrace,
  type GibsonThemeId,
} from "@t3tools/shared/gibsonTheme";
import type { ThemeAppearance } from "@t3tools/shared/themePalettes";
import { Image } from "expo-image";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useAppActive } from "../lib/appState";
import { gibsonTowerLights } from "./themeScenes";

function TowerLightLayer(props: {
  readonly source: number;
  readonly tint: string;
  readonly peakOpacity: number;
  readonly durationMs: number;
  readonly delayMs: number;
  readonly active: boolean;
}) {
  const initialPhase =
    (((-props.delayMs % props.durationMs) + props.durationMs) % props.durationMs) /
    props.durationMs;
  const clock = useSharedValue(initialPhase);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Start or pause native opacity loop on foreground and Reduce Motion transitions.
  useEffect(() => {
    if (!props.active) {
      cancelAnimation(clock);
      return;
    }
    clock.set(initialPhase);
    clock.set(
      withRepeat(
        withTiming(initialPhase + 1, { duration: props.durationMs, easing: Easing.linear }),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(clock);
  }, [clock, initialPhase, props.active, props.durationMs]);

  const opacityStyle = useAnimatedStyle(() => {
    const wave = 0.5 - 0.5 * Math.cos(clock.get() * Math.PI * 2);
    return { opacity: props.peakOpacity * wave * wave };
  });

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, opacityStyle]}>
      <Image
        accessible={false}
        source={props.source}
        tintColor={props.tint}
        contentFit="fill"
        transition={null}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

function PcbTracePulse(props: {
  readonly trace: GibsonPcbTrace;
  readonly cycle: SharedValue<number>;
  readonly cycleMs: number;
  readonly pulseDurationMs: number;
  readonly pulseLength: number;
  readonly strokeWidth: number;
  readonly coreColor: string;
  readonly haloColor: string;
  readonly peakOpacity: number;
  readonly sceneWidth: number;
  readonly sceneHeight: number;
}) {
  const scaleX = props.sceneWidth / GIBSON_SCENE_SIZE.width;
  const scaleY = props.sceneHeight / GIBSON_SCENE_SIZE.height;
  const scale = (scaleX + scaleY) * 0.5;
  const pillWidth = Math.max(10, props.pulseLength * scale);
  const haloHeight = Math.max(4, props.strokeWidth * scale * 2.1);
  const coreHeight = Math.max(2, props.strokeWidth * scale * 0.85);
  const activeSpan = props.pulseDurationMs / props.cycleMs;
  const { points, length, startFraction } = props.trace;

  const animatedStyle = useAnimatedStyle(() => {
    const wrapped = (props.cycle.get() - startFraction + 1) % 1;
    if (wrapped >= activeSpan) {
      return { opacity: 0, transform: [{ translateX: -100 }, { translateY: -100 }] };
    }
    const local = wrapped / activeSpan;
    const strength = Math.min(1, local * 5, (1 - local) * 5);
    const target = local * length;
    let traversed = 0;
    let x = points[0]?.x ?? 0;
    let y = points[0]?.y ?? 0;
    let angleRad = 0;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const segLen = Math.hypot(dx, dy);
      if (traversed + segLen >= target || i === points.length - 1) {
        const u = segLen > 0 ? Math.max(0, Math.min(1, (target - traversed) / segLen)) : 0;
        x = a.x + dx * u;
        y = a.y + dy * u;
        angleRad = Math.atan2(dy * scaleY, dx * scaleX);
        break;
      }
      traversed += segLen;
    }
    return {
      opacity: props.peakOpacity * strength,
      transform: [
        { translateX: x * scaleX - pillWidth * 0.5 },
        { translateY: y * scaleY - haloHeight * 0.5 },
        { rotate: `${angleRad}rad` },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: 0,
          top: 0,
          width: pillWidth,
          height: haloHeight,
          borderRadius: haloHeight * 0.5,
          backgroundColor: props.haloColor,
          alignItems: "center",
          justifyContent: "center",
        },
        animatedStyle,
      ]}
    >
      <View
        style={{
          width: pillWidth * 0.72,
          height: coreHeight,
          borderRadius: coreHeight * 0.5,
          backgroundColor: props.coreColor,
        }}
      />
    </Animated.View>
  );
}

function PcbPulseOverlay(props: {
  readonly config: GibsonPcbPulseConfig;
  readonly appearance: ThemeAppearance;
  readonly sceneWidth: number;
  readonly sceneHeight: number;
  readonly active: boolean;
}) {
  const cycle = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Drive single shared PCB pulse clock on native UI thread while active.
  useEffect(() => {
    if (!props.active) {
      cancelAnimation(cycle);
      return;
    }
    cycle.set(0);
    cycle.set(
      withRepeat(
        withTiming(1, { duration: props.config.cycleMs, easing: Easing.linear }),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(cycle);
  }, [cycle, props.active, props.config.cycleMs]);

  const colors = props.config.colors[props.appearance];

  return (
    <View pointerEvents="none" testID="gibson-pcb-pulses" style={StyleSheet.absoluteFill}>
      {props.config.traces.map((trace) => (
        <PcbTracePulse
          key={trace.id}
          trace={trace}
          cycle={cycle}
          cycleMs={props.config.cycleMs}
          pulseDurationMs={props.config.pulseDurationMs}
          pulseLength={props.config.pulseLength}
          strokeWidth={props.config.strokeWidth}
          coreColor={colors.core}
          haloColor={colors.halo}
          peakOpacity={colors.opacity}
          sceneWidth={props.sceneWidth}
          sceneHeight={props.sceneHeight}
        />
      ))}
    </View>
  );
}

export function GibsonBackdropLayers(props: {
  readonly themeId: GibsonThemeId;
  readonly appearance: ThemeAppearance;
  readonly width: number;
  readonly height: number;
}) {
  const appActive = useAppActive();
  const reducedMotion = useReducedMotion();
  const plan = resolveGibsonBackdropPlan({
    themeId: props.themeId,
    isPanel: false,
    appActive,
    reducedMotion,
  });

  if (!plan || props.width <= 0 || props.height <= 0) return null;

  const towerSources = plan.showTowerLights ? gibsonTowerLights(plan.themeId) : undefined;
  const towerStyle =
    plan.themeId === "pc-gibson-95-v4" || plan.themeId === "pc-gibson-95-v3"
      ? GIBSON_TOWER_LIGHT_STYLES[plan.themeId][props.appearance]
      : undefined;
  const pcbConfig =
    plan.showPcbPulses &&
    (plan.themeId === "pc-gibson-95-v4" || plan.themeId === "pc-gibson-95-pcb")
      ? GIBSON_PCB_PULSES[plan.themeId]
      : undefined;

  return (
    <View pointerEvents="none" testID="gibson-backdrop-layers" style={StyleSheet.absoluteFill}>
      {towerSources && towerStyle
        ? towerSources.map((source, index) => {
            const timing = GIBSON_TOWER_LIGHT_TIMINGS[index]!;
            return (
              <TowerLightLayer
                key={source}
                source={source}
                tint={towerStyle.tint}
                peakOpacity={towerStyle.peakOpacity}
                durationMs={timing.durationMs}
                delayMs={timing.delayMs}
                active
              />
            );
          })
        : null}
      {pcbConfig ? (
        <PcbPulseOverlay
          config={pcbConfig}
          appearance={props.appearance}
          sceneWidth={props.width}
          sceneHeight={props.height}
          active
        />
      ) : null}
    </View>
  );
}
