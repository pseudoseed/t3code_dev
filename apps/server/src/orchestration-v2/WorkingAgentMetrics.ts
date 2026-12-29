import { countWorkingAgentsAndSubagents } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Schedule from "effect/Schedule";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import { ProjectionStoreV2 } from "./ProjectionStore.ts";

const SAMPLE_INTERVAL = "30 seconds";

const workingAgents = Metric.gauge("t3_working_agents", {
  description: "Top-level agents working on a turn, sampled every 30 seconds.",
  attributes: { unit: "{agent}" },
});
const workingSubagents = Metric.gauge("t3_working_subagents", {
  description: "Subagents and workflow steps working, sampled every 30 seconds.",
  attributes: { unit: "{subagent}" },
});

export const sample = Effect.gen(function* () {
  const projections = yield* ProjectionStoreV2;
  // No run completed after now, so this reads only threads that may still be working.
  const completedAfter = DateTime.formatIso(yield* DateTime.now);
  // Untraced: two samples a minute would otherwise fill the local trace file.
  const { threads } = yield* projections
    .getAgentAwarenessSnapshot(undefined, { completedAfter })
    .pipe(Effect.withTracerEnabled(false));
  // The read already leaves out deleted threads.
  const counts = countWorkingAgentsAndSubagents(
    threads.map((thread) => ({ ...thread, deletedAt: null })),
  );
  yield* Metric.update(workingAgents, counts.runningAgentCount);
  yield* Metric.update(workingSubagents, counts.runningSubagentCount);
});

/** Exports how many agents are working while OTLP metrics export is on. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    if (config.otlpMetricsUrl === undefined) return;
    // Parked until startup has recovered the runs a stopped server left marked as running.
    yield* forkParked(
      sample.pipe(
        // Defects included: one would otherwise end the loop and freeze the gauges.
        Effect.catchCause((cause) =>
          Effect.logWarning("working agent metrics not sampled", { cause }),
        ),
        Effect.repeat(Schedule.spaced(SAMPLE_INTERVAL)),
      ),
    );
  }),
);
