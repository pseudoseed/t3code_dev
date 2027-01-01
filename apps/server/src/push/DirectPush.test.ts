import { it, expect } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as DateTime from "effect/DateTime";
import * as TestClock from "effect/testing/TestClock";
import {
  CALM_HOST_PRESSURE,
  type HostPressure,
  type HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import {
  AuthSessionId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  RunId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { type DirectPushRegistration } from "@t3tools/contracts/directPush";
import { type OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { ActivitySummaries } from "../pseudocode/ActivitySummaries.ts";
import { DirectPush, make } from "./DirectPush.ts";
import { ApnsTransport, type ApnsRequest, type ApnsResult } from "./ApnsTransport.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { AuthSessionRecord, AuthSessionRepository } from "../persistence/AuthSessions.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { aggregateActivity, liveActivityPayload } from "./payloads.ts";

const sessionId = AuthSessionId.make("session");
const environmentId = EnvironmentId.make("environment");
const projectId = ProjectId.make("project");
const threadId = ThreadId.make("thread");
const now = "2026-09-06T12:00:00.000Z";
const registration: DirectPushRegistration = {
  deviceId: "phone",
  bundleId: "test.app",
  apsEnvironment: "production",
  pushToken: "aabb",
  activityToken: "ccdd",
  notificationsEnabled: true,
  liveActivitiesEnabled: true,
};

const activeSession = Schema.decodeSync(AuthSessionRecord)({
  sessionId,
  subject: "user",
  scopes: [AuthOrchestrationReadScope],
  method: "bearer-access-token",
  client: {
    label: null,
    ipAddress: null,
    userAgent: null,
    deviceType: "mobile",
    os: "iOS",
    browser: null,
  },
  issuedAt: now,
  expiresAt: "2099-01-01T00:00:00.000Z",
  lastConnectedAt: null,
  revokedAt: null,
  proofKeyThumbprint: null,
});

function harness() {
  let thread: OrchestrationV2ThreadShell = {
    id: threadId,
    projectId,
    title: "Fix notifications",
    pullRequests: [],
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    createdBy: "user",
    creationSource: "web",
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    activeRunId: null,
    latestRunId: RunId.make("run"),
    latestVisibleMessage: null,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    status: "running",
    pendingRuntimeRequest: null,
    latestRunStartedAt: DateTime.makeUnsafe(now),
    createdAt: DateTime.makeUnsafe(now),
    updatedAt: DateTime.makeUnsafe(now),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    latestUserMessageAt: DateTime.makeUnsafe(now),
    hasActionableProposedPlan: false,
  };
  const project = {
    id: projectId,
    title: "Project",
    workspaceRoot: "/test",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  const requests: ApnsRequest[] = [];
  let result: ApnsResult = { status: 200 };
  let revoked = false;
  let summary: string | undefined;
  let turnItems: Array<Record<string, unknown>> = [];
  const secrets = new Map<string, Uint8Array>();
  const layer = Layer.effect(DirectPush, make).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ActivitySummaries)({
          enrich: ({ state }) => Effect.succeed({ ...state, ...(summary ? { summary } : {}) }),
        }),
        Layer.succeed(ApnsTransport, {
          bundleId: "test.app",
          send: (request) =>
            Effect.sync(() => {
              requests.push(request);
              return result;
            }),
        }),
        Layer.mock(ServerSecretStore)({
          get: (key) => Effect.sync(() => Option.fromNullishOr(secrets.get(key))),
          set: (key, value) =>
            Effect.sync(() => {
              secrets.set(key, value);
            }),
        }),
        Layer.mock(AuthSessionRepository)({
          getById: () => Effect.sync(() => (revoked ? Option.none() : Option.some(activeSession))),
        }),
        Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
        Layer.mock(ThreadManagementService)({
          getShellSnapshot: () =>
            Effect.succeed({
              schemaVersion: 1,
              snapshotSequence: 0,
              archivedThreads: [],
              threads: [thread],
            }),
          getThreadShell: () => Effect.sync(() => thread),
          getThreadRecords: () => Effect.sync(() => ({ turnItems }) as never),
        }),
        Layer.mock(ProjectService)({
          snapshot: Effect.succeed({ projects: [project], updatedAt: now }),
          getById: () => Effect.succeedSome(project),
        }),
      ),
    ),
  );
  let pendingInput: OrchestrationV2ThreadShell["pendingRuntimeRequest"] = null;
  let pendingApproval: OrchestrationV2ThreadShell["pendingRuntimeRequest"] = null;
  let requestNumber = 0;
  return {
    layer,
    requests,
    secrets,
    summarize: (value: string) => {
      summary = value;
    },
    setTurnItems: (items: Array<Record<string, unknown>>) => {
      turnItems = items;
    },
    change: (
      patch: Partial<OrchestrationV2ThreadShell> & { input?: boolean; approval?: boolean },
    ) => {
      const { input, approval, ...fields } = patch;
      if (input !== undefined)
        pendingInput = input
          ? (pendingInput ?? {
              id: RuntimeRequestId.make(`input:${++requestNumber}`),
              kind: "user_input",
              createdAt: DateTime.makeUnsafe(now),
            })
          : null;
      if (approval !== undefined)
        pendingApproval = approval
          ? (pendingApproval ?? {
              id: RuntimeRequestId.make(`approval:${++requestNumber}`),
              kind: "command",
              createdAt: DateTime.makeUnsafe(now),
            })
          : null;
      thread = {
        ...thread,
        ...fields,
        pendingRuntimeRequest:
          fields.pendingRuntimeRequest !== undefined
            ? fields.pendingRuntimeRequest
            : (pendingApproval ?? pendingInput),
      };
    },
    revoke: () => {
      revoked = true;
    },
    response: (next: ApnsResult) => {
      result = next;
    },
  };
}

it.effect(
  "reconciles silently on registration and alerts once for each new attention phase",
  () => {
    const h = harness();
    return Effect.gen(function* () {
      const push = yield* DirectPush;
      expect((yield* push.register(sessionId, registration)).registered).toBe(true);
      expect(h.requests.some((request) => request.kind === "alert")).toBe(false);
      h.change({ input: true });
      yield* push.publishThread(threadId);
      yield* push.publishThread(threadId);
      h.change({
        title: "Renamed thread",
        updatedAt: DateTime.makeUnsafe("2026-09-06T12:01:00.000Z"),
      });
      yield* push.publishThread(threadId);
      expect(h.requests.filter((request) => request.kind === "alert")).toHaveLength(1);
      h.change({ input: false });
      yield* push.publishThread(threadId);
      h.change({ input: true });
      yield* push.publishThread(threadId);
      expect(h.requests.filter((request) => request.kind === "alert")).toHaveLength(2);
      const alert = h.requests.find((request) => request.kind === "alert")!;
      expect(alert.payload).toMatchObject({
        aps: { sound: "default", "content-available": 1 },
        environmentId,
        threadId,
        directWidget: { environmentId, attentionCount: 1, approvalCount: 0, activeProjectCount: 1 },
      });
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect("does not send to revoked sessions and removes their persisted registrations", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    yield* push.register(sessionId, registration);
    h.requests.length = 0;
    h.revoke();
    h.change({ approval: true });
    yield* push.publishThread(threadId);
    expect(h.requests).toEqual([]);
    expect((yield* push.status(sessionId)).registered).toBe(false);
  }).pipe(Effect.provide(h.layer));
});

it.effect("does not replay an input alert when an overlapping approval resolves", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    yield* push.register(sessionId, registration);
    h.change({ input: true });
    yield* push.publishThread(threadId);
    h.change({ approval: true });
    yield* push.publishThread(threadId);
    h.change({ approval: false });
    yield* push.publishThread(threadId);
    expect(h.requests.filter((request) => request.kind === "alert")).toHaveLength(2);
  }).pipe(Effect.provide(h.layer));
});

it.effect("rejects mismatched bundle IDs and ends activities when disabled or unregistered", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    expect(
      (yield* push.register(sessionId, { ...registration, bundleId: "wrong.app" })).registered,
    ).toBe(false);
    expect(h.requests).toEqual([]);
    yield* push.register(sessionId, registration);
    h.requests.length = 0;
    yield* push.register(sessionId, {
      ...registration,
      liveActivitiesEnabled: false,
      activityToken: null,
    });
    expect(h.requests.find((request) => request.kind === "liveactivity")?.payload).toMatchObject({
      aps: { event: "end" },
    });
    yield* push.unregister(sessionId);
    expect((yield* push.status(sessionId)).registered).toBe(false);
  }).pipe(Effect.provide(h.layer));
});

it.effect("clears invalid tokens without retrying permanent APNs rejections", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    h.response({ status: 410, reason: "Unregistered" });
    yield* push.register(sessionId, registration);
    expect(h.requests).toHaveLength(2);
    h.requests.length = 0;
    h.change({ input: true });
    yield* push.publishThread(threadId);
    expect(h.requests).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});

it("bounds ActivityKit payload bytes with Unicode titles and uses the right layout", () => {
  const aggregate = aggregateActivity(
    Array.from({ length: 3 }, (_, index) => ({
      environmentId,
      threadId: ThreadId.make(`thread-${index}`),
      projectTitle: "😀".repeat(200),
      threadTitle: "😀".repeat(200),
      modelTitle: "😀".repeat(200),
      phase: "running" as const,
      headline: "Working",
      updatedAt: now,
      deepLink: "/threads/test",
    })),
    now,
  );
  const payload = liveActivityPayload(
    aggregate,
    1234,
    false,
    `DirectAgentActivity:${environmentId}`,
  );
  expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(4096);
  expect(payload.aps["content-state"].name).toBe(`DirectAgentActivity:${environmentId}`);
});

it.effect(
  "delivers a generated summary after the immediate phase push, without another phase change",
  () => {
    const h = harness();
    return Effect.gen(function* () {
      const push = yield* DirectPush;
      yield* push.register(sessionId, registration);
      h.requests.length = 0;
      h.summarize("Checking notification delivery retries.");
      yield* push.publishThread(threadId);
      const updates = h.requests.filter((request) => request.kind === "background");
      expect(updates).toHaveLength(1);
      expect(updates[0]?.payload).toMatchObject({
        directWidget: {
          activity: {
            activities: [{ summary: "Checking notification delivery retries." }],
          },
        },
      });
      yield* push.publishThread(threadId);
      expect(h.requests.filter((request) => request.kind === "background")).toHaveLength(1);
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect("sends the final summary after the live activity has ended", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    yield* push.register(sessionId, registration);
    h.change({
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe(now),
    });
    yield* push.publishThread(threadId);
    h.requests.length = 0;
    h.summarize("Fixed retries and verified notification delivery.");
    yield* push.publishThread(threadId);
    expect(h.requests.filter((request) => request.kind === "liveactivity")).toHaveLength(0);
    expect(h.requests.find((request) => request.kind === "background")?.payload).toMatchObject({
      directWidget: {
        activity: {
          activities: [
            { phase: "completed", summary: "Fixed retries and verified notification delivery." },
          ],
        },
      },
    });
  }).pipe(Effect.provide(h.layer));
});

it.effect("heartbeats the widget while an agent is active and stays quiet when idle", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    yield* push.register(sessionId, registration);
    h.requests.length = 0;
    yield* push.refresh();
    expect(h.requests.filter((request) => request.kind === "background")).toHaveLength(0);
    yield* TestClock.adjust("10 minutes");
    yield* push.refresh();
    expect(h.requests.filter((request) => request.kind === "background")).toHaveLength(1);
    expect(h.requests.find((request) => request.kind === "liveactivity")?.payload).toMatchObject({
      aps: { event: "update" },
    });
    h.change({
      status: "idle",
      latestRunId: null,
      updatedAt: DateTime.makeUnsafe("2026-09-06T12:10:00.000Z"),
    });
    yield* push.publishThread(threadId);
    h.requests.length = 0;
    yield* TestClock.adjust("10 minutes");
    yield* push.refresh();
    expect(h.requests).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("reports Apple's last delivery result for the device in status", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    expect((yield* push.status(sessionId)).lastDelivery).toBeUndefined();
    h.response({ status: 403, reason: "BadEnvironmentKeyInToken" });
    yield* push.register(sessionId, registration);
    expect((yield* push.status(sessionId)).lastDelivery).toEqual({
      at: "1970-01-01T00:00:00.000Z",
      kind: "liveactivity",
      status: 403,
      reason: "BadEnvironmentKeyInToken",
    });
    h.response({ status: 200 });
    h.change({ input: true });
    yield* push.publishThread(threadId);
    expect((yield* push.status(sessionId)).lastDelivery).toMatchObject({
      status: 200,
      reason: null,
    });
    yield* push.unregister(sessionId);
    expect((yield* push.status(sessionId)).lastDelivery).toBeUndefined();
  }).pipe(Effect.provide(h.layer));
});

it.effect("sends body deep-link data, extracts request prompts, and ignores auth_refresh", () => {
  const h = harness();
  return Effect.gen(function* () {
    const push = yield* DirectPush;
    yield* push.register(sessionId, registration);
    h.requests.length = 0;
    h.change({
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("auth:1"),
        kind: "auth_refresh",
        createdAt: DateTime.makeUnsafe(now),
      },
    });
    yield* push.publishThread(threadId);
    expect(h.requests.filter((r) => r.kind === "alert")).toEqual([]);

    h.setTurnItems([
      {
        type: "approval_request",
        requestId: RuntimeRequestId.make("approval:1"),
        requestKind: "command",
        prompt: "Run pnpm test in apps/mobile",
      },
    ]);
    h.change({ approval: true });
    yield* push.publishThread(threadId);
    const alert = h.requests.find((r) => r.kind === "alert")!;
    expect(alert.payload).toMatchObject({
      aps: {
        alert: {
          title: "Fix notifications",
          subtitle: "Approval needed · Project",
          body: "Run pnpm test in apps/mobile",
        },
        "interruption-level": "time-sensitive",
      },
      body: {
        environmentId,
        threadId,
        deepLink: `/threads/${environmentId}/${threadId}`,
      },
    });
  }).pipe(Effect.provide(h.layer));
});

it.effect(
  "confirms completions after 5s, skips resumes/snoozed/archived, and alerts failures immediately even when held",
  () => {
    const h = harness();
    const baseMs = Date.parse(now);
    return Effect.gen(function* () {
      yield* TestClock.setTime(baseMs);
      const push = yield* DirectPush;
      const allAlerts = {
        ...registration,
        notifyOnCompletion: true,
        notifyOnFailure: true,
        notifyOnPrChecks: true,
      };
      const onlyNeeded = {
        ...registration,
        deviceId: "phone-2",
        notifyOnCompletion: false,
        notifyOnFailure: true,
      };
      const session2 = AuthSessionId.make("session-2");
      yield* push.register(sessionId, allAlerts);
      yield* push.register(session2, onlyNeeded);
      h.requests.length = 0;

      // 1. Completion waits 5s, uses duration + latest assistant takeaway, skips "only when needed" device.
      yield* TestClock.adjust("2 minutes");
      const completedAt = DateTime.makeUnsafe(baseMs + 2 * 60_000);
      h.change({
        status: "completed",
        latestRunId: RunId.make("run-2"),
        latestRunCompletedAt: completedAt,
        latestVisibleMessage: {
          id: MessageId.make("msg-1"),
          role: "assistant",
          text: "Fixed APNs deep link routing and tests pass.",
          updatedAt: completedAt,
        },
      });
      yield* push.publishThread(threadId);
      expect(h.requests.filter((r) => r.kind === "alert")).toHaveLength(0);

      // Settling during the 5s wait still alerts, and a rename leaves the timer alone.
      h.change({ settledOverride: "settled", title: "Renamed during wait" });
      yield* push.publishThread(threadId);
      yield* TestClock.adjust("5 seconds");
      const completionAlerts = h.requests.filter((r) => r.kind === "alert");
      expect(completionAlerts).toHaveLength(1);
      expect(completionAlerts[0]?.payload).toMatchObject({
        aps: {
          alert: {
            title: "Renamed during wait",
            subtitle: "Done · 2m · Project",
            body: "Fixed APNs deep link routing and tests pass.",
          },
          "interruption-level": "active",
        },
      });

      // Unsettling / unarchiving does not re-alert the same run.
      h.requests.length = 0;
      h.change({ settledOverride: null });
      yield* push.publishThread(threadId);
      yield* TestClock.adjust("5 seconds");
      expect(h.requests.filter((r) => r.kind === "alert")).toHaveLength(0);

      // 2. Resuming inside the 5s window cancels the completion alert.
      yield* TestClock.adjust("10 seconds");
      const run3At = DateTime.makeUnsafe(baseMs + 135_000);
      h.change({
        status: "completed",
        latestRunId: RunId.make("run-3"),
        latestRunCompletedAt: run3At,
      });
      yield* push.publishThread(threadId);
      h.change({
        status: "running",
        activeRunId: RunId.make("run-4"),
        latestRunId: RunId.make("run-4"),
      });
      yield* push.publishThread(threadId);
      yield* TestClock.adjust("5 seconds");
      expect(h.requests.filter((r) => r.kind === "alert")).toHaveLength(0);

      // 3. Failures alert immediately for BOTH phones, even with pending background work (not held!).
      yield* TestClock.adjust("10 seconds");
      const failAt = DateTime.makeUnsafe(baseMs + 150_000);
      h.change({
        status: "failed",
        activeRunId: null,
        latestRunId: RunId.make("run-4"),
        latestRunCompletedAt: failAt,
        lastError: "Build failed: missing provisioning profile\nstack line 2",
        pendingBackgroundTasks: [
          {
            taskId: "bg-1",
            kind: "command",
            status: "running",
            label: "watch",
            createdAt: failAt,
          } as never,
        ],
      });
      yield* push.publishThread(threadId);
      const failureAlerts = h.requests.filter((r) => r.kind === "alert");
      expect(failureAlerts).toHaveLength(2);
      expect(failureAlerts[0]?.payload).toMatchObject({
        aps: {
          alert: {
            body: "Build failed: missing provisioning profile",
          },
          "interruption-level": "time-sensitive",
        },
      });
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect(
  "alerts on PR check pass/fail and merge transitions even when settled, ignoring initial snapshots",
  () => {
    const h = harness();
    const prLink = (
      overrides: Partial<NonNullable<ThreadPullRequestLink["snapshot"]>> = {},
      source: ThreadPullRequestLink["source"] = "created",
    ): ThreadPullRequestLink => ({
      host: "github.com",
      repository: "pseudoseed/t3code_dev",
      number: 168,
      url: "https://github.com/pseudoseed/t3code_dev/pull/168",
      source,
      linkedAt: now,
      snapshot: {
        state: "open",
        title: "Improve iOS widgets and notifications",
        headBranch: "t3/widgets",
        baseBranch: "main",
        isDraft: false,
        updatedAt: now,
        syncedAt: now,
        additions: 42,
        deletions: 11,
        checksState: "pending",
        reviewDecision: "approved",
        ...overrides,
      },
      stack: null,
    });
    return Effect.gen(function* () {
      const push = yield* DirectPush;
      yield* push.register(sessionId, { ...registration, notifyOnPrChecks: true });
      h.requests.length = 0;

      // Newly linked PR with pre-existing snapshot must NOT alert.
      h.change({ settledOverride: "settled", status: "completed", pullRequests: [prLink()] });
      yield* push.publishThread(threadId);
      expect(h.requests.filter((r) => r.kind === "alert")).toHaveLength(0);

      // pending -> passing fires a passive alert even though the thread is settled.
      h.change({ pullRequests: [prLink({ checksState: "passing" })] });
      yield* push.publishThread(threadId);
      const passed = h.requests.filter((r) => r.kind === "alert");
      expect(passed).toHaveLength(1);
      expect(passed[0]?.payload).toMatchObject({
        aps: {
          alert: {
            title: "PR #168 · Fix notifications",
            subtitle: "Checks passed · +42 -11 · Project",
            body: "Approved · Improve iOS widgets and notifications",
          },
          "interruption-level": "passive",
        },
      });

      // open -> merged fires a passive merged alert.
      h.requests.length = 0;
      h.change({ pullRequests: [prLink({ state: "merged", checksState: "passing" })] });
      yield* push.publishThread(threadId);
      const merged = h.requests.filter((r) => r.kind === "alert");
      expect(merged).toHaveLength(1);
      expect(merged[0]?.payload).toMatchObject({
        aps: {
          alert: { subtitle: "Merged · +42 -11 · Project" },
          "interruption-level": "passive",
        },
      });
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect(
  "ends Live Activity at priority 10 with 4h expiration under running mode when thread waits for approval",
  () => {
    const h = harness();
    return Effect.gen(function* () {
      const push = yield* DirectPush;
      yield* push.register(sessionId, { ...registration, liveActivityMode: "running" });
      h.requests.length = 0;

      // Entering waiting_for_approval sends the alert AND immediately ends the running-only Live Activity.
      h.change({ approval: true });
      yield* push.publishThread(threadId);
      const liveEnd = h.requests.find((r) => r.kind === "liveactivity");
      expect(liveEnd).toBeDefined();
      expect(liveEnd?.priority).toBe("10");
      expect(liveEnd?.expirationSeconds).toBe(4 * 60 * 60);
      expect(liveEnd?.payload).toMatchObject({ aps: { event: "end" } });
      expect(h.requests.some((r) => r.kind === "alert")).toBe(true);
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect(
  "reports host vitals and subagent counts, ignores suppressed macOS memory, and alerts once per warning episode",
  () =>
    Effect.gen(function* () {
      const pressureQueue = yield* Queue.unbounded<HostPressure>();
      const readyForNext = yield* Queue.unbounded<void>();
      const watcherInterrupted = yield* Deferred.make<void>();
      let currentPressure: HostPressure = CALM_HOST_PRESSURE;
      let readCalls = 0;
      let subscriptions = 0;
      const requests: ApnsRequest[] = [];
      const secrets = new Map<string, Uint8Array>();
      const hostSnapshot: HostResourcesSnapshot = {
        sampledAt: Date.parse(now),
        cpuUtilization: 0.62,
        cpuCount: 10,
        availableMemoryBytes: 4 * 1024 ** 3,
        totalMemoryBytes: 16 * 1024 ** 3,
        diskFreeBytes: 40 * 1024 ** 3,
        diskTotalBytes: 200 * 1024 ** 3,
      };
      const emitPressure = (next: HostPressure) =>
        Effect.gen(function* () {
          currentPressure = next;
          yield* Queue.offer(pressureQueue, next);
          // The next pull means the watcher fiber finished handling `next`.
          yield* Queue.take(readyForNext);
        });
      const hostLayer = Layer.succeed(HostResources, {
        read: Effect.sync(() => {
          readCalls += 1;
          return hostSnapshot;
        }),
        pressure: Stream.unwrap(
          Effect.sync(() => {
            subscriptions += 1;
            return Stream.fromEffect(
              Queue.offer(readyForNext, undefined).pipe(Effect.andThen(Queue.take(pressureQueue))),
            ).pipe(
              Stream.forever,
              Stream.ensuring(Deferred.succeed(watcherInterrupted, undefined).pipe(Effect.asVoid)),
            );
          }),
        ),
        readPressure: Effect.sync(() => ({ ...currentPressure, unmeasured: [] })),
      });
      const envLayer = Layer.mock(ServerEnvironment)({
        getEnvironmentId: Effect.succeed(environmentId),
        getDescriptor: Effect.succeed({ label: "MacBook Pro" } as never),
      });
      const fullLayer = Layer.effect(DirectPush, make).pipe(
        Layer.provide(
          Layer.mergeAll(
            hostLayer,
            envLayer,
            Layer.mock(ActivitySummaries)({
              enrich: ({ state }) => Effect.succeed(state),
            }),
            Layer.succeed(ApnsTransport, {
              bundleId: "test.app",
              send: (request) =>
                Effect.sync(() => {
                  requests.push(request);
                  return { status: 200 };
                }),
            }),
            Layer.mock(ServerSecretStore)({
              get: (key) => Effect.sync(() => Option.fromNullishOr(secrets.get(key))),
              set: (key, value) =>
                Effect.sync(() => {
                  secrets.set(key, value);
                }),
            }),
            Layer.mock(AuthSessionRepository)({
              getById: () => Effect.succeedSome(activeSession),
            }),
            Layer.mock(ThreadManagementService)({
              getShellSnapshot: () =>
                Effect.succeed({
                  schemaVersion: 1,
                  snapshotSequence: 0,
                  archivedThreads: [],
                  threads: [
                    {
                      id: threadId,
                      projectId,
                      title: "Fix notifications",
                      modelSelection: {
                        instanceId: ProviderInstanceId.make("codex"),
                        model: "gpt-5.4",
                      },
                      lineage: {
                        parentThreadId: null,
                        relationshipToParent: null,
                        rootThreadId: threadId,
                      },
                      latestRunId: RunId.make("run:1"),
                      activeRunId: RunId.make("run:1"),
                      deletedAt: null,
                      status: "running",
                      pendingRuntimeRequest: null,
                      runningSubagentCount: 3,
                      latestRunStartedAt: DateTime.makeUnsafe(now),
                      createdAt: DateTime.makeUnsafe(now),
                      updatedAt: DateTime.makeUnsafe(now),
                      archivedAt: null,
                      settledOverride: null,
                      settledAt: null,
                      latestUserMessageAt: DateTime.makeUnsafe(now),
                      hasActionableProposedPlan: false,
                    } as never,
                  ],
                }),
              getThreadShell: () => Effect.succeed(null),
            }),
            Layer.mock(ProjectService)({
              snapshot: Effect.succeed({
                projects: [
                  {
                    id: projectId,
                    title: "Project",
                    workspaceRoot: "/test",
                    repositoryIdentity: null,
                    defaultModelSelection: null,
                    scripts: [],
                    createdAt: now,
                    updatedAt: now,
                    deletedAt: null,
                  },
                ],
                updatedAt: now,
              }),
              getById: () => Effect.succeedNone,
            }),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const push = yield* DirectPush;
        // Zero registered devices -> pressure watcher has not subscribed.
        expect(subscriptions).toBe(0);

        const registered = yield* push.register(sessionId, registration);
        yield* Queue.take(readyForNext);
        expect(subscriptions).toBe(1);
        expect(registered.runningAgentCount).toBe(1);
        expect(registered.runningSubagentCount).toBe(3);
        expect(registered.host).toMatchObject({
          label: "MacBook Pro",
          cpuPercent: 62,
          memoryUsedPercent: 75,
          diskUsedPercent: 80,
          pressure: "none",
        });

        // Initial emission seeds the watcher silently.
        yield* emitPressure(CALM_HOST_PRESSURE);
        requests.length = 0;
        const readsBeforeOom = readCalls;

        // Suppressed macOS memory pressure (macOSMemory: null) must NOT alert.
        yield* emitPressure({
          ...CALM_HOST_PRESSURE,
          memory: "severe",
          macOSMemory: null,
          severeSince: { memory: 1000 },
        });
        expect(requests.filter((r) => r.kind === "alert")).toHaveLength(0);

        // Real macOS warning episode with culprit thread -> alerts once and skips hostResources.read.
        const macWarning: HostPressure = {
          ...CALM_HOST_PRESSURE,
          memory: "elevated",
          macOSMemory: { since: 2000, agentBytes: 9 * 1024 ** 3 },
          heaviestAgents: [
            {
              threadId,
              agent: "claude",
              memoryBytes: 6 * 1024 ** 3,
              cpuCores: null,
            },
          ],
        };
        yield* emitPressure(macWarning);
        // Same episode repeated -> deduplicated, no second alert.
        yield* emitPressure(macWarning);

        const alerts = requests.filter((r) => r.kind === "alert");
        expect(alerts).toHaveLength(1);
        expect(readCalls).toBe(readsBeforeOom);
        expect(alerts[0]?.payload).toMatchObject({
          aps: {
            "thread-id": `host:${environmentId}`,
            alert: {
              title: "MacBook Pro: high memory",
              body: 'claude on "Fix notifications" using 6.0 GB',
            },
          },
          body: {
            environmentId,
            threadId,
            deepLink: `/threads/${environmentId}/${threadId}`,
          },
        });

        // Opting out of host pressure suppresses a new episode.
        yield* push.register(sessionId, { ...registration, notifyOnHostPressure: false });
        requests.length = 0;
        yield* emitPressure({
          ...CALM_HOST_PRESSURE,
          disk: "severe",
          diskFreeBytes: 2 * 1024 ** 3,
          severeSince: { disk: 3000 },
        });
        expect(requests.filter((r) => r.kind === "alert")).toHaveLength(0);

        // Unregistering the last device tears down the pressure watcher fiber.
        yield* push.unregister(sessionId);
        yield* Deferred.await(watcherInterrupted);
      }).pipe(Effect.provide(fullLayer));
    }),
);
