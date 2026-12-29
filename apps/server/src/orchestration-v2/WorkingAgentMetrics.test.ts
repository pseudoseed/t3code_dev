import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as WorkingAgentMetrics from "./WorkingAgentMetrics.ts";

const now = DateTime.makeUnsafe("2026-12-28T12:00:00.000Z");
const provider = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId: provider, model: "claude-opus-5-6" };
const parentId = ThreadId.make("thread:parent");
const childId = ThreadId.make("thread:child");
const idleId = ThreadId.make("thread:idle");

const createThread = Effect.fnUntraced(function* (
  id: ThreadId,
  lineage: OrchestrationV2AppThread["lineage"],
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  yield* store.apply({
    type: "thread.created",
    id: EventId.make(`event:${id}`),
    threadId: id,
    occurredAt: now,
    payload: {
      createdBy: "user",
      creationSource: "web",
      id,
      projectId: ProjectId.make("project:working"),
      title: id,
      providerInstanceId: provider,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage,
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
  });
});

const setRun = Effect.fnUntraced(function* (
  threadId: ThreadId,
  status: OrchestrationV2Run["status"],
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const runId = RunId.make(`run:${threadId}`);
  yield* store.apply({
    type: status === "running" ? "run.created" : "run.updated",
    id: EventId.make(`event:${runId}:${status}`),
    threadId,
    runId,
    occurredAt: now,
    payload: {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId: provider,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make(`message:${threadId}`),
      rootNodeId: null,
      activeAttemptId: null,
      status,
      queuePosition: null,
      requestedAt: now,
      startedAt: now,
      completedAt: status === "running" ? null : now,
      checkpointId: null,
      contextHandoffId: null,
    },
  });
});

const setBackgroundSubagent = Effect.fnUntraced(function* (threadId: ThreadId, working: boolean) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const providerThreadId = ProviderThreadId.make(`provider:${threadId}`);
  yield* store.apply({
    type: "provider-thread.updated",
    id: EventId.make(`event:${providerThreadId}:${working}`),
    threadId,
    occurredAt: now,
    payload: {
      id: providerThreadId,
      driver: ProviderDriverKind.make("claudeAgent"),
      providerInstanceId: provider,
      providerSessionId: null,
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: null,
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: 1,
      lastRunOrdinal: 1,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: working ? [{ taskId: "task", kind: "subagent" }] : [],
      createdAt: now,
      updatedAt: now,
    },
  });
});

const sampledCounts = Effect.gen(function* () {
  yield* WorkingAgentMetrics.sample;
  return Object.fromEntries(
    (yield* Metric.snapshot).flatMap((metric) =>
      metric.type === "Gauge" && metric.id.startsWith("t3_working_")
        ? [[metric.id, metric.state.value]]
        : [],
    ),
  );
});

it.effect("counts working agents, delegated children and background subagents, then zero", () =>
  Effect.gen(function* () {
    const root = { parentThreadId: null, relationshipToParent: null };
    yield* createThread(parentId, { ...root, rootThreadId: parentId });
    yield* createThread(childId, {
      parentThreadId: parentId,
      relationshipToParent: "subagent",
      rootThreadId: parentId,
    });
    yield* createThread(idleId, { ...root, rootThreadId: idleId });
    yield* setRun(parentId, "running");
    yield* setRun(childId, "running");
    assert.deepEqual(yield* sampledCounts, { t3_working_agents: 1, t3_working_subagents: 1 });

    // The child outlives its parent's turn.
    yield* setRun(parentId, "completed");
    assert.deepEqual(yield* sampledCounts, { t3_working_agents: 0, t3_working_subagents: 1 });

    yield* setRun(childId, "completed");
    yield* setBackgroundSubagent(parentId, true);
    assert.deepEqual(yield* sampledCounts, { t3_working_agents: 0, t3_working_subagents: 1 });

    yield* setBackgroundSubagent(parentId, false);
    assert.deepEqual(yield* sampledCounts, { t3_working_agents: 0, t3_working_subagents: 0 });
  }).pipe(
    Effect.provideService(Metric.MetricRegistry, new Map()),
    Effect.provide(
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(SqlitePersistence.layerMemory),
      ),
    ),
  ),
);
