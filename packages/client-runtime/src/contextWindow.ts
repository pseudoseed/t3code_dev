import type { ThreadStructure, ThreadStructureTurnItem } from "./state/shell.ts";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ProviderTurnTokenUsage,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import type {
  ThreadTokenUsageSnapshot,
  ThreadCostSource,
} from "@t3tools/contracts/providerRuntime";
import * as DateTime from "effect/DateTime";

function positiveCost(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

type DisplayUsage = Omit<
  ThreadTokenUsageSnapshot,
  "costRevision" | "costSessionId" | "pendingCostTokens"
>;
type NullableContextWindowUsage = {
  readonly [Key in keyof DisplayUsage]: undefined extends DisplayUsage[Key]
    ? Exclude<DisplayUsage[Key], undefined> | null
    : DisplayUsage[Key];
};

export type ContextWindowSnapshot = NullableContextWindowUsage & {
  readonly remainingTokens: number | null;
  readonly usedPercentage: number | null;
  readonly remainingPercentage: number | null;
  readonly updatedAt: string;
};

/** Newest usage report across a thread's provider turns. Snapshots order turns
    by provider thread, not time, so pick by timestamp. */
export function latestProviderTurnTokenUsage(
  turns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "tokenUsage">>,
  projection?: Pick<ThreadStructure, "thread" | "contextTransfers"> | null,
  providerThread?: Pick<OrchestrationV2ProviderThread, "contextUsage"> | null,
): OrchestrationV2ProviderTurnTokenUsage | null {
  let latest: OrchestrationV2ProviderTurnTokenUsage | null = null;
  for (const { tokenUsage } of turns) {
    if (tokenUsage === undefined) continue;
    // Ties go to the later entry, since live upserts append.
    if (latest === null || Date.parse(tokenUsage.updatedAt) >= Date.parse(latest.updatedAt)) {
      latest = tokenUsage;
    }
  }
  if (latest !== null || projection == null || providerThread?.contextUsage != null) return latest;
  const forkedFrom = projection.thread.forkedFrom;
  if (forkedFrom?.type !== "run") return null;
  return (
    projection.contextTransfers.find(
      (transfer) =>
        transfer.type === "fork" &&
        transfer.targetThreadId === projection.thread.id &&
        transfer.sourceThreadId === forkedFrom.threadId &&
        transfer.sourcePoint.runId === forkedFrom.runId &&
        transfer.sourceProviderInstanceId === projection.thread.modelSelection.instanceId &&
        (transfer.status === "pending" || transfer.resolution?.strategy === "native_fork"),
    )?.sourceTokenUsage ?? null
  );
}

export function deriveLatestContextWindowSnapshot(
  entries: ReadonlyArray<{
    readonly item: ThreadStructureTurnItem;
  }>,
  liveUsage?: OrchestrationV2ProviderTurnTokenUsage | null,
  providerThread?: Pick<OrchestrationV2ProviderThread, "contextUsage" | "updatedAt"> | null,
): ContextWindowSnapshot | null {
  if (liveUsage != null) {
    const usedTokens = Math.max(0, liveUsage.usedTokens);
    const maxTokens = liveUsage.maxTokens ?? null;
    const usedPercentage =
      maxTokens !== null && maxTokens > 0 ? Math.min(100, (usedTokens / maxTokens) * 100) : null;
    const remainingTokens =
      maxTokens !== null ? Math.max(0, Math.round(maxTokens - usedTokens)) : null;
    const remainingPercentage = usedPercentage !== null ? Math.max(0, 100 - usedPercentage) : null;
    return {
      sessionInputTokens: null,
      sessionCachedInputTokens: null,
      sessionCacheCreationTokens: null,
      sessionOutputTokens: null,
      sessionCostUsd: null,
      costUsd: positiveCost(providerThread?.contextUsage?.costUsd),
      costSource: providerThread?.contextUsage?.costSource ?? null,
      usedTokens,
      totalProcessedTokens: null,
      maxTokens,
      remainingTokens,
      usedPercentage,
      remainingPercentage,
      inputTokens: liveUsage.inputTokens ?? null,
      cachedInputTokens: liveUsage.cachedInputTokens ?? null,
      outputTokens: liveUsage.outputTokens ?? null,
      reasoningOutputTokens: liveUsage.reasoningOutputTokens ?? null,
      lastUsedTokens: null,
      lastInputTokens: null,
      lastCachedInputTokens: null,
      lastOutputTokens: null,
      lastReasoningOutputTokens: null,
      toolUses: null,
      durationMs: null,
      compactsAutomatically: true,
      autoCompactThreshold: liveUsage.autoCompactThreshold ?? null,
      cost: providerThread?.contextUsage?.cost ?? null,
      updatedAt: liveUsage.updatedAt,
    };
  }
  const providerUsage = providerThread?.contextUsage;
  const providerUsageUpdatedAt = providerThread?.updatedAt;
  if (
    providerUsage !== null &&
    providerUsage !== undefined &&
    providerUsageUpdatedAt !== undefined
  ) {
    const maxTokens = asFiniteNumber(providerUsage.maxTokens);
    const usedTokens = providerUsage.usedTokens;
    const usedPercentage =
      maxTokens !== null && maxTokens > 0 ? Math.min(100, (usedTokens / maxTokens) * 100) : null;
    return {
      sessionInputTokens: null,
      sessionCachedInputTokens: null,
      sessionCacheCreationTokens: null,
      sessionOutputTokens: null,
      sessionCostUsd: null,
      costUsd: positiveCost(providerThread?.contextUsage?.costUsd),
      costSource: providerThread?.contextUsage?.costSource ?? null,
      usedTokens,
      totalProcessedTokens: asFiniteNumber(providerUsage.totalProcessedTokens),
      maxTokens,
      remainingTokens: maxTokens === null ? null : Math.max(0, Math.round(maxTokens - usedTokens)),
      usedPercentage,
      remainingPercentage: usedPercentage === null ? null : Math.max(0, 100 - usedPercentage),
      inputTokens: asFiniteNumber(providerUsage.inputTokens),
      cachedInputTokens: asFiniteNumber(providerUsage.cachedInputTokens),
      outputTokens: asFiniteNumber(providerUsage.outputTokens),
      reasoningOutputTokens: asFiniteNumber(providerUsage.reasoningOutputTokens),
      lastUsedTokens: asFiniteNumber(providerUsage.lastUsedTokens),
      lastInputTokens: asFiniteNumber(providerUsage.lastInputTokens),
      lastCachedInputTokens: asFiniteNumber(providerUsage.lastCachedInputTokens),
      lastOutputTokens: asFiniteNumber(providerUsage.lastOutputTokens),
      lastReasoningOutputTokens: asFiniteNumber(providerUsage.lastReasoningOutputTokens),
      toolUses: asFiniteNumber(providerUsage.toolUses),
      durationMs: asFiniteNumber(providerUsage.durationMs),
      compactsAutomatically: providerUsage.compactsAutomatically ?? null,
      cost: providerUsage.cost ?? null,
      autoCompactThreshold: providerUsage.autoCompactThreshold ?? null,
      updatedAt: DateTime.formatIso(providerUsageUpdatedAt),
    };
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!entry || entry.item.type !== "compaction") {
      continue;
    }
    const payload = entry.item;
    const usedTokens = asFiniteNumber(payload.afterTokenCount);
    if (usedTokens === null || usedTokens < 0) {
      continue;
    }

    const maxTokens = null;
    const usedPercentage =
      maxTokens !== null && maxTokens > 0 ? Math.min(100, (usedTokens / maxTokens) * 100) : null;
    const remainingTokens =
      maxTokens !== null ? Math.max(0, Math.round(maxTokens - usedTokens)) : null;
    const remainingPercentage = usedPercentage !== null ? Math.max(0, 100 - usedPercentage) : null;

    return {
      sessionInputTokens: null,
      sessionCachedInputTokens: null,
      sessionCacheCreationTokens: null,
      sessionOutputTokens: null,
      sessionCostUsd: null,
      costUsd: positiveCost(providerThread?.contextUsage?.costUsd),
      costSource: providerThread?.contextUsage?.costSource ?? null,
      usedTokens,
      totalProcessedTokens: asFiniteNumber(payload.beforeTokenCount),
      maxTokens,
      remainingTokens,
      usedPercentage,
      remainingPercentage,
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      reasoningOutputTokens: null,
      lastUsedTokens: null,
      lastInputTokens: null,
      lastCachedInputTokens: null,
      lastOutputTokens: null,
      lastReasoningOutputTokens: null,
      toolUses: null,
      durationMs: null,
      compactsAutomatically: true,
      autoCompactThreshold: null,
      cost: providerThread?.contextUsage?.cost ?? null,
      updatedAt: DateTime.formatIso(payload.startedAt ?? payload.updatedAt),
    };
  }

  return null;
}

const numberFormats = new Map<string, Intl.NumberFormat>();

function formatNumber(value: number, locale: string | undefined): string {
  const key = locale ?? "";
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: false });
    numberFormats.set(key, format);
  }
  return format.format(value);
}

// Web callers pass `useFormattingLocale()` so the React Compiler re-formats on a language switch.
export function formatContextWindowTokens(value: number | null, locale?: string): string {
  if (value === null || !Number.isFinite(value)) {
    return formatNumber(0, locale);
  }
  if (value < 1_000) {
    return formatNumber(Math.round(value), locale);
  }
  if (value < 10_000) {
    return `${formatNumber(Math.round(value / 100) / 10, locale)}k`;
  }
  // Anything from 999,500 rounds to 1000k, so it belongs to the next unit.
  if (value < 999_500) {
    return `${formatNumber(Math.round(value / 1_000), locale)}k`;
  }
  return `${formatNumber(Math.round(value / 100_000) / 10, locale)}m`;
}

/**
 * Percentage of the window in use, as the composer prints it.
 *
 * Under 10% keeps one decimal so a long thread's early growth is visible;
 * above that a whole number is enough and stays a stable width.
 */
export function formatContextWindowPercentage(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  if (value < 10) {
    return `${value.toFixed(1).replace(/\.0$/, "")}%`;
  }
  return `${Math.round(value)}%`;
}

/**
 * Sub-cent totals print `<$0.01`, since `$0.00` reads as free. Four figures drop
 * the cents; `compact` shortens them to `$10.7K` for a phone-width row.
 */
export function formatThreadCostUsd(
  value: number | null,
  options?: { readonly compact?: boolean },
): string | null {
  if (value === null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  if (value < 0.01) {
    return "<$0.01";
  }
  if (value < 1000) {
    return `$${value.toFixed(2)}`;
  }
  if (options?.compact) {
    const [scaled, unit] = value >= 999_500 ? [value / 1_000_000, "M"] : [value / 1000, "K"];
    const digits =
      scaled < 100 ? scaled.toFixed(1).replace(/\.0$/, "") : String(Math.round(scaled));
    return `$${digits}${unit}`;
  }
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

/** A thread spans provider switches; each provider total excludes the imported V1 baseline. */
export function deriveThreadCostSnapshot(
  legacyUsage: ThreadTokenUsageSnapshot | null | undefined,
  providerThreads: ReadonlyArray<Pick<OrchestrationV2ProviderThread, "contextUsage">>,
): { readonly costUsd: number | null; readonly costSource: ThreadCostSource | null } {
  const costs = [legacyUsage, ...providerThreads.map((thread) => thread.contextUsage)].filter(
    (usage) => usage != null && positiveCost(usage.costUsd) !== null,
  );
  const total = costs.reduce((sum, usage) => sum + (usage?.costUsd ?? 0), 0);
  return {
    costUsd: total > 0 ? total : null,
    costSource:
      total <= 0
        ? null
        : costs.some((usage) => usage?.costSource === "modelPriced")
          ? "modelPriced"
          : "providerReported",
  };
}
