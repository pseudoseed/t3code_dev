import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  type EnvironmentId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type DirectHostCulprit,
  type DirectPushDelivery,
  DirectPushRegistration,
  type DirectPushStatus,
  type DirectWidgetActivityMeta,
  type DirectWidgetPrSummary,
} from "@t3tools/contracts/directPush";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import {
  CALM_HOST_PRESSURE,
  hostPressureWarningKinds,
  type HostPressure,
  type HostPressureKind,
  type HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import {
  buildDirectHostCulprit,
  buildDirectHostVitals,
  countWorkingAgentsAndSubagents,
  effectiveDirectHostPressure,
  projectThreadAwarenessV2,
  type AgentAwarenessState,
  type WorkingCountThreadInput,
} from "@t3tools/shared/agentAwareness";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import { formatBytes } from "@t3tools/shared/formatBytes";
import {
  backgroundWorkHoldsCompletion,
  monitorHoldsWakeCompletion,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { makeForegroundWorkTracker } from "../orchestration-v2/foregroundWork.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { AuthSessionRepository } from "../persistence/AuthSessions.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ActivitySummaries } from "../pseudocode/ActivitySummaries.ts";
import {
  eventThreadId,
  shouldPublishAgentAwarenessEvent,
  snoozedCompletion,
} from "../relay/AgentAwarenessRelay.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import { forkParked } from "../serverActivation.ts";
import { ApnsTransport, ApnsTransportError, type ApnsRequest } from "./ApnsTransport.ts";
import {
  activityIdentity,
  aggregateActivity,
  alertPayload,
  compactAlertPayload,
  compactWidgetUpdate,
  effectiveLiveActivityMode,
  formatCompactDuration,
  formatPrDiff,
  isActive,
  liveActivityPayload,
  shouldShowLiveActivity,
  type DirectAlertInput,
  type DirectAlertKind,
} from "./payloads.ts";

/** Background pushes are budgeted by iOS; below the widget's 25 minute delayed threshold. */
const HEARTBEAT_INTERVAL = "10 minutes";
const COMPLETION_CONFIRM_DELAY = "5 seconds";
const TERMINAL_MAX_LATE_MS = 2 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const LIVE_ACTIVITY_END_EXPIRATION_SECONDS = 4 * 60 * 60;

const RecordSchema = Schema.Struct({
  sessionId: AuthSessionId,
  registration: DirectPushRegistration,
});
type DeviceRecord = typeof RecordSchema.Type;
const RecordsJson = Schema.fromJsonString(Schema.Array(RecordSchema));
const decodeRecords = Schema.decodeUnknownEffect(RecordsJson);
const encodeRecords = Schema.encodeEffect(RecordsJson);
const STORAGE_KEY = "direct-apns-devices";

type TerminalRecord = {
  readonly runId: RunId;
  readonly state: "waiting" | "held" | "done";
  readonly token?: object;
};

type PrObservation = {
  readonly state: "open" | "closed" | "merged" | null;
  readonly checksState: "passing" | "failing" | "pending" | null;
};

type ThreadStatRecord = {
  readonly completedAtMs: number | null;
  readonly unreadReview: boolean;
  readonly prs: ReadonlyArray<{ readonly key: string; readonly summary: DirectWidgetPrSummary }>;
};

export class DirectPushError extends Schema.TaggedError<DirectPushError>()("DirectPushError", {
  message: Schema.String,
}) {}
const operationError = () =>
  new DirectPushError({ message: "Direct push registration or snapshot failed." });

export class DirectPush extends Context.Service<
  DirectPush,
  {
    readonly status: (sessionId: AuthSessionId) => Effect.Effect<DirectPushStatus, DirectPushError>;
    readonly register: (
      sessionId: AuthSessionId,
      registration: DirectPushRegistration,
    ) => Effect.Effect<DirectPushStatus, DirectPushError>;
    readonly unregister: (sessionId: AuthSessionId) => Effect.Effect<void, DirectPushError>;
    readonly publishThread: (threadId: ThreadId) => Effect.Effect<void>;
    readonly refresh: () => Effect.Effect<void>;
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/push/DirectPush") {}

function prKey(link: {
  readonly host: string;
  readonly repository: string;
  readonly number: number;
}): string {
  return `${link.host}:${link.repository}#${link.number}`;
}

function toPrSummary(
  link: NonNullable<OrchestrationV2ThreadShell["pullRequests"]>[number],
): DirectWidgetPrSummary | null {
  if (link.source === "stack-dismissed" || !link.snapshot) return null;
  return {
    number: link.number,
    state: link.snapshot.state,
    ...(link.snapshot.checksState ? { checks: link.snapshot.checksState } : {}),
    ...(link.snapshot.additions !== undefined ? { additions: link.snapshot.additions } : {}),
    ...(link.snapshot.deletions !== undefined ? { deletions: link.snapshot.deletions } : {}),
  };
}

function primaryPrSummary(thread: OrchestrationV2ThreadShell): DirectWidgetPrSummary | undefined {
  const summaries = (thread.pullRequests ?? [])
    .map(toPrSummary)
    .filter((entry): entry is DirectWidgetPrSummary => entry !== null);
  return summaries.find((entry) => entry.state === "open") ?? summaries[0];
}

function buildThreadStat(thread: OrchestrationV2ThreadShell): ThreadStatRecord {
  const completedAtMs = thread.latestRunCompletedAt?.epochMilliseconds ?? null;
  const visitMs = thread.lastVisitedAt?.epochMilliseconds ?? null;
  const unreadReview =
    completedAtMs !== null &&
    (thread.status === "completed" || thread.status === "failed") &&
    thread.settledOverride !== "settled" &&
    thread.latestRunStopRequested !== true &&
    thread.latestRunQuiet !== true &&
    (visitMs === null || completedAtMs > visitMs);
  const prs = (thread.pullRequests ?? []).flatMap((link) => {
    const summary = toPrSummary(link);
    return summary ? [{ key: prKey(link), summary }] : [];
  });
  return { completedAtMs, unreadReview, prs };
}

function isNeverAnnouncedTerminal(thread: OrchestrationV2ThreadShell): boolean {
  return (
    thread.latestRunStopRequested === true ||
    thread.latestRunQuiet === true ||
    thread.delegatedFrom != null ||
    (!isListedThreadLineage(thread.lineage) && thread.lineage.sideChat !== true)
  );
}

function isTerminalHeld(thread: OrchestrationV2ThreadShell): boolean {
  return (
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) ||
    monitorHoldsWakeCompletion(thread)
  );
}

function deviceAcceptsAlert(registration: DirectPushRegistration, kind: DirectAlertKind): boolean {
  if (!registration.notificationsEnabled || !registration.pushToken) return false;
  switch (kind) {
    case "approval":
    case "input":
      return true;
    case "completed":
      return registration.notifyOnCompletion === true;
    case "failed":
      return registration.notifyOnFailure === true;
    case "pr_passed":
    case "pr_failed":
    case "pr_merged":
      return registration.notifyOnPrChecks === true;
    case "host_pressure":
      return registration.notifyOnHostPressure !== false;
  }
}

function pressureEpisodeOf(pressure: HostPressure, kind: HostPressureKind): number | null {
  if (kind === "memory" && pressure.macOSMemory) return pressure.macOSMemory.since;
  return pressure.severeSince?.[kind] ?? null;
}

function buildHostPressureAlert(input: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly kind: HostPressureKind;
  readonly pressure: HostPressure;
  readonly snapshot: HostResourcesSnapshot | null;
  readonly culprit?: DirectHostCulprit | undefined;
}): DirectAlertInput {
  const title =
    input.kind === "memory"
      ? `${input.label}: high memory`
      : input.kind === "disk"
        ? `${input.label}: low disk space`
        : input.kind === "cpu"
          ? `${input.label}: high CPU load`
          : `${input.label}: heavy disk I/O`;
  const totalMem = input.snapshot?.totalMemoryBytes ?? 0;
  const availMem = input.snapshot?.availableMemoryBytes ?? 0;
  const memPct = totalMem > 0 ? Math.round(((totalMem - availMem) / totalMem) * 100) : null;
  const freeDisk = input.pressure.diskFreeBytes ?? input.snapshot?.diskFreeBytes ?? null;
  const cpuPct =
    input.snapshot?.cpuUtilization != null ? Math.round(input.snapshot.cpuUtilization * 100) : null;
  const subtitle =
    input.kind === "memory"
      ? memPct !== null
        ? `${memPct}% RAM · ${formatBytes(availMem)} free`
        : "Memory pressure"
      : input.kind === "disk"
        ? freeDisk !== null
          ? `${formatBytes(freeDisk)} free on disk`
          : "Disk nearly full"
        : input.kind === "cpu"
          ? cpuPct !== null
            ? `${cpuPct}% CPU`
            : "CPU overloaded"
          : "Storage I/O stalled";
  const body = input.culprit
    ? `${input.culprit.agent}${input.culprit.threadTitle ? ` on "${input.culprit.threadTitle}"` : ""} using ${input.culprit.usageLabel}`
    : "Check running agents before turns stall or fail.";
  const severeCritical =
    (input.kind === "memory" || input.kind === "disk") && input.pressure[input.kind] === "severe";
  return {
    kind: "host_pressure",
    environmentId: input.environmentId,
    ...(input.culprit?.threadId ? { threadId: input.culprit.threadId } : {}),
    deepLink: input.culprit?.deepLink ?? "/",
    title,
    subtitle,
    body,
    interruptionLevel: severeCritical ? "time-sensitive" : "active",
  };
}

function runDurationLabel(thread: OrchestrationV2ThreadShell): string | null {
  const start = thread.latestRunStartedAt?.epochMilliseconds;
  const end = thread.latestRunCompletedAt?.epochMilliseconds;
  if (start === undefined || end === undefined || end <= start) return null;
  return formatCompactDuration(end - start);
}

function latestAssistantSnippet(thread: OrchestrationV2ThreadShell): string | null {
  const latest = thread.latestVisibleMessage;
  if (!latest || latest.role !== "assistant") return null;
  const text = assistantCitationsToPlainText(latest.text).replace(/\s+/gu, " ").trim();
  return text.length > 0 ? text : null;
}

function firstErrorLine(error: string | null | undefined): string | null {
  const line = error?.trim().split(/\r?\n/)[0]?.trim();
  return line && line.length > 0 ? line : null;
}

export const make = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  const summaries = yield* Effect.serviceOption(ActivitySummaries);
  const hostResources = yield* Effect.serviceOption(HostResources);
  const transport = yield* ApnsTransport;
  const secrets = yield* ServerSecretStore;
  const sessions = yield* AuthSessionRepository;
  const query = yield* ThreadManagementService;
  const projectService = yield* ProjectService;
  const environment = yield* ServerEnvironment;
  const mutex = yield* Semaphore.make(1);
  const states = new Map<ThreadId, AgentAwarenessState>();
  const threadMeta = new Map<string, DirectWidgetActivityMeta>();
  const threadStats = new Map<ThreadId, ThreadStatRecord>();
  const threadFleet = new Map<ThreadId, WorkingCountThreadInput>();
  const threadTitles = new Map<ThreadId, string>();
  const seenRequests = new Map<ThreadId, Set<string>>();
  const terminalTracker = new Map<ThreadId, TerminalRecord>();
  const seenPrStates = new Map<string, PrObservation>();
  const lastWidgetPush = new Map<AuthSessionId, number>();
  // In memory: a restart clears it, and the next push records a fresh result.
  const lastDelivery = new Map<AuthSessionId, DirectPushDelivery>();
  let lastHostSnapshot: HostResourcesSnapshot | null = null;
  let lastHostPressure: HostPressure = CALM_HOST_PRESSURE;
  let lastHostLabel: string | null = null;
  let pressureWatcherFiber: Fiber.Fiber<void, never> | null = null;
  const seenPressureEpisodes = new Map<HostPressureKind, number>();
  let startedWatchingAt = (yield* DateTime.now).epochMilliseconds;

  const fleetCounts = () => countWorkingAgentsAndSubagents(threadFleet.values());

  const resolveHostLabel = () =>
    lastHostLabel !== null
      ? Effect.succeed(lastHostLabel)
      : environment.getDescriptor.pipe(
          Effect.map((descriptor) => {
            lastHostLabel = descriptor.label;
            return descriptor.label;
          }),
          Effect.catchCause(() => Effect.succeed("Server")),
        );

  // Sample outside the mutex and never spawn subprocesses while macOS is under memory pressure.
  const sampleHostSnapshotSafely = Effect.fn("DirectPush.sampleHostSnapshotSafely")(function* (
    knownPressure?: HostPressure,
  ) {
    yield* resolveHostLabel();
    if (Option.isNone(hostResources)) return lastHostSnapshot;
    const pressure =
      knownPressure ??
      (yield* hostResources.value.readPressure.pipe(
        Effect.catchCause(() => Effect.succeed(lastHostPressure)),
      ));
    lastHostPressure = pressure;
    if (pressure.memory === "severe" || pressure.macOSMemory != null) {
      return lastHostSnapshot;
    }
    const reading = yield* hostResources.value.read.pipe(
      Effect.timeoutOption("500 millis"),
      Effect.catchCause(() => Effect.succeed(Option.none<HostResourcesSnapshot>())),
    );
    if (Option.isSome(reading)) lastHostSnapshot = reading.value;
    return lastHostSnapshot;
  });

  const currentHostVitals = (environmentId: EnvironmentId, nowMs: number) =>
    buildDirectHostVitals({
      environmentId,
      label: lastHostLabel ?? "Server",
      snapshot: lastHostSnapshot,
      pressure: lastHostPressure,
      nowMs,
      threadTitleFor: (id) => states.get(id)?.threadTitle ?? threadTitles.get(id),
    });

  const rememberDelivery = (
    sessionId: AuthSessionId,
    kind: DirectPushDelivery["kind"],
    status: number | null,
    reason: string | null,
  ) =>
    DateTime.now.pipe(
      Effect.map((at) => {
        lastDelivery.set(sessionId, { at: DateTime.formatIso(at), kind, status, reason });
      }),
    );

  let hydrated = false;
  const stored = yield* secrets.get(STORAGE_KEY);
  let records: readonly DeviceRecord[] = Option.isSome(stored)
    ? yield* decodeRecords(new TextDecoder().decode(stored.value))
    : [];

  const persist = Effect.fn("DirectPush.persist")(function* (next: readonly DeviceRecord[]) {
    const json = yield* encodeRecords(next);
    yield* secrets.set(STORAGE_KEY, new TextEncoder().encode(json));
    records = next;
  });

  const recordThreadMeta = (deepLink: string, thread: OrchestrationV2ThreadShell) => {
    const started = thread.activityRunStartedAt ?? thread.latestRunStartedAt;
    const pr = primaryPrSummary(thread);
    const meta: DirectWidgetActivityMeta = {
      ...(started ? { startedAt: DateTime.formatIso(started) } : {}),
      ...(pr ? { pr } : {}),
    };
    if (meta.startedAt || meta.pr) threadMeta.set(deepLink, meta);
    else threadMeta.delete(deepLink);
  };

  const visibleActivityMeta = (activities: ReadonlyArray<{ readonly deepLink: string }>) =>
    Object.fromEntries(
      activities.flatMap((row) => {
        const meta = threadMeta.get(row.deepLink);
        return meta ? [[row.deepLink, meta]] : [];
      }),
    );

  const hydrate = Effect.gen(function* () {
    if (hydrated) return;
    const snapshot = yield* query.getShellSnapshot();
    const environmentId = yield* environment.getEnvironmentId;
    const projects = new Map(
      (yield* projectService.snapshot).projects.map((project) => [project.id, project]),
    );
    for (const thread of snapshot.threads) {
      if (thread.archivedAt === null && thread.deletedAt === null) {
        threadFleet.set(thread.id, thread);
        threadTitles.set(thread.id, thread.title);
      }
      if (
        thread.latestRunId !== null &&
        (thread.status === "completed" || thread.status === "failed")
      ) {
        terminalTracker.set(thread.id, { runId: thread.latestRunId, state: "done" });
      }
      const project = projects.get(thread.projectId);
      if (!project || thread.archivedAt !== null) continue;
      threadStats.set(thread.id, buildThreadStat(thread));
      for (const link of thread.pullRequests ?? []) {
        if (link.source === "stack-dismissed") continue;
        seenPrStates.set(prKey(link), {
          state: link.snapshot?.state ?? null,
          checksState: link.snapshot?.checksState ?? null,
        });
      }
      const state = projectThreadAwarenessV2({ environmentId, project, thread });
      if (state) {
        states.set(thread.id, state);
        recordThreadMeta(state.deepLink, thread);
      }
      seenRequests.set(
        thread.id,
        new Set(
          thread.pendingRuntimeRequest && thread.pendingRuntimeRequest.kind !== "auth_refresh"
            ? [thread.pendingRuntimeRequest.id]
            : [],
        ),
      );
    }
    startedWatchingAt = (yield* DateTime.now).epochMilliseconds;
    hydrated = true;
  });

  const aggregate = Effect.gen(function* () {
    yield* hydrate;
    return aggregateActivity(states.values(), DateTime.formatIso(yield* DateTime.now));
  });

  const collectWidgetStats = (nowMs: number) => {
    let completedToday = 0;
    let readyToReviewCount = 0;
    const openPrs = new Map<string, DirectWidgetPrSummary>();
    for (const stat of threadStats.values()) {
      if (stat.completedAtMs !== null && nowMs - stat.completedAtMs < DAY_MS) {
        completedToday += 1;
      }
      if (stat.unreadReview) readyToReviewCount += 1;
      for (const { key, summary } of stat.prs) {
        if (summary.state === "open") openPrs.set(key, summary);
      }
    }
    let passingPrCount = 0;
    let failingPrCount = 0;
    for (const pr of openPrs.values()) {
      if (pr.checks === "passing") passingPrCount += 1;
      else if (pr.checks === "failing") failingPrCount += 1;
    }
    return {
      completedToday,
      readyToReviewCount,
      openPrCount: openPrs.size,
      passingPrCount,
      failingPrCount,
    };
  };

  const readPendingRequestDetail = Effect.fn("DirectPush.readPendingRequestDetail")(function* (
    thread: OrchestrationV2ThreadShell,
  ) {
    const request = thread.pendingRuntimeRequest;
    if (!request || request.kind === "auth_refresh") return null;
    const runId = thread.activeRunId ?? thread.latestRunId;
    const projection = yield* query
      .getThreadRecords(thread.id, ["turnItems"], {
        turnItemRunIds: runId ? [runId] : [],
      })
      .pipe(Effect.catchCause(() => Effect.succeed(null)));
    if (!projection) return null;
    for (let index = projection.turnItems.length - 1; index >= 0; index -= 1) {
      const item = projection.turnItems[index]!;
      if (item.type === "approval_request" && item.requestId === request.id) {
        const text = (item.prompt ?? item.reason)?.trim();
        if (text) return text;
      }
      if (item.type === "user_input_request" && item.requestId === request.id) {
        const first = item.questions[0];
        const text = (first?.question ?? first?.header)?.trim();
        if (text) return text;
      }
    }
    return null;
  });

  const send = (request: ApnsRequest) =>
    transport.send(request).pipe(
      Effect.filterOrFail(
        (response) => response.status !== 429 && response.status < 500,
        (response) =>
          new ApnsTransportError({
            message: `APNs temporarily unavailable (${response.status}).`,
          }),
      ),
      Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2 }),
    );

  const deliver = Effect.fn("DirectPush.deliver")(function* (
    record: DeviceRecord,
    alerts: ReadonlyArray<DirectAlertInput>,
    forceEnd = false,
    statusChanged = false,
  ) {
    const registration = record.registration;
    if (registration.bundleId !== transport.bundleId) return;
    const session = yield* sessions.getById({ sessionId: record.sessionId });
    const now = yield* DateTime.now;
    if (
      Option.isNone(session) ||
      session.value.revokedAt !== null ||
      session.value.expiresAt.epochMilliseconds <= now.epochMilliseconds ||
      !session.value.scopes.includes(AuthOrchestrationReadScope)
    ) {
      yield* persist(records.filter((item) => item !== record));
      lastDelivery.delete(record.sessionId);
      yield* syncPressureWatcher();
      return;
    }
    const push = Effect.fn("DirectPush.send")(function* (
      kind: "alert" | "liveactivity" | "background",
      token: string,
      payload: unknown,
      options?: { readonly priority?: "5" | "10"; readonly expirationSeconds?: number },
    ) {
      const response = yield* send({
        token,
        kind,
        environment: registration.apsEnvironment,
        payload,
        ...(kind === "background" ? { collapseId: "agent-widget" } : {}),
        ...(options?.priority ? { priority: options.priority } : {}),
        ...(options?.expirationSeconds ? { expirationSeconds: options.expirationSeconds } : {}),
      }).pipe(
        Effect.tapError((error) => rememberDelivery(record.sessionId, kind, null, error.message)),
      );
      yield* rememberDelivery(record.sessionId, kind, response.status, response.reason ?? null);
      const tokenInvalid =
        response.status === 410 ||
        response.reason === "BadDeviceToken" ||
        response.reason === "DeviceTokenNotForTopic";
      if (tokenInvalid) {
        const field = kind === "liveactivity" ? "activityToken" : "pushToken";
        yield* persist(
          records.map((item) =>
            item.sessionId === record.sessionId
              ? { ...item, registration: { ...item.registration, [field]: null } }
              : item,
          ),
        );
      }
      if (response.status !== 200)
        yield* Effect.logWarning("Direct APNs delivery rejected", {
          kind,
          status: response.status,
          reason: response.reason,
        });
      return { status: response.status, tokenInvalid };
    });

    const current = [...states.values()];
    const state = yield* aggregate;
    const environmentId = yield* environment.getEnvironmentId;
    const fleet = fleetCounts();
    const host = currentHostVitals(environmentId, now.epochMilliseconds);
    const metaObject = visibleActivityMeta(state.activities);
    const widgetUpdate = compactWidgetUpdate({
      environmentId,
      activity: state,
      attentionCount: current.filter((entry) => entry.phase.startsWith("waiting")).length,
      approvalCount: current.filter((entry) => entry.phase === "waiting_for_approval").length,
      activeProjectCount: new Set(current.filter(isActive).map((entry) => entry.projectId)).size,
      runningAgentCount: fleet.runningAgentCount,
      runningSubagentCount: fleet.runningSubagentCount,
      ...collectWidgetStats(now.epochMilliseconds),
      ...(Object.keys(metaObject).length > 0 ? { activityMeta: metaObject } : {}),
      ...(host ? { host } : {}),
    });

    const acceptedAlert =
      alerts.find((candidate) => deviceAcceptsAlert(registration, candidate.kind)) ?? null;
    if (acceptedAlert && registration.pushToken) {
      yield* push(
        "alert",
        registration.pushToken,
        compactAlertPayload(alertPayload(acceptedAlert), widgetUpdate),
        { priority: "10" },
      );
      lastWidgetPush.set(record.sessionId, now.epochMilliseconds);
    } else if (
      !forceEnd &&
      registration.pushToken &&
      (statusChanged ||
        !lastWidgetPush.has(record.sessionId) ||
        now.epochMilliseconds - lastWidgetPush.get(record.sessionId)! >= 5 * 60_000)
    ) {
      yield* push("background", registration.pushToken, {
        aps: { "content-available": 1 },
        directWidget: widgetUpdate,
      });
      lastWidgetPush.set(record.sessionId, now.epochMilliseconds);
    }

    const mode = effectiveLiveActivityMode(registration);
    if (registration.activityToken && (mode !== "off" || forceEnd)) {
      const show =
        !forceEnd &&
        shouldShowLiveActivity(
          mode,
          state.activities,
          now.epochMilliseconds,
          fleet.runningSubagentCount,
        );
      const end = !show;
      const result = yield* push(
        "liveactivity",
        registration.activityToken,
        liveActivityPayload(
          state,
          Math.floor(now.epochMilliseconds / 1000),
          end,
          `DirectAgentActivity:${environmentId}`,
          registration.appScheme,
          {
            mode,
            meta: metaObject,
            runningAgentCount: fleet.runningAgentCount,
            runningSubagentCount: fleet.runningSubagentCount,
            dismissalDelaySeconds: forceEnd || mode === "off" ? 0 : 15,
            ...(registration.liveActivityTheme ? { theme: registration.liveActivityTheme } : {}),
          },
        ),
        {
          priority: end || acceptedAlert !== null ? "10" : "5",
          ...(end ? { expirationSeconds: LIVE_ACTIVITY_END_EXPIRATION_SECONDS } : {}),
        },
      );
      if (end && (result.status === 200 || result.tokenInvalid)) {
        yield* persist(
          records.map((item) =>
            item.sessionId === record.sessionId
              ? { ...item, registration: { ...item.registration, activityToken: null } }
              : item,
          ),
        );
      }
    }
  });

  const deliverToAll = (alerts: ReadonlyArray<DirectAlertInput>, meaningfulUpdate: boolean) =>
    Effect.forEach(
      records,
      (record) =>
        deliver(record, alerts, false, meaningfulUpdate).pipe(
          Effect.catch(() =>
            Effect.logWarning(
              "Direct APNs delivery failed; will reconcile on the next activity change or device registration.",
            ),
          ),
        ),
      { discard: true },
    );

  const buildCompletedAlert = (input: {
    readonly environmentId: EnvironmentId;
    readonly thread: OrchestrationV2ThreadShell;
    readonly project: Project;
    readonly summary?: string | undefined;
  }): DirectAlertInput => {
    const deepLink = `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.thread.id)}`;
    const duration = runDurationLabel(input.thread);
    const pr = primaryPrSummary(input.thread);
    const prTag = pr ? [`PR #${pr.number}`, formatPrDiff(pr)].filter(Boolean).join(" ") : null;
    const subtitle = ["Done", duration, prTag, input.project.title].filter(Boolean).join(" · ");
    const body = input.summary ?? latestAssistantSnippet(input.thread) ?? "Ready to review.";
    return {
      kind: "completed",
      environmentId: input.environmentId,
      threadId: input.thread.id,
      projectId: input.project.id,
      deepLink,
      title: input.thread.title,
      subtitle,
      body,
    };
  };

  const buildFailedAlert = (input: {
    readonly environmentId: EnvironmentId;
    readonly thread: OrchestrationV2ThreadShell;
    readonly project: Project;
    readonly summary?: string | undefined;
  }): DirectAlertInput => {
    const deepLink = `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.thread.id)}`;
    const duration = runDurationLabel(input.thread);
    const subtitle = ["Failed", duration, input.project.title].filter(Boolean).join(" · ");
    const body = firstErrorLine(input.thread.lastError) ?? input.summary ?? "The agent run failed.";
    return {
      kind: "failed",
      environmentId: input.environmentId,
      threadId: input.thread.id,
      projectId: input.project.id,
      deepLink,
      title: input.thread.title,
      subtitle,
      body,
    };
  };

  const confirmCompleted = (threadId: ThreadId, runId: RunId, token: object) =>
    mutex
      .withPermit(
        Effect.gen(function* () {
          if (!transport.bundleId || terminalTracker.get(threadId)?.token !== token) return;
          const loaded = yield* Effect.all({
            thread: query.getThreadShell(threadId),
            environmentId: environment.getEnvironmentId,
          }).pipe(Effect.catchCause(() => Effect.succeed(null)));
          if (loaded === null) {
            if (terminalTracker.get(threadId)?.token === token) terminalTracker.delete(threadId);
            yield* Effect.logWarning("Could not confirm direct push completion.");
            return;
          }
          const thread = loaded.thread;
          if (!thread || thread.latestRunId !== runId || thread.status !== "completed") {
            if (terminalTracker.get(threadId)?.token === token) terminalTracker.delete(threadId);
            return;
          }
          if (
            isNeverAnnouncedTerminal(thread) ||
            thread.archivedAt !== null ||
            snoozedCompletion(thread, { phase: "completed" })
          ) {
            terminalTracker.set(threadId, { runId, state: "done" });
            return;
          }
          if (isTerminalHeld(thread)) {
            terminalTracker.set(threadId, { runId, state: "held" });
            return;
          }
          terminalTracker.set(threadId, { runId, state: "done" });
          const project = yield* projectService
            .getById(thread.projectId)
            .pipe(Effect.catchCause(() => Effect.succeed(Option.none<Project>())));
          if (Option.isNone(project)) return;
          const existingSummary = states.get(threadId)?.summary;
          const alert = buildCompletedAlert({
            environmentId: loaded.environmentId,
            thread,
            project: project.value,
            summary: existingSummary,
          });
          yield* deliverToAll([alert], false);
        }),
      )
      .pipe(
        Effect.catchCause(() => Effect.logWarning("Could not finish direct push confirmation.")),
      );

  const syncPressureWatcher: () => Effect.Effect<void> = Effect.fn(
    "DirectPush.syncPressureWatcher",
  )(function* () {
    const shouldWatch =
      transport.bundleId !== null &&
      Option.isSome(hostResources) &&
      records.some((record) => record.registration.pushToken !== null);
    if (!shouldWatch) {
      if (pressureWatcherFiber) {
        const fiber = pressureWatcherFiber;
        pressureWatcherFiber = null;
        yield* Fiber.interrupt(fiber).pipe(Effect.forkIn(scope));
      }
      return;
    }
    if (pressureWatcherFiber || Option.isNone(hostResources)) return;
    const resources = hostResources.value;
    let seeded = false;
    pressureWatcherFiber = yield* resources.pressure.pipe(
      Stream.runForEach((pressure) =>
        Effect.gen(function* () {
          if (!seeded) {
            seeded = true;
            lastHostPressure = pressure;
            for (const kind of hostPressureWarningKinds(pressure)) {
              const episode = pressureEpisodeOf(pressure, kind);
              if (episode !== null) seenPressureEpisodes.set(kind, episode);
            }
            return;
          }
          const prevLevel = effectiveDirectHostPressure(lastHostPressure);
          const nextLevel = effectiveDirectHostPressure(pressure);
          lastHostPressure = pressure;
          if (pressure.memory !== "severe" && pressure.macOSMemory == null) {
            yield* sampleHostSnapshotSafely(pressure);
          } else {
            yield* resolveHostLabel();
          }
          yield* mutex.withPermit(
            Effect.gen(function* () {
              if (records.length === 0) return;
              yield* hydrate;
              const environmentId = yield* environment.getEnvironmentId;
              const label = lastHostLabel ?? "Server";
              const culprit = buildDirectHostCulprit({
                environmentId,
                pressure,
                threadTitleFor: (id) => states.get(id)?.threadTitle ?? threadTitles.get(id),
              });
              const alerts: DirectAlertInput[] = [];
              for (const kind of hostPressureWarningKinds(pressure)) {
                const episode = pressureEpisodeOf(pressure, kind);
                if (episode === null || seenPressureEpisodes.get(kind) === episode) continue;
                seenPressureEpisodes.set(kind, episode);
                alerts.push(
                  buildHostPressureAlert({
                    environmentId,
                    label,
                    kind,
                    pressure,
                    snapshot: lastHostSnapshot,
                    culprit,
                  }),
                );
              }
              if (alerts.length > 0 || prevLevel !== nextLevel) {
                yield* deliverToAll(alerts, true);
              }
            }),
          );
        }).pipe(
          Effect.catchCause(() => Effect.logWarning("Could not handle host pressure update.")),
        ),
      ),
      Effect.forkIn(scope),
    );
  });

  const statusUnsafe = Effect.fn("DirectPush.status")(function* (sessionId: AuthSessionId) {
    const delivery = lastDelivery.get(sessionId);
    const currentActivity = yield* aggregate;
    const environmentId = yield* environment.getEnvironmentId;
    const nowMs = (yield* DateTime.now).epochMilliseconds;
    const activityMeta = visibleActivityMeta(currentActivity.activities);
    const fleet = fleetCounts();
    const host = currentHostVitals(environmentId, nowMs);
    return {
      configured: transport.bundleId !== null,
      bundleId: transport.bundleId,
      registered: records.some(
        (record) =>
          record.sessionId === sessionId && record.registration.bundleId === transport.bundleId,
      ),
      activity: currentActivity,
      runningAgentCount: fleet.runningAgentCount,
      runningSubagentCount: fleet.runningSubagentCount,
      ...(delivery ? { lastDelivery: delivery } : {}),
      ...(Object.keys(activityMeta).length > 0 ? { activityMeta } : {}),
      ...(host ? { host } : {}),
    };
  });
  const status = (sessionId: AuthSessionId) =>
    sampleHostSnapshotSafely().pipe(Effect.andThen(mutex.withPermit(statusUnsafe(sessionId))));

  const register = (sessionId: AuthSessionId, registration: DirectPushRegistration) =>
    sampleHostSnapshotSafely().pipe(
      Effect.andThen(
        mutex.withPermit(
          Effect.gen(function* () {
            if (transport.bundleId !== registration.bundleId) return yield* statusUnsafe(sessionId);
            yield* hydrate;
            const previous = records.find((record) => record.sessionId === sessionId);
            const nextMode = effectiveLiveActivityMode(registration);
            if (
              previous?.registration.activityToken &&
              (nextMode === "off" ||
                (registration.activityToken !== null &&
                  previous.registration.activityToken !== registration.activityToken))
            ) {
              yield* deliver(previous, [], true);
            }
            const record = { sessionId, registration };
            // A reinstall or re-pairing supersedes this device's previous registration.
            yield* persist([
              ...records.filter(
                (item) =>
                  item.sessionId !== sessionId &&
                  item.registration.deviceId !== registration.deviceId,
              ),
              record,
            ]);
            yield* syncPressureWatcher();
            yield* deliver(record, []);
            return yield* statusUnsafe(sessionId);
          }),
        ),
      ),
    );

  const unregister = (sessionId: AuthSessionId) =>
    mutex.withPermit(
      Effect.gen(function* () {
        const record = records.find((item) => item.sessionId === sessionId);
        if (record) yield* deliver(record, [], true).pipe(Effect.ignore);
        yield* persist(records.filter((item) => item.sessionId !== sessionId));
        lastDelivery.delete(sessionId);
        yield* syncPressureWatcher();
      }),
    );

  const checkPrTransitions = (
    environmentId: EnvironmentId,
    thread: OrchestrationV2ThreadShell,
    project: Project,
  ): ReadonlyArray<DirectAlertInput> => {
    if (thread.archivedAt !== null) return [];
    const alerts: DirectAlertInput[] = [];
    const deepLink = `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(thread.id)}`;
    for (const link of thread.pullRequests ?? []) {
      if (link.source === "stack-dismissed") continue;
      const key = prKey(link);
      const prev = seenPrStates.get(key);
      const snapshot = link.snapshot;
      const currState = snapshot?.state ?? null;
      const currChecks = snapshot?.checksState ?? null;
      seenPrStates.set(key, { state: currState, checksState: currChecks });
      if (!prev || prev.state === null || !snapshot || currState === null) continue;
      const diff = formatPrDiff(toPrSummary(link) ?? undefined);
      const reviewPrefix =
        snapshot.reviewDecision === "approved"
          ? "Approved · "
          : snapshot.reviewDecision === "changes-requested"
            ? "Changes requested · "
            : "";
      if (prev.state === "open" && currState === "merged") {
        alerts.push({
          kind: "pr_merged",
          environmentId,
          threadId: thread.id,
          projectId: project.id,
          deepLink,
          title: `PR #${link.number} · ${thread.title}`,
          subtitle: ["Merged", diff, project.title].filter(Boolean).join(" · "),
          body: snapshot.title,
        });
      } else if (
        currState === "open" &&
        prev.checksState !== null &&
        currChecks !== null &&
        currChecks !== prev.checksState
      ) {
        if (currChecks === "passing") {
          alerts.push({
            kind: "pr_passed",
            environmentId,
            threadId: thread.id,
            projectId: project.id,
            deepLink,
            title: `PR #${link.number} · ${thread.title}`,
            subtitle: ["Checks passed", diff, project.title].filter(Boolean).join(" · "),
            body: `${reviewPrefix}${snapshot.title}`,
          });
        } else if (currChecks === "failing") {
          alerts.push({
            kind: "pr_failed",
            environmentId,
            threadId: thread.id,
            projectId: project.id,
            deepLink,
            title: `PR #${link.number} · ${thread.title}`,
            subtitle: ["Checks failed", diff, project.title].filter(Boolean).join(" · "),
            body: snapshot.title,
          });
        }
      }
    }
    return alerts;
  };

  const publishThread = Effect.fn("DirectPush.publishThread")(
    function* (threadId: ThreadId) {
      if (!transport.bundleId) return;
      const nowSampleCheck = (yield* DateTime.now).epochMilliseconds;
      if (
        records.length > 0 &&
        (lastHostSnapshot === null || nowSampleCheck - lastHostSnapshot.sampledAt >= 60_000)
      ) {
        yield* sampleHostSnapshotSafely();
      }
      yield* mutex.withPermit(
        Effect.gen(function* () {
          if (!transport.bundleId) return;
          yield* hydrate;
          const environmentId = yield* environment.getEnvironmentId;
          const nowMs = (yield* DateTime.now).epochMilliseconds;
          const prevFleet = fleetCounts();
          const thread = Option.fromNullishOr(yield* query.getThreadShell(threadId));
          const project = Option.isSome(thread)
            ? yield* projectService.getById(thread.value.projectId)
            : Option.none();

          if (
            Option.isSome(thread) &&
            thread.value.archivedAt === null &&
            thread.value.deletedAt === null
          ) {
            threadFleet.set(threadId, thread.value);
            threadTitles.set(threadId, thread.value.title);
          } else {
            threadFleet.delete(threadId);
            threadTitles.delete(threadId);
          }
          const nextFleet = fleetCounts();
          const fleetChanged =
            prevFleet.runningAgentCount !== nextFleet.runningAgentCount ||
            prevFleet.runningSubagentCount !== nextFleet.runningSubagentCount;

          if (Option.isSome(thread) && Option.isSome(project) && thread.value.archivedAt === null) {
            threadStats.set(threadId, buildThreadStat(thread.value));
          } else {
            threadStats.delete(threadId);
          }

          const prAlerts =
            Option.isSome(thread) && Option.isSome(project)
              ? checkPrTransitions(environmentId, thread.value, project.value)
              : [];

          let next =
            Option.isSome(thread) && Option.isSome(project) && thread.value.archivedAt === null
              ? projectThreadAwarenessV2({
                  environmentId,
                  project: project.value,
                  thread: thread.value,
                })
              : null;
          if (
            next &&
            Option.isSome(summaries) &&
            Option.isSome(thread) &&
            Option.isSome(project) &&
            records.length > 0
          ) {
            next = yield* summaries.value.enrich({
              state: next,
              thread: thread.value,
              project: project.value,
            });
          }

          const previous = states.get(threadId);
          const seen = seenRequests.get(threadId) ?? new Set<string>();
          const rawRequest = Option.isSome(thread) ? thread.value.pendingRuntimeRequest : null;
          const request = rawRequest && rawRequest.kind !== "auth_refresh" ? rawRequest : null;
          const requestPhase =
            next !== null && request !== null && !seen.has(request.id)
              ? request.kind === "user_input"
                ? "waiting_for_input"
                : "waiting_for_approval"
              : null;
          if (request) seen.add(request.id);
          // Only recent identities are needed to avoid replaying overlapping requests.
          if (seen.size > 64) seen.delete(seen.values().next().value!);
          seenRequests.set(threadId, seen);

          const alerts: DirectAlertInput[] = [];
          if (next && requestPhase && Option.isSome(thread) && Option.isSome(project)) {
            const requestDetail = yield* readPendingRequestDetail(thread.value);
            const headline =
              requestPhase === "waiting_for_input" ? "Waiting for input" : "Approval needed";
            alerts.push({
              kind: requestPhase === "waiting_for_input" ? "input" : "approval",
              environmentId,
              threadId,
              projectId: project.value.id,
              deepLink: next.deepLink,
              title: next.threadTitle,
              subtitle: `${headline} · ${project.value.title}`,
              body: requestDetail ?? next.summary ?? `${project.value.title} · ${next.threadTitle}`,
            });
          }

          // Terminal run tracking uses a 5s confirmation window before alerting on completions.
          if (Option.isNone(thread)) {
            terminalTracker.delete(threadId);
          } else {
            const shell = thread.value;
            const runId = shell.latestRunId;
            const existing = terminalTracker.get(threadId);
            if (runId === null || (existing && existing.runId !== runId)) {
              terminalTracker.delete(threadId);
            }
            const record = runId === null ? undefined : terminalTracker.get(threadId);
            if (runId === null || (shell.status !== "completed" && shell.status !== "failed")) {
              terminalTracker.delete(threadId);
            } else if (isNeverAnnouncedTerminal(shell)) {
              terminalTracker.set(threadId, { runId, state: "done" });
            } else if (record?.state === "done") {
              // Already decided for this run; unarchive, unsnooze, unsettle, and renames stay silent.
            } else {
              const completedAtMs = shell.latestRunCompletedAt?.epochMilliseconds ?? null;
              const tooOld =
                record === undefined &&
                (completedAtMs === null ||
                  completedAtMs <= startedWatchingAt ||
                  nowMs - completedAtMs > TERMINAL_MAX_LATE_MS);
              if (tooOld || shell.archivedAt !== null) {
                terminalTracker.set(threadId, { runId, state: "done" });
              } else if (shell.status === "failed") {
                terminalTracker.set(threadId, { runId, state: "done" });
                if (Option.isSome(project)) {
                  alerts.push(
                    buildFailedAlert({
                      environmentId,
                      thread: shell,
                      project: project.value,
                      summary: next?.summary,
                    }),
                  );
                }
              } else if (isTerminalHeld(shell)) {
                terminalTracker.set(threadId, { runId, state: "held" });
              } else if (snoozedCompletion(shell, { phase: "completed" })) {
                terminalTracker.set(threadId, { runId, state: "done" });
              } else if (shell.settledOverride === "settled" && record?.state !== "waiting") {
                terminalTracker.set(threadId, { runId, state: "done" });
              } else if (record?.state !== "waiting") {
                const token = {};
                terminalTracker.set(threadId, { runId, state: "waiting", token });
                yield* Effect.sleep(COMPLETION_CONFIRM_DELAY).pipe(
                  Effect.andThen(confirmCompleted(threadId, runId, token)),
                  Effect.forkIn(scope),
                );
              }
            }
          }

          alerts.push(...prAlerts);

          const identityChanged =
            activityIdentity(previous ?? null) !== activityIdentity(next) || fleetChanged;
          if (next) {
            states.set(threadId, next);
            if (Option.isSome(thread)) recordThreadMeta(next.deepLink, thread.value);
          } else {
            if (previous) threadMeta.delete(previous.deepLink);
            states.delete(threadId);
          }

          if (!identityChanged && alerts.length === 0) return;

          // Generation finishes after the phase update. Deliver its result even
          // inside the routine refresh interval; there may be no later event.
          const meaningfulUpdate =
            previous?.phase !== next?.phase ||
            previous?.summary !== next?.summary ||
            prAlerts.length > 0 ||
            fleetChanged;
          yield* deliverToAll(alerts, meaningfulUpdate);
        }),
      );
    },
    Effect.catch(() => Effect.logWarning("Could not publish direct agent activity.")),
  );

  // Long turns emit no shell changes, so devices would otherwise read a working
  // agent as delayed. Routine delivery still applies its own interval.
  const refresh = () =>
    sampleHostSnapshotSafely().pipe(
      Effect.andThen(
        mutex.withPermit(
          Effect.gen(function* () {
            if (!transport.bundleId || records.length === 0) return;
            yield* hydrate;
            const hasActiveWork =
              [...states.values()].some(isActive) ||
              fleetCounts().runningSubagentCount > 0 ||
              effectiveDirectHostPressure(lastHostPressure) !== "none";
            if (!hasActiveWork) return;
            yield* deliverToAll([], false);
          }),
        ),
      ),
      Effect.catch(() => Effect.logWarning("Could not refresh direct agent activity.")),
    );

  const start = Effect.fn("DirectPush.start")(function* () {
    if (!transport.bundleId) return;
    yield* syncPressureWatcher();
    if (Option.isSome(summaries))
      yield* forkParked(Stream.runForEach(summaries.value.changes, publishThread));
    yield* forkParked(
      refresh().pipe(
        Effect.repeat(Schedule.spaced(HEARTBEAT_INTERVAL)),
        Effect.delay(HEARTBEAT_INTERVAL),
      ),
    );
    yield* forkParked(
      Effect.gen(function* () {
        const events = query.streamReactorEvents("withTurnItems");
        yield* mutex
          .withPermit(
            Effect.gen(function* () {
              yield* hydrate;
              startedWatchingAt = (yield* DateTime.now).epochMilliseconds;
            }),
          )
          .pipe(Effect.catch(() => Effect.logWarning("Direct push initial snapshot unavailable.")));
        const queued = new Set<ThreadId>();
        const isForegroundItem = makeForegroundWorkTracker();
        const worker = yield* makeDrainableWorker((threadId: ThreadId) => {
          queued.delete(threadId);
          return publishThread(threadId);
        });
        yield* events.pipe(
          Stream.runForEach((event) => {
            const threadId = eventThreadId(event);
            const foreground = isForegroundItem(event);
            const subagentTurnItem =
              event.type === "turn-item.updated" && event.payload.type === "subagent";
            if (
              !threadId ||
              (!shouldPublishAgentAwarenessEvent(event, foreground) && !subagentTurnItem) ||
              queued.has(threadId)
            )
              return Effect.void;
            queued.add(threadId);
            return worker.enqueue(threadId);
          }),
        );
      }),
    );
  });

  return DirectPush.of({
    status: Effect.fn("DirectPush.status")((id) =>
      status(id).pipe(Effect.mapError(operationError)),
    ),
    register: Effect.fn("DirectPush.register")((id, registration) =>
      register(id, registration).pipe(Effect.mapError(operationError)),
    ),
    unregister: Effect.fn("DirectPush.unregister")((id) =>
      unregister(id).pipe(Effect.mapError(operationError)),
    ),
    publishThread,
    refresh,
    start,
  });
});
export const layer = Layer.effect(DirectPush, make);
