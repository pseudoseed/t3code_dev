import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DirectHostVitals } from "@t3tools/contracts/directPush";
import {
  CALM_HOST_PRESSURE,
  type HostPressure,
  type HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import { buildDirectHostVitals, sortDirectHostVitals } from "@t3tools/shared/agentAwareness";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import * as Atom from "effect/reactivity/Atom";
import { useLocale } from "gt-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useThreadShells } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { environmentShellSummaryAtom } from "../../state/workspace";
import {
  agentWidgetContentKey,
  buildAgentWidgetSnapshot,
  type AgentWidgetUsageItem,
} from "../../widgets/agentWidgetSnapshot";
import { ProjectIconSync } from "../../widgets/pseudocode/ProjectIconSync";
import { useWidgetMessagePreviews } from "../../widgets/pseudocode/useWidgetMessagePreviews";
import { saveWidgetSnapshot } from "../../widgets/widgetStorage";
import { createWidgetTheme } from "../../widgets/widgetTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { supportsAgentAwarenessPush } from "./capabilities";

const WIDGET_REFRESH_MS = 10 * 60_000;
const HOST_FOREGROUND_REFRESH_MIN_MS = 60_000;
const liveEnvironmentKeyAtom = Atom.make((get) =>
  [...enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))]
    .filter((environmentId) => get(environmentShell.statusAtom(environmentId)) === "live")
    .join("\n"),
);

const connectedEnvironmentKeyAtom = Atom.make((get) => {
  const presentations = get(environmentPresentations.presentationsAtom);
  return [...enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))]
    .filter((environmentId) => presentations.get(environmentId)?.connection.phase === "connected")
    .join("\n");
});

interface ConnectedHostReading {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly snapshot: HostResourcesSnapshot | null;
  readonly pressure: HostPressure;
}

const connectedHostReadingsAtom = Atom.family((connectedIdsKey: string) =>
  Atom.make((get): readonly ConnectedHostReading[] => {
    if (connectedIdsKey === "") return [];
    const presentations = get(environmentPresentations.presentationsAtom);
    return (connectedIdsKey.split("\n") as EnvironmentId[]).map((environmentId) => {
      const config = get(serverEnvironment.configValueAtom(environmentId));
      const pressure = config?.hostPressure ?? CALM_HOST_PRESSURE;
      const result = get(serverEnvironment.hostResources({ environmentId, input: {} }));
      const label =
        config?.environment.label ??
        presentations.get(environmentId)?.serverConfig?.environment.label ??
        "Server";
      return {
        environmentId,
        label,
        snapshot: result._tag === "Success" ? result.value : null,
        pressure,
      };
    });
  }),
);

const compactWidgetUsageAtom = Atom.make((get): readonly AgentWidgetUsageItem[] => {
  const presentations = get(environmentPresentations.presentationsWithProvidersAtom);
  const pools = collectLimitPools(collectLimitAccounts(presentations), 0);
  const items: AgentWidgetUsageItem[] = [];
  for (const driver of ["claudeAgent", "codex"] as const) {
    const pool = pools.find((candidate) => candidate.driver === driver);
    if (!pool || pool.windows.length === 0) continue;
    const tightest = pool.windows.reduce((best, current) =>
      current.remainingPercent < best.remainingPercent ? current : best,
    );
    items.push({
      name: driver === "claudeAgent" ? "Claude" : "Codex",
      label: tightest.label,
      remaining: Math.round(tightest.remainingPercent),
      color: driver === "claudeAgent" ? "#d97757" : "#38bdf8",
    });
  }
  return items;
}).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));

// The React Compiler cannot lower `import()`, so it stays outside the component.
const loadWidgetLayouts = () =>
  Promise.all([
    import("../../widgets/AgentWidget"),
    import("../../widgets/pseudocode/OverviewWidget"),
  ]);

/** Updates the shared widget snapshot from existing connections, including
 * direct connections without a Cloud Connect account. No transcript subscriptions. */
function IosAgentWidgetSync() {
  const locale = useLocale();
  const {
    themeMode,
    themeIds,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const projects = useProjects();
  const threads = useThreadShells();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const shell = useAtomValue(environmentShellSummaryAtom);
  const liveEnvironmentKey = useAtomValue(liveEnvironmentKeyAtom);
  const connectedEnvironmentKey = useAtomValue(connectedEnvironmentKeyAtom);
  const hostReadings = useAtomValue(connectedHostReadingsAtom(connectedEnvironmentKey));
  const usage = useAtomValue(compactWidgetUsageAtom);
  const previousContent = useRef<string | null>(null);
  const lastTick = useRef(0);
  const lastHostRefreshAt = useRef<number | null>(null);
  const lastPressureSignature = useRef<string | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const onIcon = useCallback(
    (key: string, icon: string | null) =>
      setIcons((previous) => {
        if (previous[key] === (icon ?? undefined)) return previous;
        const next = { ...previous };
        if (icon) next[key] = icon;
        else delete next[key];
        return Object.fromEntries(Object.entries(next).slice(-32));
      }),
    [],
  );
  const activitySnapshot = useMemo(
    () => buildAgentWidgetSnapshot({ projects, threads, captureWork: true }),
    [projects, threads],
  );
  const [refreshTick, setRefreshTick] = useState(0);
  const fetchedMessages = useWidgetMessagePreviews(
    activitySnapshot,
    liveEnvironmentKey,
    refreshTick,
  );
  const visibleProjectKeys = new Set(
    [
      ...activitySnapshot.activities,
      ...(activitySnapshot.work?.recent ?? []),
      ...(activitySnapshot.work?.review ?? []),
    ].map((row) => `${row.environmentId}:${row.projectId}`),
  );
  const widgetTheme = useMemo(
    () =>
      appearanceReady
        ? createWidgetTheme(themeMode, themeVariablesByAppearance, themeIds)
        : undefined,
    [appearanceReady, themeMode, themeVariablesByAppearance, themeIds],
  );
  const hosts = useMemo(() => {
    if (hostReadings.length === 0) return [];
    const titles = new Map(
      threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread.title]),
    );
    const list = hostReadings.flatMap((reading) => {
      const vitals = buildDirectHostVitals({
        environmentId: reading.environmentId,
        label: reading.label,
        snapshot: reading.snapshot,
        pressure: reading.pressure,
        nowMs: reading.snapshot?.sampledAt ?? 0,
        threadTitleFor: (threadId) => titles.get(`${reading.environmentId}:${threadId}`),
      });
      return vitals ? [vitals] : [];
    });
    return sortDirectHostVitals(list);
  }, [hostReadings, threads]);
  const pressureSignature = useMemo(
    () =>
      JSON.stringify(
        hostReadings.map((reading) => [
          reading.environmentId,
          reading.pressure.memory,
          reading.pressure.cpu,
          reading.pressure.io,
          reading.pressure.disk,
          reading.pressure.macOSMemory?.since ?? null,
        ]),
      ),
    [hostReadings],
  );
  const snapshot = useMemo(() => {
    const workProjectKeys = new Set(
      [...(activitySnapshot.work?.recent ?? []), ...(activitySnapshot.work?.review ?? [])].map(
        (row) => `${row.environmentId}:${row.projectId}`,
      ),
    );
    const mergedMessages = {
      ...activitySnapshot.work?.messages,
      ...fetchedMessages,
    };
    const hostByEnv = new Map<string, DirectHostVitals>(
      hosts.map((host) => [host.environmentId, host]),
    );
    return {
      ...activitySnapshot,
      ...(widgetTheme ? { theme: widgetTheme } : {}),
      ...(usage.length > 0 ? { usage } : {}),
      hosts,
      ...(activitySnapshot.environments
        ? {
            environments: activitySnapshot.environments.map((entry) => {
              const host = hostByEnv.get(entry.environmentId);
              return host ? { ...entry, snapshot: { ...entry.snapshot, host } } : entry;
            }),
          }
        : {}),
      ...(activitySnapshot.work
        ? { work: { ...activitySnapshot.work, messages: mergedMessages } }
        : {}),
      projectIcons: Object.fromEntries(
        Object.entries(icons).filter(([key]) => workProjectKeys.has(key)),
      ),
      activities: activitySnapshot.activities.map((row) => {
        const projectIcon = icons[`${row.environmentId}:${row.projectId}`];
        return { ...row, ...(projectIcon ? { projectIcon } : {}) };
      }),
    };
  }, [activitySnapshot, fetchedMessages, hosts, icons, usage, widgetTheme]);
  const contentKey = `${locale}:${liveEnvironmentKey}:${agentWidgetContentKey(snapshot)}`;
  const canPublish = catalog.isReady && (catalog.entries.size === 0 || shell.hasSnapshot);
  const refreshConnectedHosts = useCallback(
    (force: boolean) => {
      if (!connectedEnvironmentKey) return;
      const now = Date.now();
      if (
        !force &&
        lastHostRefreshAt.current !== null &&
        now - lastHostRefreshAt.current < HOST_FOREGROUND_REFRESH_MIN_MS
      ) {
        return;
      }
      lastHostRefreshAt.current = now;
      for (const environmentId of connectedEnvironmentKey.split("\n") as EnvironmentId[]) {
        const pressure = appAtomRegistry.get(
          serverEnvironment.configValueAtom(environmentId),
        )?.hostPressure;
        if (pressure && (pressure.memory === "severe" || pressure.macOSMemory != null)) continue;
        appAtomRegistry.refresh(serverEnvironment.hostResources({ environmentId, input: {} }));
      }
    },
    [connectedEnvironmentKey],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the timer and foreground listener that refresh widget snapshots and host telemetry
  useEffect(() => {
    const timer = setInterval(() => {
      setRefreshTick((tick) => tick + 1);
      refreshConnectedHosts(true);
    }, WIDGET_REFRESH_MS);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") refreshConnectedHosts(false);
    });
    return () => {
      clearInterval(timer);
      appState.remove();
    };
  }, [refreshConnectedHosts]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes host vitals when server pressure state transitions
  useEffect(() => {
    if (lastPressureSignature.current === null) {
      lastPressureSignature.current = pressureSignature;
      return;
    }
    if (lastPressureSignature.current === pressureSignature) return;
    lastPressureSignature.current = pressureSignature;
    refreshConnectedHosts(false);
  }, [pressureSignature, refreshConnectedHosts]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the snapshot to the native widget's shared storage
  useEffect(() => {
    // Register the gallery layout even before a server snapshot is available.
    if (canPublish && previousContent.current === contentKey && refreshTick === lastTick.current)
      return;
    let cancelled = false;
    void loadWidgetLayouts()
      .then(async () => {
        if (cancelled || !canPublish) return;
        await saveWidgetSnapshot(
          snapshot,
          liveEnvironmentKey ? liveEnvironmentKey.split("\n") : [],
        );
        previousContent.current = contentKey;
        lastTick.current = refreshTick;
      })
      .catch((error: unknown) => {
        console.warn("Could not update the agent widget", error);
      });
    return () => {
      cancelled = true;
    };
  }, [canPublish, contentKey, liveEnvironmentKey, snapshot, refreshTick]);
  const visibleProjects = projects.filter((project) =>
    visibleProjectKeys.has(`${project.environmentId}:${project.id}`),
  );
  return visibleProjects.map((project) => (
    <ProjectIconSync
      key={`${project.environmentId}:${project.id}`}
      project={project}
      onIcon={onIcon}
    />
  ));
}

export function AgentWidgetSync() {
  return Platform.OS === "ios" && supportsAgentAwarenessPush() ? <IosAgentWidgetSync /> : null;
}
