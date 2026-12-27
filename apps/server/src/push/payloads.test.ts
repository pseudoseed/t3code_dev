import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AgentAwarenessState } from "@t3tools/shared/agentAwareness";
import { describe, expect, it } from "vite-plus/test";
import {
  aggregateActivity,
  alertPayload,
  compactAlertPayload,
  compactWidgetUpdate,
  liveActivityPayload,
  shouldShowLiveActivity,
} from "./payloads.ts";

const now = "2026-09-06T18:10:00.000Z";
const state: AgentAwarenessState = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
  projectTitle: "Project",
  threadTitle: "Deploy staging",
  modelTitle: "gpt-5.4",
  phase: "running",
  headline: "Agent is working",
  updatedAt: "2026-09-06T18:00:00.000Z",
  deepLink: "/threads/environment/thread",
};

describe("direct activity summaries", () => {
  it("carries recent failure context without counting it as active work or retaining old errors", () => {
    const summary = aggregateActivity(
      [
        state,
        {
          ...state,
          threadId: ThreadId.make("recent"),
          phase: "failed",
          detail: "Credential expired\nInternal stack trace",
        },
        {
          ...state,
          threadId: ThreadId.make("old"),
          phase: "failed",
          updatedAt: "2026-09-05T18:00:00.000Z",
        },
      ],
      now,
    );
    expect(summary.activeCount).toBe(1);
    expect(summary.activities.map((row) => row.threadId)).toEqual(["thread", "recent"]);
    expect(summary.activities[1]?.detail).toBe("Credential expired");
  });

  it("sends Live Activity props with summary, timer start, and PR badge", () => {
    const summary = aggregateActivity(
      [{ ...state, projectId: "project", turnId: "turn", summary: "Deployed", detail: "Note" }],
      now,
    );
    const payload = liveActivityPayload(
      summary,
      100,
      false,
      "DirectAgentActivity:environment",
      "t3code-dev",
      {
        mode: "running",
        meta: {
          [state.deepLink]: {
            startedAt: "2026-09-06T17:58:00.000Z",
            pr: { number: 168, state: "open", checks: "passing", additions: 42, deletions: 11 },
          },
        },
      },
    );
    expect(JSON.parse(payload.aps["content-state"].props)).toEqual({
      appScheme: "t3code-dev",
      title: summary.title,
      subtitle: summary.subtitle,
      activeCount: 1,
      updatedAt: now,
      activities: [
        {
          environmentId: "environment",
          threadId: "thread",
          projectTitle: "Project",
          threadTitle: "Deploy staging",
          modelTitle: "gpt-5.4",
          phase: "running",
          status: "Agent is working",
          summary: "Deployed",
          startedAt: "2026-09-06T17:58:00.000Z",
          pr: { number: 168, state: "open", checks: "passing", additions: 42, deletions: 11 },
          updatedAt: "2026-09-06T18:00:00.000Z",
          deepLink: "/threads/environment/thread",
        },
      ],
    });
  });

  it("keeps the final result when ending an activity and bounds multi-byte payloads", () => {
    const summary = aggregateActivity([{ ...state, phase: "completed" }], now);
    expect(summary.activeCount).toBe(0);
    expect(summary.activities[0]?.phase).toBe("completed");
    const payload = liveActivityPayload(
      {
        ...summary,
        activities: Array.from({ length: 3 }, () => ({
          ...summary.activities[0]!,
          threadTitle: "大".repeat(60),
          projectTitle: "大".repeat(60),
          modelTitle: "大".repeat(60),
          summary: "大".repeat(120),
          detail: "大".repeat(140),
        })),
      },
      100,
      true,
    );
    expect(payload.aps.event).toBe("end");
    expect("dismissal-date" in payload.aps ? payload.aps["dismissal-date"] : undefined).toBe(115);
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(4096);
  });

  it("filters Live Activity visibility by mode and ignores stale waiting prompts", () => {
    const nowMs = Date.parse(now);
    const freshWait = {
      phase: "waiting_for_approval" as const,
      updatedAt: "2026-09-06T18:05:00.000Z",
    };
    const staleWait = {
      phase: "waiting_for_approval" as const,
      updatedAt: "2026-09-06T17:00:00.000Z",
    };
    const running = { phase: "running" as const, updatedAt: "2026-09-06T18:09:00.000Z" };

    expect(shouldShowLiveActivity("off", [running], nowMs)).toBe(false);
    expect(shouldShowLiveActivity("running", [freshWait], nowMs)).toBe(false);
    expect(shouldShowLiveActivity("running", [freshWait], nowMs, 2)).toBe(true);
    expect(shouldShowLiveActivity("running", [running], nowMs)).toBe(true);
    expect(shouldShowLiveActivity("running_and_waiting", [freshWait], nowMs)).toBe(true);
    expect(shouldShowLiveActivity("running_and_waiting", [staleWait], nowMs)).toBe(false);
  });

  it("carries agent/subagent counts on Live Activities, zeroes on end, and supports host_pressure alerts without threadId", () => {
    const stateAgg = aggregateActivity([{ ...state, phase: "running" }], now);
    const live = liveActivityPayload(stateAgg, 100, false, "DirectAgentActivity", "t3code", {
      mode: "running",
      runningAgentCount: 2,
      runningSubagentCount: 5,
    });
    expect(JSON.parse(live.aps["content-state"].props)).toMatchObject({
      runningAgentCount: 2,
      runningSubagentCount: 5,
    });
    const ended = liveActivityPayload(stateAgg, 100, true, "DirectAgentActivity", "t3code", {
      mode: "running",
      runningAgentCount: 2,
      runningSubagentCount: 5,
    });
    expect(JSON.parse(ended.aps["content-state"].props)).toMatchObject({
      activeCount: 0,
      runningAgentCount: 0,
      runningSubagentCount: 0,
    });

    const diskAlert = alertPayload({
      kind: "host_pressure",
      environmentId: EnvironmentId.make("environment"),
      deepLink: "/",
      title: "MacBook Pro: low disk space",
      subtitle: "6.4 GB free on disk",
      body: "Check running agents before turns stall or fail.",
      interruptionLevel: "time-sensitive",
    });
    expect(diskAlert.aps["interruption-level"]).toBe("time-sensitive");
    expect(diskAlert.aps["thread-id"]).toBe("host:environment");
    expect(diskAlert.body).toEqual({
      environmentId: "environment",
      deepLink: "/",
    });
    expect("threadId" in diskAlert.body).toBe(false);
  });

  it("builds structured alerts with iOS body deep-link data and stays within 4096 bytes", () => {
    const alert = alertPayload({
      kind: "pr_passed",
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
      projectId: "project",
      deepLink: "/threads/environment/thread",
      title: "PR #168 · " + "大".repeat(100),
      subtitle: "Checks passed · +42 -11 · Project",
      body: "Approved · " + "大".repeat(250),
    });
    expect(alert.aps["interruption-level"]).toBe("passive");
    expect("sound" in alert.aps).toBe(false);
    expect(alert.aps["thread-id"]).toBe("environment:project");
    expect(alert.body).toEqual({
      environmentId: "environment",
      threadId: "thread",
      deepLink: "/threads/environment/thread",
    });

    const widget = compactWidgetUpdate({
      environmentId: EnvironmentId.make("environment"),
      attentionCount: 0,
      completedToday: 4,
      activity: aggregateActivity(
        Array.from({ length: 5 }, (_, index) => ({
          ...state,
          threadId: ThreadId.make(`t-${index}`),
          threadTitle: "大".repeat(60),
          projectTitle: "大".repeat(60),
          summary: "大".repeat(120),
          deepLink: `/threads/environment/t-${index}`,
        })),
        now,
      ),
    });
    const combined = compactAlertPayload(alert, widget);
    expect(Buffer.byteLength(JSON.stringify(combined))).toBeLessThanOrEqual(4096);
  });

  it("includes optional Live Activity theme tints and sheds them first when bounding payload size", () => {
    const summary = aggregateActivity([state], now);
    const theme = {
      mode: "dark" as const,
      light: {
        accent: "#003947",
        info: "#18344c",
        success: "#00503e",
        warning: "#6b3800",
        danger: "#81113d",
      },
      dark: {
        accent: "#29e3eb",
        info: "#a78bfa",
        success: "#36e3a8",
        warning: "#ffd166",
        danger: "#ff6b8b",
      },
    };
    const normal = liveActivityPayload(summary, 100, false, "DirectAgentActivity", "t3code", {
      mode: "running",
      theme,
    });
    expect(JSON.parse(normal.aps["content-state"].props).theme).toEqual(theme);

    const oversized = liveActivityPayload(
      {
        ...summary,
        activities: Array.from({ length: 3 }, () => ({
          ...summary.activities[0]!,
          threadTitle: "大".repeat(60),
          projectTitle: "大".repeat(60),
          modelTitle: "大".repeat(60),
          summary: "大".repeat(120),
          detail: "大".repeat(140),
        })),
      },
      100,
      false,
      "DirectAgentActivity",
      "t3code",
      { mode: "running", theme },
    );
    expect(Buffer.byteLength(JSON.stringify(oversized))).toBeLessThanOrEqual(4096);
  });
});
