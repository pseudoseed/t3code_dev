import type { DirectWidgetPrSummary } from "@t3tools/contracts/directPush";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { AgentAwarenessState } from "@t3tools/shared/agentAwareness";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import * as DateTime from "effect/DateTime";

const DAY_MS = 24 * 60 * 60_000;
const SHELL_PREVIEW_LENGTH = 180;

export type WorkThread = Pick<
  AgentAwarenessState,
  | "environmentId"
  | "threadId"
  | "projectId"
  | "projectTitle"
  | "threadTitle"
  | "updatedAt"
  | "deepLink"
> & {
  readonly phase: AgentAwarenessState["phase"] | "idle";
  readonly startedAt?: string;
  readonly durationMs?: number;
  readonly pr?: DirectWidgetPrSummary;
};

export interface WorkSnapshot {
  readonly recent: readonly WorkThread[];
  readonly review: readonly WorkThread[];
  readonly finished: number;
  readonly failed: number;
  readonly completedToday?: number;
  readonly openPrCount?: number;
  readonly passingPrCount?: number;
  readonly failingPrCount?: number;
  readonly messages?: Readonly<Record<string, WorkMessagePreview | null>>;
}

export interface WorkMessagePreview {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
}

export function extractThreadPrSummary(
  thread: Pick<OrchestrationV2ThreadShell, "pullRequests">,
): DirectWidgetPrSummary | undefined {
  const prs = (thread.pullRequests ?? []).flatMap((link): DirectWidgetPrSummary[] => {
    if (link.source === "stack-dismissed" || !link.snapshot) return [];
    return [
      {
        number: link.number,
        state: link.snapshot.state,
        ...(link.snapshot.checksState ? { checks: link.snapshot.checksState } : {}),
        ...(link.snapshot.additions !== undefined ? { additions: link.snapshot.additions } : {}),
        ...(link.snapshot.deletions !== undefined ? { deletions: link.snapshot.deletions } : {}),
      },
    ];
  });
  return prs.find((entry) => entry.state === "open") ?? prs[0];
}

function shellMessagePreview(
  thread: Pick<OrchestrationV2ThreadShell, "latestVisibleMessage">,
): WorkMessagePreview | null {
  const latest = thread.latestVisibleMessage;
  if (!latest || (latest.role !== "assistant" && latest.role !== "user")) return null;
  const text = assistantCitationsToPlainText(latest.text).replace(/\s+/gu, " ").trim();
  if (!text) return null;
  const chars = [...text];
  return {
    id: latest.id,
    role: latest.role,
    text:
      chars.length > SHELL_PREVIEW_LENGTH
        ? `${chars
            .slice(0, SHELL_PREVIEW_LENGTH - 1)
            .join("")
            .trimEnd()}…`
        : text,
  };
}

export function createWorkSnapshotBuilder(now = Date.now()) {
  const recent: WorkThread[] = [];
  const review: WorkThread[] = [];
  const messages: Record<string, WorkMessagePreview> = {};
  const openPrs = new Map<string, DirectWidgetPrSummary>();
  let finished = 0;
  let failed = 0;
  let completedToday = 0;

  return {
    add(
      environmentId: WorkThread["environmentId"],
      project: { readonly id: string; readonly title: string },
      thread: OrchestrationV2ThreadShell,
      activity: AgentAwarenessState | null,
    ) {
      if (thread.deletedAt !== null || !isListedThreadLineage(thread.lineage)) return;
      const meaningfulAt = [
        thread.createdAt,
        thread.latestUserAuthoredMessageAt ?? thread.latestUserMessageAt,
        thread.latestRunRequestedAt,
        thread.latestRunStartedAt,
        thread.latestRunCompletedAt,
        thread.pendingRuntimeRequest?.createdAt,
      ].reduce(
        (latest, time) => Math.max(latest, time?.epochMilliseconds ?? latest),
        thread.createdAt.epochMilliseconds,
      );
      const started = thread.activityRunStartedAt ?? thread.latestRunStartedAt;
      const completedAt = thread.latestRunCompletedAt;
      const durationMs =
        thread.latestRunStartedAt && completedAt
          ? Math.max(0, completedAt.epochMilliseconds - thread.latestRunStartedAt.epochMilliseconds)
          : undefined;
      const pr = extractThreadPrSummary(thread);
      const deepLink =
        activity?.deepLink ??
        `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(thread.id)}`;
      const row: WorkThread = {
        environmentId,
        threadId: thread.id,
        projectId: project.id,
        projectTitle: project.title,
        threadTitle: thread.title,
        phase: activity?.phase ?? "idle",
        updatedAt: new Date(meaningfulAt).toISOString(),
        deepLink,
        ...(started ? { startedAt: DateTime.formatIso(started) } : {}),
        ...(durationMs !== undefined && durationMs >= 1_000 ? { durationMs } : {}),
        ...(pr ? { pr } : {}),
      };
      recent.push(row);

      const preview = shellMessagePreview(thread);
      if (preview) messages[deepLink] = preview;

      for (const link of thread.pullRequests ?? []) {
        if (link.source === "stack-dismissed" || !link.snapshot || link.snapshot.state !== "open") {
          continue;
        }
        openPrs.set(`${link.host}:${link.repository}#${link.number}`, {
          number: link.number,
          state: link.snapshot.state,
          ...(link.snapshot.checksState ? { checks: link.snapshot.checksState } : {}),
          ...(link.snapshot.additions !== undefined ? { additions: link.snapshot.additions } : {}),
          ...(link.snapshot.deletions !== undefined ? { deletions: link.snapshot.deletions } : {}),
        });
      }

      if (
        completedAt &&
        thread.latestRunStopRequested !== true &&
        thread.latestRunQuiet !== true &&
        now - completedAt.epochMilliseconds < DAY_MS &&
        now - completedAt.epochMilliseconds >= -60_000
      ) {
        completedToday += 1;
      }

      const visit = thread.lastVisitedAt;
      if (
        !completedAt ||
        visit === undefined ||
        (visit !== null && completedAt.epochMilliseconds <= visit.epochMilliseconds) ||
        (row.phase !== "completed" && row.phase !== "failed")
      ) {
        return;
      }
      if (row.phase === "completed") finished += 1;
      else failed += 1;
      review.push({ ...row, updatedAt: DateTime.formatIso(completedAt) });
    },
    snapshot(): WorkSnapshot {
      const newest = (left: WorkThread, right: WorkThread) =>
        right.updatedAt.localeCompare(left.updatedAt) ||
        left.environmentId.localeCompare(right.environmentId) ||
        left.threadId.localeCompare(right.threadId);
      const topRecent = recent.sort(newest).slice(0, 5);
      const topReview = review.sort(newest).slice(0, 5);
      const visibleLinks = new Set([
        ...topRecent.map((row) => row.deepLink),
        ...topReview.map((row) => row.deepLink),
      ]);
      const scopedMessages = Object.fromEntries(
        Object.entries(messages).filter(([link]) => visibleLinks.has(link)),
      );
      let passingPrCount = 0;
      let failingPrCount = 0;
      for (const pr of openPrs.values()) {
        if (pr.checks === "passing") passingPrCount += 1;
        else if (pr.checks === "failing") failingPrCount += 1;
      }
      return {
        recent: topRecent,
        review: topReview,
        finished,
        failed,
        completedToday,
        openPrCount: openPrs.size,
        passingPrCount,
        failingPrCount,
        ...(Object.keys(scopedMessages).length > 0 ? { messages: scopedMessages } : {}),
      };
    },
  };
}
