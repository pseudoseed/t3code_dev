import type {
  OrchestrationV2StoredEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";

import { metricAttributes, toolCallDuration, toolCallsTotal } from "../observability/Metrics.ts";
import { elapsed } from "./RunMetrics.ts";

const REMEMBERED_CALLS = 4096;
const FINISHED: ReadonlySet<OrchestrationV2TurnItem["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

const TOOL_TYPES: Partial<Record<OrchestrationV2TurnItem["type"], string>> = {
  command_execution: "command",
  file_change: "file_edit",
  file_search: "search",
  web_search: "search",
  dynamic_tool: "tool",
};

/**
 * Counts and times finished tool calls. Runs under the publish lane, so it must do no I/O; the
 * provider comes from the event, which has one even when the call belongs to no run.
 */
export const makeToolCallRecorder = () => {
  // A provider can report a finished call again.
  const counted = new Set<string>();
  return Effect.fnUntraced(function* (events: ReadonlyArray<OrchestrationV2StoredEvent>) {
    for (const { event } of events) {
      if (event.type !== "turn-item.updated" || !FINISHED.has(event.payload.status)) continue;
      const item = event.payload;
      const toolType = TOOL_TYPES[item.type];
      // PseudoCode stores its own steps, such as preparing a worktree, without a native reference.
      if (toolType === undefined || item.nativeItemRef === null || counted.has(item.id)) continue;
      counted.add(item.id);
      if (counted.size > REMEMBERED_CALLS) counted.delete(counted.values().next().value!);
      const labels = { toolType, provider: event.providerInstanceId ?? "unknown" };
      yield* Metric.update(
        Metric.withAttributes(
          toolCallsTotal,
          metricAttributes({ ...labels, outcome: item.status }),
        ),
        1,
      );
      const duration = elapsed(item.startedAt, item.completedAt);
      if (duration !== undefined) {
        yield* Metric.update(
          Metric.withAttributes(toolCallDuration, metricAttributes(labels)),
          duration,
        );
      }
    }
  }, Effect.uninterruptible);
};
