import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { DirectWidgetActivityMeta, DirectWidgetUpdate } from "@t3tools/contracts/directPush";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  projectThreadAwarenessV2,
  selectWidgetActivities,
  type AgentAwarenessState,
} from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import type { OverviewCopy } from "./pseudocode/overviewCopy";
import {
  createWorkSnapshotBuilder,
  extractThreadPrSummary,
  type WorkSnapshot,
} from "./pseudocode/workSnapshot";
import type { WidgetTheme } from "./widgetTheme";

export interface AgentWidgetCopy {
  readonly caughtUp: string;
  readonly recent: string;
  readonly reviewError: string;
  readonly respond: string;
  readonly connectAgent: string;
  readonly moreActive: string;
  readonly tapReview: string;
  readonly tapOpen: string;
  readonly needsAttention: string;
  readonly connectOverview: string;
  readonly delayed: string;
  readonly moreThreads: string;
  readonly workOverview: string;
}

export interface AgentWidgetUsageItem {
  readonly name: string;
  readonly label: string;
  readonly remaining: number;
  readonly color?: string;
}

export interface AgentWidgetSnapshot {
  readonly copy?: AgentWidgetCopy;
  readonly theme?: WidgetTheme;
  readonly appScheme?: string;
  readonly activeCount: number;
  readonly attentionCount: number;
  readonly activities: readonly AgentAwarenessState[];
  readonly updatedAt?: string | null;
  readonly checkedAt?: string;
  readonly overviewStaleAt?: number;
  readonly approvalCount?: number;
  readonly activeProjectCount?: number;
  readonly completedToday?: number;
  readonly readyToReviewCount?: number;
  readonly openPrCount?: number;
  readonly passingPrCount?: number;
  readonly failingPrCount?: number;
  readonly activityMeta?: Readonly<Record<string, DirectWidgetActivityMeta>>;
  readonly usage?: readonly AgentWidgetUsageItem[];
  readonly work?: WorkSnapshot;
  readonly overviewText?: OverviewCopy;
  /** Last resolved bitmap per `environmentId:projectId`; see `carryProjectIcons`. */
  readonly projectIcons?: Readonly<Record<string, string>>;
  readonly environments?: readonly {
    readonly environmentId: string;
    readonly snapshot: AgentWidgetSnapshot;
  }[];
}

function priority(phase: AgentAwarenessState["phase"]): number {
  switch (phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return 0;
    case "running":
    case "starting":
      return 1;
    case "failed":
      return 2;
    default:
      return 3;
  }
}

/** Uses the same phase projection as server-side activity publishing. */
export function buildAgentWidgetSnapshot(input: {
  readonly projects: readonly Pick<EnvironmentProject, "id" | "environmentId" | "title">[];
  readonly threads: readonly Pick<
    EnvironmentThreadShell,
    "projectId" | "environmentId" | "archivedAt" | "source" | "runtime"
  >[];
  readonly now?: number;
  readonly captureWork?: boolean;
}): AgentWidgetSnapshot {
  const now = input.now ?? Date.now();
  const projects = new Map(
    input.projects.map((project) => [
      scopedProjectKey({ environmentId: project.environmentId, projectId: project.id }),
      project,
    ]),
  );
  const activities: AgentAwarenessState[] = [];
  const activityMeta: Record<string, DirectWidgetActivityMeta> = {};
  const work = input.captureWork ? createWorkSnapshotBuilder(now) : null;
  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    const project = projects.get(
      scopedProjectKey({ environmentId: thread.environmentId, projectId: thread.projectId }),
    );
    if (!project) continue;
    const activity = projectThreadAwarenessV2({
      environmentId: thread.environmentId,
      project,
      thread: thread.source,
    });
    work?.add(thread.environmentId, project, thread.source, activity);
    if (activity) {
      const started = thread.source.activityRunStartedAt ?? thread.source.latestRunStartedAt;
      const pr = extractThreadPrSummary(thread.source);
      if (started || pr) {
        activityMeta[activity.deepLink] = {
          ...(started ? { startedAt: DateTime.formatIso(started) } : {}),
          ...(pr ? { pr } : {}),
        };
      }
      activities.push(
        activity.phase === "failed" && thread.runtime?.lastError
          ? { ...activity, detail: thread.runtime.lastError }
          : activity,
      );
    }
  }
  const selected = selectWidgetActivities(activities, now);
  const visible = selected.slice(0, 5);
  const visibleLinks = new Set(visible.map((row) => row.deepLink));
  const visibleMeta = Object.fromEntries(
    Object.entries(activityMeta).filter(([link]) => visibleLinks.has(link)),
  );
  const workSnapshot = work?.snapshot();
  const environmentIds = [...new Set(input.projects.map((project) => project.environmentId))];
  return {
    activeCount: activities.filter((activity) => priority(activity.phase) < 2).length,
    attentionCount: activities.filter((activity) => priority(activity.phase) === 0).length,
    activities: visible,
    ...(Object.keys(visibleMeta).length > 0 ? { activityMeta: visibleMeta } : {}),
    ...(workSnapshot
      ? {
          work: workSnapshot,
          completedToday: workSnapshot.completedToday,
          readyToReviewCount: workSnapshot.finished + workSnapshot.failed,
          openPrCount: workSnapshot.openPrCount,
          passingPrCount: workSnapshot.passingPrCount,
          failingPrCount: workSnapshot.failingPrCount,
        }
      : {}),
    updatedAt: visible.reduce<string | null>(
      (latest, activity) =>
        latest === null || activity.updatedAt > latest ? activity.updatedAt : latest,
      null,
    ),
    ...(environmentIds.length
      ? {
          environments: environmentIds.map((environmentId) => {
            const rows = selected.filter((activity) => activity.environmentId === environmentId);
            const active = rows.filter((activity) => priority(activity.phase) < 2);
            return {
              environmentId,
              snapshot: {
                activeCount: active.length,
                attentionCount: rows.filter((activity) => priority(activity.phase) === 0).length,
                ...(work
                  ? {
                      approvalCount: active.filter((row) => row.phase === "waiting_for_approval")
                        .length,
                      activeProjectCount: new Set(active.map((row) => row.projectId)).size,
                    }
                  : {}),
                activities: rows.slice(0, 5),
                updatedAt: rows.reduce<string | null>(
                  (latest, row) =>
                    latest === null || row.updatedAt > latest ? row.updatedAt : latest,
                  null,
                ),
              },
            };
          }),
        }
      : {}),
  };
}

/** Transcript timestamps alone must not spend the widget's reload budget. */
export function agentWidgetContentKey(snapshot: AgentWidgetSnapshot): string {
  return JSON.stringify({
    theme: snapshot.theme,
    usage: snapshot.usage,
    activeCount: snapshot.activeCount,
    attentionCount: snapshot.attentionCount,
    approvalCount: snapshot.approvalCount,
    activeProjectCount: snapshot.activeProjectCount,
    completedToday: snapshot.completedToday,
    readyToReviewCount: snapshot.readyToReviewCount,
    openPrCount: snapshot.openPrCount,
    passingPrCount: snapshot.passingPrCount,
    failingPrCount: snapshot.failingPrCount,
    activityMeta: snapshot.activityMeta,
    projectIcons: snapshot.projectIcons,
    work: snapshot.work && {
      ...snapshot.work,
      recent: snapshot.work.recent.map(({ updatedAt: _updatedAt, ...row }) => row),
      messages:
        snapshot.work.messages &&
        Object.entries(snapshot.work.messages).map(([path, message]) => [path, message?.id]),
    },
    activities: snapshot.activities.map(({ updatedAt: _updatedAt, ...activity }) => activity),
    environments: snapshot.environments?.map(({ environmentId, snapshot }) => ({
      environmentId,
      key: agentWidgetContentKey(snapshot),
    })),
  });
}

/** Replaces one server's snapshot and preserves other paired environments. */
export const EMPTY_AGENT_WIDGET_SNAPSHOT: AgentWidgetSnapshot = {
  activeCount: 0,
  attentionCount: 0,
  activities: [],
  updatedAt: null,
};

export function mergeWidgetUpdate(
  snapshot: AgentWidgetSnapshot,
  update: DirectWidgetUpdate,
): AgentWidgetSnapshot {
  const environments = snapshot.environments ?? [];
  const previous = environments.find((entry) => entry.environmentId === update.environmentId);
  if (previous?.snapshot.updatedAt && previous.snapshot.updatedAt >= update.activity.updatedAt)
    return snapshot;
  const replacement = {
    environmentId: update.environmentId,
    snapshot: {
      activeCount: update.activity.activeCount,
      attentionCount: update.attentionCount,
      updatedAt: update.activity.updatedAt,
      ...(update.approvalCount !== undefined ? { approvalCount: update.approvalCount } : {}),
      ...(update.activeProjectCount !== undefined
        ? { activeProjectCount: update.activeProjectCount }
        : {}),
      ...(update.completedToday !== undefined ? { completedToday: update.completedToday } : {}),
      ...(update.readyToReviewCount !== undefined
        ? { readyToReviewCount: update.readyToReviewCount }
        : {}),
      ...(update.openPrCount !== undefined ? { openPrCount: update.openPrCount } : {}),
      ...(update.passingPrCount !== undefined ? { passingPrCount: update.passingPrCount } : {}),
      ...(update.failingPrCount !== undefined ? { failingPrCount: update.failingPrCount } : {}),
      ...(update.activityMeta ? { activityMeta: update.activityMeta } : {}),
      activities: update.activity.activities.map(({ status, ...row }) => ({
        ...row,
        headline: status,
      })),
    },
  };
  const next =
    previous === undefined
      ? [...environments, replacement]
      : environments.map((entry) =>
          entry.environmentId !== update.environmentId ? entry : replacement,
        );

  const activities = next
    .flatMap((entry) => entry.snapshot.activities)
    .sort((a, b) => priority(a.phase) - priority(b.phase) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5);
  const visibleLinks = new Set([
    ...activities.map((row) => row.deepLink),
    ...(snapshot.work?.recent.map((row) => row.deepLink) ?? []),
    ...(snapshot.work?.review.map((row) => row.deepLink) ?? []),
  ]);
  const mergedMeta = Object.fromEntries(
    Object.entries({
      ...snapshot.activityMeta,
      ...update.activityMeta,
    }).filter(([link]) => visibleLinks.has(link)),
  );
  const work = snapshot.work;
  const messages = work?.messages;
  const changed = new Set(
    replacement.snapshot.activities.flatMap((row) => {
      const prior = previous?.snapshot.activities.find((entry) => entry.deepLink === row.deepLink);
      return prior && (prior.phase !== row.phase || prior.turnId !== row.turnId)
        ? [row.deepLink]
        : [];
    }),
  );
  const sumOptional = (
    pick: (entry: AgentWidgetSnapshot) => number | undefined,
    fallback: number | undefined,
  ) => {
    const values = next.map((entry) => pick(entry.snapshot));
    return values.some((value) => value !== undefined)
      ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
      : fallback;
  };
  const { activityMeta: _priorMeta, ...snapshotBase } = snapshot;
  return {
    ...snapshotBase,
    ...(work && messages && changed.size > 0
      ? {
          work: {
            ...work,
            messages: Object.fromEntries(
              Object.entries(messages).filter(([path]) => !changed.has(path)),
            ),
          },
        }
      : {}),
    activeCount: next.reduce((sum, entry) => sum + entry.snapshot.activeCount, 0),
    attentionCount: next.reduce((sum, entry) => sum + entry.snapshot.attentionCount, 0),
    ...(Object.keys(mergedMeta).length > 0 ? { activityMeta: mergedMeta } : {}),
    completedToday: sumOptional((s) => s.completedToday, snapshot.completedToday),
    readyToReviewCount: sumOptional((s) => s.readyToReviewCount, snapshot.readyToReviewCount),
    openPrCount: sumOptional((s) => s.openPrCount, snapshot.openPrCount),
    passingPrCount: sumOptional((s) => s.passingPrCount, snapshot.passingPrCount),
    failingPrCount: sumOptional((s) => s.failingPrCount, snapshot.failingPrCount),
    activities,
    updatedAt: update.activity.updatedAt,
    environments: next,
  };
}
