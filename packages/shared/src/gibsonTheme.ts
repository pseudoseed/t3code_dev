import type { ThemeAppearance } from "./themePalettes.js";

export const GIBSON_THEME_IDS = ["pc-gibson-95-v4", "pc-gibson-95-v3", "pc-gibson-95-pcb"] as const;

export type GibsonThemeId = (typeof GIBSON_THEME_IDS)[number];

export function isGibsonThemeId(themeId: string | undefined): themeId is GibsonThemeId {
  return (
    themeId === "pc-gibson-95-v4" || themeId === "pc-gibson-95-v3" || themeId === "pc-gibson-95-pcb"
  );
}

export const GIBSON_SCENE_SIZE = {
  width: 2304,
  height: 1536,
} as const;

const GIBSON_COMPOSER_CYCLE_MS = 12_800;
export const GIBSON_COMPOSER_BURST_END = 0.41;
export const GIBSON_COMPOSER_BURST_MS = Math.round(
  GIBSON_COMPOSER_CYCLE_MS * GIBSON_COMPOSER_BURST_END,
);
export const GIBSON_COMPOSER_IDLE_MS = 22_000;
const GIBSON_COMPOSER_MIN_BANNER_WIDTH = 280;

export interface GibsonBurstScheduler {
  readonly start: () => void;
  readonly triggerIfIdle: () => void;
  readonly stop: () => void;
}

export function createGibsonBurstScheduler(options: {
  readonly onStartBurst: () => void;
  readonly onStop: () => void;
  readonly schedule: (fn: () => void, delayMs: number) => () => void;
  readonly burstMs?: number;
  readonly idleMs?: number;
}): GibsonBurstScheduler {
  const burstMs = options.burstMs ?? GIBSON_COMPOSER_BURST_MS;
  const idleMs = options.idleMs ?? GIBSON_COMPOSER_IDLE_MS;
  let cancelPending: (() => void) | null = null;
  let running = false;
  let burstActive = false;

  const clearPending = () => {
    cancelPending?.();
    cancelPending = null;
  };

  const runBurst = () => {
    clearPending();
    burstActive = true;
    options.onStartBurst();
    cancelPending = options.schedule(() => {
      cancelPending = null;
      burstActive = false;
      if (!running) return;
      cancelPending = options.schedule(runBurst, idleMs);
    }, burstMs);
  };

  return {
    start() {
      running = true;
      runBurst();
    },
    triggerIfIdle() {
      if (running && !burstActive) runBurst();
    },
    stop() {
      running = false;
      burstActive = false;
      clearPending();
      options.onStop();
    },
  };
}

export interface GibsonComposerStripState {
  readonly rendered: boolean;
  readonly showBanner: boolean;
  readonly animate: boolean;
}

export function resolveGibsonComposerStrip(options: {
  readonly themeId: string | undefined;
  readonly visible: boolean;
  readonly composerWidth: number;
  readonly appActive: boolean;
  readonly reducedMotion: boolean;
  readonly screenActive?: boolean;
}): GibsonComposerStripState {
  const rendered = options.visible && isGibsonThemeId(options.themeId);
  return {
    rendered,
    showBanner: rendered && options.composerWidth >= GIBSON_COMPOSER_MIN_BANNER_WIDTH,
    animate:
      rendered && options.appActive && (options.screenActive ?? true) && !options.reducedMotion,
  };
}

export interface GibsonBackdropPlan {
  readonly themeId: GibsonThemeId;
  readonly showTowerLights: boolean;
  readonly showPcbPulses: boolean;
}

export function resolveGibsonBackdropPlan(options: {
  readonly themeId: string | undefined;
  readonly isPanel: boolean;
  readonly appActive: boolean;
  readonly reducedMotion: boolean;
}): GibsonBackdropPlan | null {
  if (
    !isGibsonThemeId(options.themeId) ||
    options.isPanel ||
    !options.appActive ||
    options.reducedMotion
  ) {
    return null;
  }
  return {
    themeId: options.themeId,
    showTowerLights: options.themeId === "pc-gibson-95-v4" || options.themeId === "pc-gibson-95-v3",
    showPcbPulses: options.themeId === "pc-gibson-95-v4" || options.themeId === "pc-gibson-95-pcb",
  };
}

export interface GibsonPatchFrame {
  readonly at: number;
  readonly col: number;
}

export const GIBSON_PATCH_FRAMES: readonly GibsonPatchFrame[] = [
  { at: 0, col: 0 },
  { at: 0.1, col: 1 },
  { at: 0.11, col: 2 },
  { at: 0.12, col: 3 },
  { at: 0.23, col: 4 },
  { at: 0.275, col: 5 },
  { at: 0.29, col: 6 },
  { at: 0.31, col: 7 },
  { at: 0.32, col: 8 },
  { at: 0.33, col: 9 },
  { at: 0.345, col: 10 },
  { at: 0.36, col: 11 },
  { at: 0.37, col: 12 },
  { at: 0.39, col: 11 },
  { at: 0.41, col: 0 },
  { at: 0.58, col: 1 },
  { at: 0.586, col: 2 },
  { at: 0.594, col: 0 },
  { at: 0.76, col: 13 },
  { at: 0.768, col: 14 },
  { at: 0.776, col: 15 },
  { at: 0.784, col: 0 },
  { at: 0.91, col: 1 },
  { at: 0.92, col: 0 },
];

export interface GibsonHopKeyframe {
  readonly at: number;
  readonly translateY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotateDeg: number;
}

export const GIBSON_HOP_KEYFRAMES: readonly GibsonHopKeyframe[] = [
  { at: 0, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 },
  { at: 0.1, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 },
  { at: 0.14, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: -6 },
  { at: 0.24, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: -6 },
  { at: 0.28, translateY: 0, scaleX: 1.075, scaleY: 0.88, rotateDeg: -10 },
  { at: 0.315, translateY: -4, scaleX: 1, scaleY: 1, rotateDeg: -8 },
  { at: 0.335, translateY: 0, scaleX: 1.07, scaleY: 0.89, rotateDeg: 4 },
  { at: 0.368, translateY: -6, scaleX: 1, scaleY: 1, rotateDeg: 6 },
  { at: 0.39, translateY: 0, scaleX: 1.03, scaleY: 0.96, rotateDeg: 0 },
  { at: 0.41, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 },
  { at: 0.6, translateY: 0, scaleX: 1.018, scaleY: 0.967, rotateDeg: 0 },
  { at: 0.74, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 3 },
  { at: 0.9, translateY: 0, scaleX: 1.018, scaleY: 0.967, rotateDeg: 0 },
  { at: 1, translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 },
];

export interface GibsonDiskKeyframe {
  readonly at: number;
  /** Offset from Patch expressed as min(0, edgeOffset - spanFactor * width). */
  readonly edgeOffset: number;
  readonly spanFactor: number;
  readonly translateY: number;
  readonly rotateDeg: number;
  readonly scale: number;
  readonly opacity: number;
}

export const GIBSON_DISK_KEYFRAMES: readonly GibsonDiskKeyframe[] = [
  { at: 0, edgeOffset: 210, spanFactor: 1, translateY: 0, rotateDeg: 0, scale: 0.6, opacity: 0 },
  {
    at: 0.03,
    edgeOffset: 194,
    spanFactor: 0.92,
    translateY: 0,
    rotateDeg: 0,
    scale: 1,
    opacity: 1,
  },
  {
    at: 0.24,
    edgeOffset: 54,
    spanFactor: 0.26,
    translateY: 0,
    rotateDeg: 0,
    scale: 1,
    opacity: 1,
  },
  {
    at: 0.28,
    edgeOffset: 26,
    spanFactor: 0.13,
    translateY: -9,
    rotateDeg: -10,
    scale: 1,
    opacity: 1,
  },
  {
    at: 0.3,
    edgeOffset: 11,
    spanFactor: 0.06,
    translateY: -8,
    rotateDeg: 6,
    scale: 0.86,
    opacity: 1,
  },
  {
    at: 0.315,
    edgeOffset: -1,
    spanFactor: 0,
    translateY: -5,
    rotateDeg: 0,
    scale: 0.42,
    opacity: 1,
  },
  {
    at: 0.323,
    edgeOffset: 0,
    spanFactor: 0,
    translateY: -4,
    rotateDeg: 0,
    scale: 0.07,
    opacity: 0,
  },
  {
    at: 1,
    edgeOffset: 0,
    spanFactor: 0,
    translateY: -4,
    rotateDeg: 0,
    scale: 0.07,
    opacity: 0,
  },
];

export interface GibsonTowerLightLayerTiming {
  readonly durationMs: number;
  readonly delayMs: number;
}

export const GIBSON_TOWER_LIGHT_TIMINGS: readonly [
  GibsonTowerLightLayerTiming,
  GibsonTowerLightLayerTiming,
  GibsonTowerLightLayerTiming,
  GibsonTowerLightLayerTiming,
] = [
  { durationMs: 5300, delayMs: 0 },
  { durationMs: 7100, delayMs: -2600 },
  { durationMs: 8900, delayMs: -5100 },
  { durationMs: 11300, delayMs: -2400 },
];

export interface GibsonTowerLightStyle {
  readonly tint: string;
  readonly peakOpacity: number;
}

export const GIBSON_TOWER_LIGHT_STYLES: Readonly<
  Record<
    "pc-gibson-95-v4" | "pc-gibson-95-v3",
    Readonly<Record<ThemeAppearance, GibsonTowerLightStyle>>
  >
> = {
  "pc-gibson-95-v4": {
    dark: { tint: "#84f2f8", peakOpacity: 0.72 },
    light: { tint: "#0a4c5e", peakOpacity: 0.56 },
  },
  "pc-gibson-95-v3": {
    dark: { tint: "#8af4ee", peakOpacity: 0.68 },
    light: { tint: "#0f546b", peakOpacity: 0.46 },
  },
};

export interface GibsonScenePoint {
  readonly x: number;
  readonly y: number;
}

export interface GibsonPcbTrace {
  readonly id: string;
  readonly points: readonly GibsonScenePoint[];
  readonly length: number;
  readonly pathD: string;
  readonly startFraction: number;
}

export interface GibsonPcbPulseConfig {
  readonly cycleMs: number;
  readonly pulseDurationMs: number;
  readonly pulseLength: number;
  readonly strokeWidth: number;
  readonly colors: Readonly<
    Record<
      ThemeAppearance,
      {
        readonly core: string;
        readonly halo: string;
        readonly opacity: number;
      }
    >
  >;
  readonly traces: readonly GibsonPcbTrace[];
}

function computePolylineLength(points: readonly GibsonScenePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!;
    const next = points[i]!;
    total += Math.hypot(next.x - prev.x, next.y - prev.y);
  }
  return total;
}

function buildGibsonTracePathD(points: readonly GibsonScenePoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(" ");
}

function projectPcbPoint(x: number, y: number): GibsonScenePoint {
  const f = 650 / (650 - y);
  return { x: 640 + x * f, y: 364 + 272 * f };
}

function createTraces(
  rawRuns: ReadonlyArray<{
    readonly id: string;
    readonly nodes: ReadonlyArray<readonly [number, number]>;
    readonly startFraction: number;
  }>,
  mapPoint: (projected: GibsonScenePoint) => GibsonScenePoint,
): readonly GibsonPcbTrace[] {
  return rawRuns.map((run) => {
    const points = run.nodes.map(([x, y]) => mapPoint(projectPcbPoint(x, y)));
    return {
      id: run.id,
      points,
      length: computePolylineLength(points),
      pathD: buildGibsonTracePathD(points),
      startFraction: run.startFraction,
    };
  });
}

// Scene WebPs are an exact (128, 32) center crop of the 2560x1600 Gibson artwork.
const V4_TRACES = createTraces(
  [
    {
      id: "v4-0",
      nodes: [
        [-432, -309],
        [-329, -309],
        [-286, -266],
        [-286, -196],
      ],
      startFraction: 0,
    },
    {
      id: "v4-1",
      nodes: [
        [484, 120],
        [462, 120],
        [423, 81],
        [423, 59],
      ],
      startFraction: 61 / 420,
    },
    {
      id: "v4-2",
      nodes: [
        [-392, -917],
        [-322, -917],
        [-243, -838],
        [-243, -693],
        [-190, -640],
      ],
      startFraction: 140 / 420,
    },
    {
      id: "v4-3",
      nodes: [
        [455, -220],
        [455, -161],
        [407, -113],
        [378, -113],
      ],
      startFraction: 193 / 420,
    },
    {
      id: "v4-4",
      nodes: [
        [-408, 0],
        [-447, 0],
        [-470, 23],
        [-470, 73],
      ],
      startFraction: 267 / 420,
    },
    {
      id: "v4-5",
      nodes: [
        [398, -675],
        [309, -675],
        [262, -722],
        [180, -722],
        [133, -769],
      ],
      startFraction: 348 / 420,
    },
  ],
  (p) => ({ x: 2 * p.x - 128, y: (4 / 3) * (p.y + 400) - 32 }),
);

const PCB_TRACES = createTraces(
  [
    {
      id: "pcb-0",
      nodes: [
        [455, -220],
        [455, -161],
        [407, -113],
        [378, -113],
      ],
      startFraction: 0,
    },
    {
      id: "pcb-1",
      nodes: [
        [-392, -917],
        [-322, -917],
        [-243, -838],
        [-243, -693],
        [-190, -640],
      ],
      startFraction: 1 / 10,
    },
    {
      id: "pcb-2",
      nodes: [
        [-313, -72],
        [-266, -72],
        [-226, -112],
        [-206, -112],
      ],
      startFraction: 2 / 10,
    },
    {
      id: "pcb-3",
      nodes: [
        [422, 15],
        [452, 15],
        [480, -13],
        [480, -86],
      ],
      startFraction: 3 / 10,
    },
    {
      id: "pcb-4",
      nodes: [
        [-408, 0],
        [-447, 0],
        [-470, 23],
        [-470, 73],
      ],
      startFraction: 4 / 10,
    },
    {
      id: "pcb-5",
      nodes: [
        [398, -581],
        [372, -581],
        [286, -495],
        [153, -495],
      ],
      startFraction: 5 / 10,
    },
    {
      id: "pcb-6",
      nodes: [
        [330, 15],
        [273, 15],
        [237, -21],
        [184, -21],
      ],
      startFraction: 6 / 10,
    },
    {
      id: "pcb-7",
      nodes: [
        [-314, -12],
        [-236, -12],
        [-184, 40],
        [-184, 97],
      ],
      startFraction: 7 / 10,
    },
    {
      id: "pcb-8",
      nodes: [
        [329, 59],
        [318, 59],
        [302, 75],
        [302, 131],
        [271, 162],
        [237, 162],
      ],
      startFraction: 8 / 10,
    },
    {
      id: "pcb-9",
      nodes: [
        [91, -51],
        [91, -166],
        [53, -204],
        [-7, -204],
      ],
      startFraction: 9 / 10,
    },
  ],
  (p) => ({ x: 2 * p.x - 128, y: 2 * p.y - 32 }),
);

export const GIBSON_PCB_PULSES: Readonly<
  Record<"pc-gibson-95-v4" | "pc-gibson-95-pcb", GibsonPcbPulseConfig>
> = {
  "pc-gibson-95-v4": {
    cycleMs: 21_000,
    pulseDurationMs: 1_650,
    pulseLength: 42,
    strokeWidth: 4,
    colors: {
      dark: { core: "#ace4eb", halo: "#5daaba", opacity: 0.62 },
      light: { core: "#003947", halo: "#186b7a", opacity: 0.48 },
    },
    traces: V4_TRACES,
  },
  "pc-gibson-95-pcb": {
    cycleMs: 15_000,
    pulseDurationMs: 1_600,
    pulseLength: 48,
    strokeWidth: 4.5,
    colors: {
      dark: { core: "#ffe1a9", halo: "#e8a36c", opacity: 0.68 },
      light: { core: "#78451e", halo: "#954b19", opacity: 0.52 },
    },
    traces: PCB_TRACES,
  },
};

function wrapProgress(progress: number): number {
  return progress >= 0 && progress < 1 ? progress : ((progress % 1) + 1) % 1;
}

export function sampleGibsonPatchCol(progress: number): number {
  const clamped = wrapProgress(progress);
  let col = 0;
  for (let i = 0; i < GIBSON_PATCH_FRAMES.length; i += 1) {
    const frame = GIBSON_PATCH_FRAMES[i]!;
    if (clamped >= frame.at) col = frame.col;
    else break;
  }
  return col;
}

export function sampleGibsonHop(progress: number): {
  readonly translateY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotateDeg: number;
} {
  const t = wrapProgress(progress);
  for (let i = 1; i < GIBSON_HOP_KEYFRAMES.length; i += 1) {
    const prev = GIBSON_HOP_KEYFRAMES[i - 1]!;
    const next = GIBSON_HOP_KEYFRAMES[i]!;
    if (t <= next.at) {
      const span = next.at - prev.at;
      const u = span > 0 ? (t - prev.at) / span : 0;
      return {
        translateY: prev.translateY + (next.translateY - prev.translateY) * u,
        scaleX: prev.scaleX + (next.scaleX - prev.scaleX) * u,
        scaleY: prev.scaleY + (next.scaleY - prev.scaleY) * u,
        rotateDeg: prev.rotateDeg + (next.rotateDeg - prev.rotateDeg) * u,
      };
    }
  }
  return { translateY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 };
}

export function sampleGibsonDisk(
  progress: number,
  composerWidth: number,
): {
  readonly translateX: number;
  readonly translateY: number;
  readonly rotateDeg: number;
  readonly scale: number;
  readonly opacity: number;
} {
  const t = wrapProgress(progress);
  for (let i = 1; i < GIBSON_DISK_KEYFRAMES.length; i += 1) {
    const prev = GIBSON_DISK_KEYFRAMES[i - 1]!;
    const next = GIBSON_DISK_KEYFRAMES[i]!;
    if (t <= next.at) {
      const span = next.at - prev.at;
      const u = span > 0 ? (t - prev.at) / span : 0;
      const prevX = Math.min(0, prev.edgeOffset - prev.spanFactor * composerWidth);
      const nextX = Math.min(0, next.edgeOffset - next.spanFactor * composerWidth);
      return {
        translateX: prevX + (nextX - prevX) * u,
        translateY: prev.translateY + (next.translateY - prev.translateY) * u,
        rotateDeg: prev.rotateDeg + (next.rotateDeg - prev.rotateDeg) * u,
        scale: prev.scale + (next.scale - prev.scale) * u,
        opacity: prev.opacity + (next.opacity - prev.opacity) * u,
      };
    }
  }
  return { translateX: 0, translateY: -4, rotateDeg: 0, scale: 0.07, opacity: 0 };
}

export function sampleGibsonTracePoint(
  trace: GibsonPcbTrace,
  fraction: number,
): {
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
} {
  const target = Math.max(0, Math.min(1, fraction)) * trace.length;
  let traversed = 0;
  for (let i = 1; i < trace.points.length; i += 1) {
    const a = trace.points[i - 1]!;
    const b = trace.points[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (traversed + segLen >= target || i === trace.points.length - 1) {
      const u = segLen > 0 ? Math.max(0, Math.min(1, (target - traversed) / segLen)) : 0;
      return {
        x: a.x + dx * u,
        y: a.y + dy * u,
        angleRad: Math.atan2(dy, dx),
      };
    }
    traversed += segLen;
  }
  const first = trace.points[0] ?? { x: 0, y: 0 };
  return { x: first.x, y: first.y, angleRad: 0 };
}
