import {
  GIBSON_PCB_PULSES,
  GIBSON_SCENE_SIZE,
  GIBSON_TOWER_LIGHT_STYLES,
  GIBSON_TOWER_LIGHT_TIMINGS,
  resolveGibsonBackdropPlan,
} from "@t3tools/shared/gibsonTheme";
import { use, useSyncExternalStore, type CSSProperties } from "react";

import { useTheme } from "../../hooks/useTheme";
import { isWindowInView, subscribeWindowInView } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import {
  getThemePreviewAppearance,
  resolveThemeHalf,
  subscribeToThemePreview,
} from "../../themePalette";
import { gibsonTowerLightUrls } from "../../themeScenes";
import { HiddenThreadContext } from "./backgroundThread";

function readPreviewActive(): boolean {
  return getThemePreviewAppearance() !== null;
}

export function GibsonBackdrop() {
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const hiddenThread = use(HiddenThreadContext);
  const ownerWindow = useOwnerWindow();
  const windowInView = useSyncExternalStore(
    (listener) => subscribeWindowInView(listener, ownerWindow),
    () => isWindowInView(ownerWindow),
    () => true,
  );
  const previewActive = useSyncExternalStore(
    subscribeToThemePreview,
    readPreviewActive,
    () => false,
  );
  if (previewActive) return null;

  const activeThemeId = resolveThemeHalf(theme, themeHalves, resolvedTheme);
  const plan = resolveGibsonBackdropPlan({
    themeId: activeThemeId,
    isPanel: false,
    appActive: !hiddenThread && windowInView,
    reducedMotion: false,
  });
  if (!plan) return null;

  const towerUrls = plan.showTowerLights ? gibsonTowerLightUrls(plan.themeId) : undefined;
  const towerStyle =
    plan.themeId === "pc-gibson-95-v4" || plan.themeId === "pc-gibson-95-v3"
      ? GIBSON_TOWER_LIGHT_STYLES[plan.themeId][resolvedTheme]
      : undefined;
  const pcbConfig =
    plan.showPcbPulses &&
    (plan.themeId === "pc-gibson-95-v4" || plan.themeId === "pc-gibson-95-pcb")
      ? GIBSON_PCB_PULSES[plan.themeId]
      : undefined;
  const pcbColors = pcbConfig?.colors[resolvedTheme];
  const traceAnimationName =
    plan.themeId === "pc-gibson-95-pcb" ? "gibson-trace-pcb" : "gibson-trace-v4";

  return (
    <div
      aria-hidden="true"
      data-gibson-backdrop={plan.themeId}
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden select-none"
    >
      {towerUrls && towerStyle
        ? towerUrls.map((url, index) => {
            const timing = GIBSON_TOWER_LIGHT_TIMINGS[index]!;
            const style = {
              backgroundColor: towerStyle.tint,
              maskImage: `url("${url}")`,
              WebkitMaskImage: `url("${url}")`,
              maskSize: "cover",
              WebkitMaskSize: "cover",
              maskPosition: "right bottom",
              WebkitMaskPosition: "right bottom",
              maskRepeat: "no-repeat",
              WebkitMaskRepeat: "no-repeat",
              animationDuration: `${timing.durationMs}ms`,
              animationDelay: `${timing.delayMs}ms`,
              "--gibson-peak": String(towerStyle.peakOpacity),
            } as CSSProperties;
            return (
              <div
                key={url}
                data-gibson-tower-light={index}
                className="gibson-tower-light absolute inset-0"
                style={style}
              />
            );
          })
        : null}

      {pcbConfig && pcbColors ? (
        <svg
          data-gibson-pcb-pulses="true"
          viewBox={`0 0 ${GIBSON_SCENE_SIZE.width} ${GIBSON_SCENE_SIZE.height}`}
          preserveAspectRatio="xMaxYMax slice"
          className="absolute inset-0 size-full"
        >
          {pcbConfig.traces.map((trace) => {
            const dash = pcbConfig.pulseLength;
            const gap = Math.ceil(trace.length + dash + 64);
            const delayMs = -Math.round((1 - trace.startFraction) * pcbConfig.cycleMs);
            const baseStyle = {
              animationName: traceAnimationName,
              animationDuration: `${pcbConfig.cycleMs}ms`,
              animationDelay: `${delayMs}ms`,
              "--gibson-dash-start": `${dash}`,
              "--gibson-dash-end": `${-Math.ceil(trace.length)}`,
            } as CSSProperties;
            return (
              <g key={trace.id}>
                <path
                  d={trace.pathD}
                  fill="none"
                  stroke={pcbColors.halo}
                  strokeWidth={pcbConfig.strokeWidth * 2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={`${dash} ${gap}`}
                  className="gibson-trace-pulse"
                  style={
                    {
                      ...baseStyle,
                      "--gibson-pulse-opacity": String(pcbColors.opacity * 0.35),
                    } as CSSProperties
                  }
                />
                <path
                  d={trace.pathD}
                  fill="none"
                  stroke={pcbColors.core}
                  strokeWidth={pcbConfig.strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={`${dash} ${gap}`}
                  className="gibson-trace-pulse"
                  style={
                    {
                      ...baseStyle,
                      "--gibson-pulse-opacity": String(pcbColors.opacity),
                    } as CSSProperties
                  }
                />
              </g>
            );
          })}
        </svg>
      ) : null}
    </div>
  );
}
