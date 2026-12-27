import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DirectHostCulprit, DirectHostVitals } from "@t3tools/contracts/directPush";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import {
  hostPressureRanking,
  hostPressureWarningKinds,
  type HostPressure,
  type HostPressureLevel,
  type HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import * as DateTime from "effect/DateTime";

import { formatBytes } from "./formatBytes.ts";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
  monitorHoldsWakeCompletion,
} from "./orchestrationV2PendingBackgroundWork.ts";

export type AgentAwarenessPhase =
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "failed"
  | "stale";

export interface SubagentRequestAwareness {
  /** Stable for one wait, so each wait alerts once. */
  readonly requestId: string;
  /** The child's own update time, which moves whenever its request changes. */
  readonly updatedAt: DateTime.Utc;
  /** A card only the user can answer, rather than an approval. */
  readonly waitsForInput?: boolean;
}

/**
 * Turn items that can start or end a subagent's user-only wait: its secret or link card,
 * or a user message that moves past a link card. Filters that drop subagent transcript
 * updates must keep these, or the parent's "Input needed" never appears or never clears.
 */
export const turnItemCanChangeUserWait = (item: { readonly type: string }) =>
  item.type === "secret_request" || item.type === "link_request" || item.type === "user_message";

/**
 * A link card still asks the user after the run that posted it ends. So does a background agent
 * that waits for an approval.
 */
export function requestOutlivesRun(
  thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest" | "runningSubagentCount">,
): boolean {
  const request = thread.pendingRuntimeRequest;
  if (request === null) return false;
  return (
    request.userOnly === true ||
    (request.kind !== "user_input" && (thread.runningSubagentCount ?? 0) > 0)
  );
}

/**
 * What a T3 subagent or side chat waits on the user for, keyed so each wait alerts once. The
 * coordinator answers child questions, but not user-only cards. A wait only the user can end
 * has no card and outlives the run, so it skips the live-run gate; it is all a side chat sends.
 */
export function subagentUserWait(
  thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "creationSource"
    | "lineage"
    | "pendingBackgroundTasks"
    | "pendingRuntimeRequest"
    | "runningSubagentCount"
  >,
): { readonly id: string; readonly waitsForInput: boolean } | null {
  const subagent =
    thread.lineage.relationshipToParent === "subagent" && !isProviderNativeSubagentThread(thread);
  if (!subagent && thread.lineage.sideChat !== true) return null;
  const request = thread.pendingRuntimeRequest;
  if (
    subagent &&
    request !== null &&
    request.kind !== "auth_refresh" &&
    (request.kind !== "user_input" || request.userOnly === true) &&
    // The activity run stays set when a follow-up is queued behind a blocked run.
    (thread.activityRunStatus != null || requestOutlivesRun(thread))
  ) {
    return { id: request.id, waitsForInput: request.kind === "user_input" };
  }
  // The newest mark wins, ties by task id, so roster order never changes the wait. The mark time
  // is in the id so a re-mark alerts again; undated marks keep their older id.
  let task: { readonly taskId: string; readonly at: string } | null = null;
  for (const candidate of thread.pendingBackgroundTasks ?? []) {
    if (candidate.needsUserAction !== true) continue;
    const at = candidate.needsUserActionAt ?? "";
    if (task === null || at > task.at || (at === task.at && candidate.taskId > task.taskId)) {
      task = { taskId: candidate.taskId, at };
    }
  }
  if (task === null) return null;
  return {
    id: task.at === "" ? `background:${task.taskId}` : `background:${task.taskId}@${task.at}`,
    waitsForInput: true,
  };
}

export interface AgentAwarenessState {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectTitle: string;
  readonly projectId?: string | undefined;
  readonly threadTitle: string;
  readonly phase: AgentAwarenessPhase;
  readonly headline: string;
  readonly detail?: string | undefined;
  readonly summary?: string | undefined;
  readonly turnId?: string | undefined;
  readonly projectIcon?: string;
  readonly modelTitle: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

/** Keep active work and recent outcomes on glanceable surfaces, never old failures forever. */
export function selectWidgetActivities(states: Iterable<AgentAwarenessState>, now: number) {
  const priority = (state: AgentAwarenessState) =>
    state.phase.startsWith("waiting")
      ? 0
      : state.phase === "running" || state.phase === "starting"
        ? 1
        : 2;
  return [...states]
    .filter((state) => priority(state) < 2 || now - Date.parse(state.updatedAt) < 60 * 60_000)
    .sort((a, b) => priority(a) - priority(b) || b.updatedAt.localeCompare(a.updatedAt))
    .map((state) => {
      const { detail, ...summary } = state;
      const reason =
        state.phase === "failed" ? detail?.trim().split(/\r?\n/)[0]?.slice(0, 140) : undefined;
      return { ...summary, ...(reason ? { detail: reason } : {}) };
    });
}

function buildAgentAwarenessDeepLink(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}): string {
  return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
}

export interface ProjectThreadAwarenessV2Input {
  readonly environmentId: EnvironmentId;
  readonly project: Pick<Project, "title"> & Partial<Pick<Project, "id">>;
  readonly thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "activeRunId"
    | "latestRunId"
    | "delegatedFrom"
    | "id"
    | "lineage"
    | "latestRunBackgroundWake"
    | "latestRunQuiet"
    | "latestRunStopRequested"
    | "modelSelection"
    | "pendingBackgroundTasks"
    | "pendingRuntimeRequest"
    | "settledOverride"
    | "status"
    | "title"
    | "updatedAt"
  >;
  /** What a live subagent below this thread is waiting on the user for. */
  readonly pendingSubagentRequest?: SubagentRequestAwareness | null;
}

export function projectThreadAwarenessV2(
  input: ProjectThreadAwarenessV2Input,
): AgentAwarenessState | null {
  const { environmentId, project, thread } = input;
  const sideChat = thread.lineage.sideChat === true;
  if (!sideChat && !isListedThreadLineage(thread.lineage)) return null;
  const subagentRequest = input.pendingSubagentRequest ?? null;
  const phase = resolveThreadAwarenessPhaseV2(thread, subagentRequest);
  if (phase === null) {
    return null;
  }
  // A side chat only announces its result; its waits reach the user through its parent.
  if (sideChat && phase !== "completed" && phase !== "failed") return null;
  // A stopped run, or a scheduled check that said nothing, has no result to announce.
  if (
    phase === "completed" &&
    (thread.latestRunStopRequested === true || thread.latestRunQuiet === true)
  ) {
    return null;
  }
  // Like a local subagent's, a linked environment's task outcome reaches the user through its parent.
  if (thread.delegatedFrom != null && (phase === "completed" || phase === "failed")) {
    return null;
  }
  // Resolve the phase first so live or waiting work stays visible after settlement.
  const runStatus = thread.activityRunStatus ?? thread.status;
  if (
    thread.settledOverride === "settled" &&
    (phase === "completed" ||
      phase === "failed" ||
      (phase === "running" && runStatus === "completed")) &&
    !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  ) {
    return null;
  }
  const detail =
    phase === "completed"
      ? "Review the completed task."
      : phase === "failed"
        ? "The agent run failed."
        : undefined;
  return {
    environmentId,
    threadId: thread.id,
    projectTitle: project.title,
    ...(project.id ? { projectId: project.id } : {}),
    threadTitle: thread.title,
    ...((thread.activeRunId ?? thread.latestRunId)
      ? { turnId: String(thread.activeRunId ?? thread.latestRunId) }
      : {}),
    phase,
    headline: headlineForPhase(phase),
    ...(detail === undefined ? {} : { detail }),
    modelTitle: thread.modelSelection.model,
    // A child's request leaves the parent's own timestamp alone. Alerts are
    // keyed by phase and time, so a second wait needs the child's time.
    updatedAt: DateTime.formatIso(
      subagentRequest === null
        ? thread.updatedAt
        : DateTime.max(thread.updatedAt, subagentRequest.updatedAt),
    ),
    deepLink: buildAgentAwarenessDeepLink({ environmentId, threadId: thread.id }),
  };
}

function resolveThreadAwarenessPhaseV2(
  thread: ProjectThreadAwarenessV2Input["thread"],
  subagentRequest: SubagentRequestAwareness | null,
): AgentAwarenessPhase | null {
  if (thread.pendingRuntimeRequest?.kind === "user_input") return "waiting_for_input";
  if (
    thread.pendingRuntimeRequest !== null &&
    thread.pendingRuntimeRequest.kind !== "auth_refresh"
  ) {
    return "waiting_for_approval";
  }
  if (backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? [])) {
    return "waiting_for_input";
  }
  // The parent can finish its own turn while a delegated child keeps working,
  // so a child's request outranks the parent's run status.
  if (subagentRequest !== null) {
    return subagentRequest.waitsForInput === true ? "waiting_for_input" : "waiting_for_approval";
  }
  switch (thread.activityRunStatus ?? thread.status) {
    case "preparing":
    case "starting":
      return "starting";
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) ||
        monitorHoldsWakeCompletion(thread)
        ? "running"
        : "completed";
    case "failed":
      return "failed";
    case "idle":
    case "queued":
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return null;
  }
}

export interface WorkingAgentSubagentCounts {
  readonly runningAgentCount: number;
  readonly runningSubagentCount: number;
}

export type WorkingCountThreadInput = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "status"
  | "activityRunStatus"
  | "lineage"
  | "delegatedFrom"
  | "runningSubagentCount"
  | "pendingBackgroundTasks"
  | "archivedAt"
  | "deletedAt"
> & {
  readonly environmentId?: EnvironmentId | undefined;
};

function isRunningOwnTurn(
  thread: Pick<OrchestrationV2ThreadShell, "status" | "activityRunStatus">,
): boolean {
  const active = thread.activityRunStatus;
  if (active !== undefined && active !== null) {
    return active === "preparing" || active === "starting" || active === "running";
  }
  return thread.status === "running";
}

function reportedSubagentCountOf(
  thread: Pick<OrchestrationV2ThreadShell, "runningSubagentCount" | "pendingBackgroundTasks">,
): number {
  if (thread.runningSubagentCount !== undefined) return thread.runningSubagentCount;
  return (thread.pendingBackgroundTasks ?? []).filter((task) => task.kind === "subagent").length;
}

/**
 * Counts currently running top-level agents and subagents across single-host or multi-host shells
 * without double-counting delegated children already reflected in their parent's count.
 */
export function countWorkingAgentsAndSubagents(
  threads: Iterable<WorkingCountThreadInput>,
): WorkingAgentSubagentCounts {
  const active: WorkingCountThreadInput[] = [];
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    active.push(thread);
  }
  const parentsReportingSubagents = new Set<string>();
  let runningAgentCount = 0;
  let runningSubagentCount = 0;

  for (const thread of active) {
    const reported = reportedSubagentCountOf(thread);
    if (reported > 0) {
      parentsReportingSubagents.add(`${thread.environmentId ?? ""}:${thread.id}`);
      runningSubagentCount += reported;
    }
  }

  for (const thread of active) {
    if (!isRunningOwnTurn(thread)) continue;
    if (thread.lineage.workflowStep === true) {
      runningSubagentCount += 1;
      continue;
    }
    if (thread.lineage.relationshipToParent === "subagent") {
      const parentKey = `${thread.environmentId ?? ""}:${thread.lineage.parentThreadId ?? ""}`;
      if (!parentsReportingSubagents.has(parentKey)) {
        runningSubagentCount += 1;
      }
      continue;
    }
    if (thread.delegatedFrom != null) {
      const remoteParentKey = `${thread.delegatedFrom.environmentId}:${thread.delegatedFrom.threadId}`;
      if (!parentsReportingSubagents.has(remoteParentKey)) {
        runningSubagentCount += 1;
      }
      continue;
    }
    if (isListedThreadLineage(thread.lineage)) {
      runningAgentCount += 1;
    }
  }

  return { runningAgentCount, runningSubagentCount };
}

const HOST_PRESSURE_LEVEL_RANK: Readonly<Record<HostPressureLevel, number>> = {
  none: 0,
  elevated: 1,
  severe: 2,
};

/** Effective display pressure honoring macOS alert suppression when T3's footprint is small. */
export function effectiveDirectHostPressure(pressure: HostPressure): HostPressureLevel {
  const memory: HostPressureLevel = pressure.macOSMemory === null ? "none" : pressure.memory;
  return [memory, pressure.cpu, pressure.io, pressure.disk].reduce((worst, level) =>
    HOST_PRESSURE_LEVEL_RANK[level] > HOST_PRESSURE_LEVEL_RANK[worst] ? level : worst,
  );
}

function diskUsageFromSnapshot(snapshot: HostResourcesSnapshot | null): {
  readonly usedPercent: number | null;
  readonly freeBytes: number | null;
} {
  if (!snapshot) return { usedPercent: null, freeBytes: null };
  const free = snapshot.diskFreeBytes ?? null;
  const total = snapshot.diskTotalBytes ?? null;
  if (free !== null && total !== null && total > 0) {
    const clampedFree = Math.min(total, Math.max(0, free));
    return {
      usedPercent: Math.round(((total - clampedFree) / total) * 100),
      freeBytes: clampedFree,
    };
  }
  const primaryDisk =
    snapshot.disks?.find((entry) => entry.isT3Storage && entry.totalBytes > 0) ??
    snapshot.disks?.find((entry) => entry.totalBytes > 0);
  if (primaryDisk) {
    const clampedFree = Math.min(primaryDisk.totalBytes, Math.max(0, primaryDisk.freeBytes));
    return {
      usedPercent: Math.round(
        ((primaryDisk.totalBytes - clampedFree) / primaryDisk.totalBytes) * 100,
      ),
      freeBytes: clampedFree,
    };
  }
  return { usedPercent: null, freeBytes: null };
}

export function buildDirectHostCulprit(input: {
  readonly environmentId: EnvironmentId;
  readonly pressure: HostPressure;
  readonly threadTitleFor: (threadId: ThreadId) => string | undefined;
}): DirectHostCulprit | undefined {
  if (hostPressureWarningKinds(input.pressure).length === 0) return undefined;
  const heaviest = input.pressure.heaviestAgents[0];
  if (!heaviest) return undefined;
  const rankedBy = hostPressureRanking(input.pressure);
  const usageLabel =
    rankedBy === "memory" || heaviest.cpuCores === null
      ? formatBytes(heaviest.memoryBytes)
      : `${heaviest.cpuCores} ${heaviest.cpuCores === 1 ? "core" : "cores"}`;
  const threadId = heaviest.threadId ?? undefined;
  const threadTitle = threadId ? input.threadTitleFor(threadId) : undefined;
  return {
    agent: heaviest.agent,
    ...(threadId
      ? {
          threadId,
          deepLink: `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(threadId)}`,
        }
      : {}),
    ...(threadTitle ? { threadTitle } : {}),
    usageLabel,
  };
}

export function buildDirectHostVitals(input: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly snapshot: HostResourcesSnapshot | null;
  readonly pressure: HostPressure;
  readonly nowMs: number;
  readonly threadTitleFor: (threadId: ThreadId) => string | undefined;
}): DirectHostVitals | undefined {
  const displayPressure = effectiveDirectHostPressure(input.pressure);
  if (input.snapshot === null && displayPressure === "none") return undefined;
  const totalMemory = input.snapshot?.totalMemoryBytes ?? 0;
  const availableMemory = input.snapshot?.availableMemoryBytes ?? 0;
  const usedMemory = Math.max(0, totalMemory - availableMemory);
  const memoryUsedPercent = totalMemory > 0 ? Math.round((usedMemory / totalMemory) * 100) : 0;
  const cpuPercent =
    input.snapshot?.cpuUtilization != null
      ? Math.round(Math.max(0, Math.min(1, input.snapshot.cpuUtilization)) * 100)
      : null;
  const disk = diskUsageFromSnapshot(input.snapshot);
  const diskFreeBytes = input.pressure.diskFreeBytes ?? disk.freeBytes;
  const culprit = buildDirectHostCulprit({
    environmentId: input.environmentId,
    pressure: input.pressure,
    threadTitleFor: input.threadTitleFor,
  });
  const memoryPressure: HostPressureLevel =
    input.pressure.macOSMemory === null ? "none" : input.pressure.memory;
  return {
    environmentId: input.environmentId,
    label: input.label,
    sampledAt: input.snapshot?.sampledAt ?? input.nowMs,
    cpuPercent,
    ...(input.snapshot ? { cpuCount: input.snapshot.cpuCount } : {}),
    memoryUsedPercent,
    ...(totalMemory > 0 ? { memoryUsedBytes: usedMemory, memoryTotalBytes: totalMemory } : {}),
    diskUsedPercent: disk.usedPercent,
    ...(diskFreeBytes !== null ? { diskFreeBytes } : {}),
    pressure: displayPressure,
    memoryPressure,
    cpuPressure: input.pressure.cpu,
    diskPressure: input.pressure.disk,
    ioPressure: input.pressure.io,
    ...(culprit ? { culprit } : {}),
  };
}

export function sortDirectHostVitals(hosts: ReadonlyArray<DirectHostVitals>): DirectHostVitals[] {
  const peakLoad = (host: DirectHostVitals) =>
    Math.max(host.memoryUsedPercent, host.cpuPercent ?? 0, host.diskUsedPercent ?? 0);
  return [...hosts].sort(
    (left, right) =>
      HOST_PRESSURE_LEVEL_RANK[right.pressure] - HOST_PRESSURE_LEVEL_RANK[left.pressure] ||
      peakLoad(right) - peakLoad(left) ||
      left.label.localeCompare(right.label),
  );
}

function headlineForPhase(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "starting":
      return "Starting agent";
    case "running":
      return "Agent is working";
    case "waiting_for_approval":
      return "Approval needed";
    case "waiting_for_input":
      return "Waiting for input";
    case "completed":
      return "Agent finished";
    case "failed":
      return "Agent failed";
    case "stale":
      return "Update delayed";
  }
}
