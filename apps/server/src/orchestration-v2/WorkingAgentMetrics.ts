import { countWorkingAgentsAndSubagents } from "@t3tools/shared/agentAwareness";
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
  const { threads } = yield* (
    projections
      .getShellSnapshot({ activityCandidatesOnly: true, location: "active" })
      // Two samples a minute would otherwise fill the local trace file with this read's spans.
      .pipe(Effect.withTracerEnabled(false))
  );
  const counts = countWorkingAgentsAndSubagents(threads);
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
        Effect.catch((cause) => Effect.logWarning("working agent metrics not sampled", { cause })),
        Effect.repeat(Schedule.spaced(SAMPLE_INTERVAL)),
      ),
    );
  }),
);
