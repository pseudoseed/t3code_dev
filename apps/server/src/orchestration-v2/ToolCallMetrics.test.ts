import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { EventId, ProjectId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const now = at("2026-12-28T12:00:00.000Z");
const threadId = ThreadId.make("thread:tools");
const provider = ProviderInstanceId.make("claude-pool");

const threadCreated: OrchestrationV2DomainEvent = {
  type: "thread.created",
  id: EventId.make("event:thread"),
  threadId,
  occurredAt: now,
  payload: {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: ProjectId.make("project:tools"),
    title: "Tools",
    providerInstanceId: provider,
    modelSelection: { instanceId: provider, model: "claude-opus-5-6" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  },
};

type ToolFields =
  | { readonly type: "command_execution"; readonly input: string }
  | { readonly type: "dynamic_tool"; readonly toolName: string; readonly input: unknown }
  | { readonly type: "file_change"; readonly fileName: string }
  | { readonly type: "reasoning"; readonly text: string; readonly streaming: boolean };

let sequence = 0;
const itemUpdated = (
  id: string,
  status: OrchestrationV2TurnItem["status"],
  fields: ToolFields,
  nativeItemRef: OrchestrationV2TurnItem["nativeItemRef"] = {
    driver: ProviderDriverKind.make("claudeAgent"),
    nativeId: id,
    strength: "strong",
  },
): OrchestrationV2DomainEvent => ({
  type: "turn-item.updated",
  id: EventId.make(`event:${id}:${(sequence += 1)}`),
  threadId,
  providerInstanceId: provider,
  occurredAt: now,
  payload: {
    id: TurnItemId.make(id),
    threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef,
    parentItemId: null,
    ordinal: sequence,
    status,
    title: null,
    startedAt: now,
    completedAt: status === "running" ? null : at("2026-12-28T12:00:02.000Z"),
    updatedAt: now,
    ...fields,
  },
});

const toolMetrics = Effect.map(Metric.snapshot, (metrics) => ({
  calls: Object.fromEntries(
    metrics.flatMap((metric) =>
      metric.type === "Counter" && metric.id === "t3_tool_calls_total"
        ? [
            [
              ["toolType", "provider", "outcome"]
                .map((name) => metric.attributes?.[name])
                .join(" "),
              metric.state.count,
            ],
          ]
        : [],
    ),
  ),
  times: Object.fromEntries(
    metrics.flatMap((metric) =>
      metric.type === "Histogram" && metric.id === "t3_tool_call_duration"
        ? [[metric.attributes?.["toolType"], [metric.state.count, metric.state.sum]]]
        : [],
    ),
  ),
  timeLabels: [
    ...new Set(
      metrics.flatMap((metric) =>
        metric.id === "t3_tool_call_duration" ? Object.keys(metric.attributes ?? {}) : [],
      ),
    ),
  ].filter((name) => name !== "unit" && name !== "time_unit"),
}));

it.effect("counts each finished tool call once, whichever way its event is stored", () =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    yield* sink.write({ events: [threadCreated] });

    // A lone command or tool event takes the sink's fast path; a batch does not.
    const command = { type: "command_execution", input: "ls" } as const;
    yield* sink.write({ events: [itemUpdated("command", "running", command)] });
    yield* sink.write({ events: [itemUpdated("command", "completed", command)] });
    yield* sink.write({ events: [itemUpdated("command", "completed", command)] });
    yield* sink.write({
      events: [
        itemUpdated("tool", "failed", { type: "dynamic_tool", toolName: "Read", input: {} }),
        itemUpdated("edit", "completed", { type: "file_change", fileName: "a.ts" }),
        itemUpdated("thought", "completed", { type: "reasoning", text: "", streaming: false }),
        // PseudoCode's own worktree preparation is stored as a command, with no provider call behind it.
        itemUpdated("workspace", "completed", command, null),
      ],
    });

    const { calls, times, timeLabels } = yield* toolMetrics;
    assert.deepEqual(calls, {
      "command claude-pool completed": 1,
      "tool claude-pool failed": 1,
      "file_edit claude-pool completed": 1,
    });
    assert.deepEqual(times, {
      command: [1, 2000],
      tool: [1, 2000],
      file_edit: [1, 2000],
    });
    assert.sameMembers(timeLabels, ["toolType", "provider"]);
  }).pipe(
    Effect.provideService(Metric.MetricRegistry, new Map()),
    Effect.provide(
      EventSink.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            EventStore.layer,
            ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
          ),
        ),
        Layer.provide(SqlitePersistence.layerMemory),
      ),
    ),
  ),
);
