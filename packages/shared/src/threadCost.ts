import type { ThreadTokenUsageSnapshot } from "@t3tools/contracts/providerRuntime";

export const threadCostFields = [
  "pendingCostTokens",
  "costRevision",
  "costSessionId",
  "costUsd",
  "costSource",
  "sessionCostUsd",
  "sessionInputTokens",
  "sessionCachedInputTokens",
  "sessionCacheCreationTokens",
  "sessionOutputTokens",
] as const satisfies ReadonlyArray<keyof ThreadTokenUsageSnapshot>;

// Provider status snapshots can have been captured before the latest usage event.
// Keep the persisted accounting baseline so replay or a reconnect cannot bill twice.
export function preserveThreadCost(
  previous: ThreadTokenUsageSnapshot | null | undefined,
  next: ThreadTokenUsageSnapshot | null | undefined,
): ThreadTokenUsageSnapshot | null | undefined {
  if (
    previous === null ||
    previous === undefined ||
    (previous.costRevision === undefined && previous.costUsd === undefined) ||
    (next?.costRevision ?? -1) > (previous.costRevision ?? 0)
  )
    return next;
  return {
    ...(next ?? previous),
    ...Object.fromEntries(threadCostFields.map((field) => [field, previous[field]])),
  };
}
