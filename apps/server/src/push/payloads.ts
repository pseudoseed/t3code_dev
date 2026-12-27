import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  DirectLiveActivityMode,
  DirectPushRegistration,
  DirectWidgetActivityMeta,
  DirectWidgetPrSummary,
  DirectWidgetUpdate,
} from "@t3tools/contracts/directPush";
import type { RelayAgentActivityAggregateState } from "@t3tools/contracts/relay";
import { selectWidgetActivities, type AgentAwarenessState } from "@t3tools/shared/agentAwareness";

const LIVE_ACTIVITY_STALE_SECONDS = 25 * 60;
const LIVE_ACTIVITY_WAITING_MAX_AGE_MS = 30 * 60_000;

const truncate = (value: string, max = 60) => {
  const clean = value.replace(/\s+/gu, " ").trim();
  const chars = [...clean];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`
    : clean;
};

export function compactWidgetUpdate(input: DirectWidgetUpdate): DirectWidgetUpdate {
  let activities = [...input.activity.activities];
  let activityMeta = input.activityMeta ? { ...input.activityMeta } : undefined;
  const keepVisibleMeta = () => {
    if (!activityMeta) return;
    const links = new Set(activities.map((row) => row.deepLink));
    const filtered = Object.fromEntries(
      Object.entries(activityMeta).filter(([link]) => links.has(link)),
    );
    activityMeta = Object.keys(filtered).length > 0 ? filtered : undefined;
  };
  const build = (): DirectWidgetUpdate => {
    const { activityMeta: _dropped, ...base } = input;
    return {
      ...base,
      activity: { ...input.activity, activities },
      ...(activityMeta ? { activityMeta } : {}),
    };
  };
  keepVisibleMeta();
  if (Buffer.byteLength(JSON.stringify(build())) > 2800 && activityMeta) {
    activityMeta = undefined;
  }
  while (Buffer.byteLength(JSON.stringify(build())) > 2800 && activities.length > 0) {
    activities = activities.slice(0, -1);
  }
  return build();
}

function isRunningPhase(phase: AgentAwarenessState["phase"]): boolean {
  return phase === "starting" || phase === "running";
}

export function isActive(state: Pick<AgentAwarenessState, "phase">) {
  return (
    state.phase === "starting" ||
    state.phase === "running" ||
    state.phase === "waiting_for_approval" ||
    state.phase === "waiting_for_input"
  );
}

export function effectiveLiveActivityMode(
  registration: Pick<DirectPushRegistration, "liveActivitiesEnabled" | "liveActivityMode">,
): DirectLiveActivityMode {
  return registration.liveActivityMode ?? (registration.liveActivitiesEnabled ? "running" : "off");
}

export function shouldShowLiveActivity(
  mode: DirectLiveActivityMode,
  activities: ReadonlyArray<{
    readonly phase: AgentAwarenessState["phase"];
    readonly updatedAt: string;
  }>,
  nowMs: number,
): boolean {
  if (mode === "off") return false;
  if (mode === "running") return activities.some((row) => isRunningPhase(row.phase));
  return activities.some(
    (row) =>
      isRunningPhase(row.phase) ||
      (row.phase.startsWith("waiting") &&
        nowMs - Date.parse(row.updatedAt) < LIVE_ACTIVITY_WAITING_MAX_AGE_MS),
  );
}

export function activityIdentity(state: AgentAwarenessState | null) {
  if (!state) return "null";
  const { updatedAt: _updatedAt, ...rest } = state;
  return JSON.stringify(rest);
}

export function aggregateActivity(
  states: Iterable<AgentAwarenessState>,
  now: string,
): RelayAgentActivityAggregateState {
  const selected = selectWidgetActivities(states, Date.parse(now));
  const active = selected.filter(isActive);
  return {
    title: "Agent activity",
    subtitle: active.length
      ? `${active.length} active agent${active.length === 1 ? "" : "s"}`
      : "All caught up",
    activeCount: active.length,
    updatedAt: now,
    activities: selected.slice(0, 5).map((state) => ({
      environmentId: state.environmentId,
      threadId: state.threadId,
      projectTitle: truncate(state.projectTitle),
      threadTitle: truncate(state.threadTitle),
      modelTitle: truncate(state.modelTitle),
      phase: state.phase,
      status: state.headline,
      ...(state.detail ? { detail: state.detail } : {}),
      ...(state.summary ? { summary: state.summary } : {}),
      ...(state.turnId ? { turnId: state.turnId } : {}),
      ...(state.projectId ? { projectId: state.projectId } : {}),
      updatedAt: state.updatedAt,
      deepLink: state.deepLink,
    })),
  };
}

export function formatCompactDuration(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 1_000) return null;
  const totalSeconds = Math.floor(ms / 1_000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function formatPrDiff(
  pr: Pick<DirectWidgetPrSummary, "additions" | "deletions"> | undefined,
): string | null {
  if (pr?.additions === undefined && pr?.deletions === undefined) return null;
  return `+${pr.additions ?? 0} -${pr.deletions ?? 0}`;
}

export function liveActivityPayload(
  state: RelayAgentActivityAggregateState,
  nowSeconds: number,
  end = false,
  name = "DirectAgentActivity",
  appScheme?: string,
  options?: {
    readonly mode?: DirectLiveActivityMode;
    readonly meta?: Readonly<Record<string, DirectWidgetActivityMeta>>;
    readonly dismissalDelaySeconds?: number;
  },
) {
  const mode = options?.mode;
  const nowMs = nowSeconds * 1000;
  const visibleRows = state.activities.filter((row) => {
    if (end) return true;
    if (mode === "running") return isRunningPhase(row.phase);
    if (mode === "running_and_waiting") {
      return (
        isRunningPhase(row.phase) ||
        (row.phase.startsWith("waiting") &&
          nowMs - Date.parse(row.updatedAt) < LIVE_ACTIVITY_WAITING_MAX_AGE_MS)
      );
    }
    return true;
  });
  const activeCount = end
    ? 0
    : mode === "running"
      ? visibleRows.filter((row) => isRunningPhase(row.phase)).length
      : state.activeCount;
  const rows: Array<{
    environmentId: string;
    threadId: string;
    projectTitle: string;
    threadTitle: string;
    modelTitle: string;
    phase: RelayAgentActivityAggregateState["activities"][number]["phase"];
    status: string;
    summary?: string;
    detail?: string;
    startedAt?: string;
    pr?: DirectWidgetPrSummary;
    updatedAt: string;
    deepLink: string;
  }> = visibleRows.map((row) => {
    const rowMeta = options?.meta?.[row.deepLink];
    return {
      environmentId: row.environmentId,
      threadId: row.threadId,
      projectTitle: row.projectTitle,
      threadTitle: row.threadTitle,
      modelTitle: row.modelTitle,
      phase: row.phase,
      status: row.status,
      ...(row.summary ? { summary: truncate(row.summary, 110) } : {}),
      ...(row.detail ? { detail: truncate(row.detail, 110) } : {}),
      ...(rowMeta?.startedAt ? { startedAt: rowMeta.startedAt } : {}),
      ...(rowMeta?.pr ? { pr: rowMeta.pr } : {}),
      updatedAt: row.updatedAt,
      deepLink: row.deepLink,
    };
  });
  const compact = {
    appScheme,
    title: state.title,
    subtitle: state.subtitle,
    activeCount,
    updatedAt: state.updatedAt,
    activities: rows,
  };
  const dismissalDelay = options?.dismissalDelaySeconds ?? 15;
  const make = () => ({
    aps: {
      timestamp: nowSeconds,
      event: end ? "end" : "update",
      "content-state": { name, props: JSON.stringify(compact) },
      ...(end
        ? { "dismissal-date": nowSeconds + dismissalDelay }
        : { "stale-date": nowSeconds + LIVE_ACTIVITY_STALE_SECONDS }),
    },
  });
  // Shed secondary enrichment first, then trailing rows, to stay inside APNs' 4096-byte cap.
  if (Buffer.byteLength(JSON.stringify(make())) > 4096) {
    for (let index = 1; index < compact.activities.length; index += 1) {
      delete compact.activities[index]!.summary;
      delete compact.activities[index]!.detail;
      delete compact.activities[index]!.pr;
    }
  }
  while (Buffer.byteLength(JSON.stringify(make())) > 4096 && compact.activities.length) {
    compact.activities.pop();
  }
  return make();
}

export type DirectAlertKind =
  | "approval"
  | "input"
  | "completed"
  | "failed"
  | "pr_passed"
  | "pr_failed"
  | "pr_merged";

export interface DirectAlertInput {
  readonly kind: DirectAlertKind;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId?: string | undefined;
  readonly deepLink: string;
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
}

export function alertPayload(input: DirectAlertInput) {
  const interruptionLevel =
    input.kind === "approval" || input.kind === "input" || input.kind === "failed"
      ? "time-sensitive"
      : input.kind === "pr_passed" || input.kind === "pr_merged"
        ? "passive"
        : "active";
  return {
    aps: {
      alert: {
        title: truncate(input.title, 80),
        subtitle: truncate(input.subtitle, 80),
        body: truncate(input.body, 200),
      },
      ...(interruptionLevel !== "passive" ? { sound: "default" } : {}),
      "thread-id": input.projectId
        ? `${input.environmentId}:${input.projectId}`
        : input.environmentId,
      "interruption-level": interruptionLevel,
    },
    // expo-notifications maps userInfo["body"] to request.content.data on iOS remote pushes;
    // keep top-level fields too for older clients and diagnostics.
    body: {
      environmentId: input.environmentId,
      threadId: input.threadId,
      deepLink: input.deepLink,
    },
    environmentId: input.environmentId,
    threadId: input.threadId,
    deepLink: input.deepLink,
  };
}

export function compactAlertPayload(
  alert: ReturnType<typeof alertPayload>,
  directWidget: DirectWidgetUpdate,
) {
  let activities = [...directWidget.activity.activities];
  let activityMeta = directWidget.activityMeta ? { ...directWidget.activityMeta } : undefined;
  const { activityMeta: _dropped, ...widgetBase } = directWidget;
  const build = (includeWidget: boolean) => ({
    ...alert,
    aps: { ...alert.aps, ...(includeWidget ? { "content-available": 1 } : {}) },
    ...(includeWidget
      ? {
          directWidget: {
            ...widgetBase,
            activity: { ...directWidget.activity, activities },
            ...(activityMeta ? { activityMeta } : {}),
          },
        }
      : {}),
  });
  if (Buffer.byteLength(JSON.stringify(build(true))) > 4096 && activityMeta) {
    activityMeta = undefined;
  }
  while (Buffer.byteLength(JSON.stringify(build(true))) > 4096 && activities.length > 0) {
    activities = activities.slice(0, -1);
  }
  return Buffer.byteLength(JSON.stringify(build(true))) <= 4096 ? build(true) : build(false);
}
