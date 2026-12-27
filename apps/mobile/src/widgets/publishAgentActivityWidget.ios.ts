import { requireOptionalNativeModule } from "expo";
import { getMessages } from "gt-react-native";
import { Platform } from "react-native";
import type { MessageResolver } from "../i18n/messages";
import { normalizeMobileThemeMode, resolveMobileThemeIds } from "../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../lib/mobileThemeVariables";
import { loadPreferences } from "../persistence/imperative";
import {
  AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS,
  type AgentActivityWidgetSource,
} from "./agentActivityWidgetTimeline";
import type { AgentWidgetSnapshot } from "./agentWidgetSnapshot";
import { overviewCopy } from "./pseudocode/overviewCopy";
import { widgetAppScheme } from "./pseudocode/widgetAppScheme";
import { hasLocalAgentWidgetSnapshot } from "./widgetStorage";
import { createWidgetTheme } from "./widgetTheme";

let last: { readonly source: AgentActivityWidgetSource; readonly publishedAt: number } | null =
  null;

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve?: MessageResolver,
) {
  const publishedAt = Date.now();
  last = { source, publishedAt };
  await updateTimeline(source, publishedAt, resolve);
}

/** Re-renders the last published state for a UI language switch, keeping its stale deadline. */
export async function republishAgentActivityWidget(resolve: MessageResolver) {
  if (last !== null) await updateTimeline(last.source, last.publishedAt, resolve);
}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver | undefined,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  // Direct connections and Direct Push already own the unified AgentWidget snapshot; do not
  // overwrite it with Cloud Connect's signed-out/unavailable placeholder.
  const preferences = await loadPreferences().catch(() => null);
  if (preferences?.directPushEnabled === true || hasLocalAgentWidgetSnapshot()) return;

  const m = resolve ?? (await getMessages());
  const { default: widget } = await import("./AgentWidget");
  const baseCopy = overviewCopy(m);
  const appScheme = widgetAppScheme();
  const themeIds = resolveMobileThemeIds(preferences ?? {});
  const theme = createWidgetTheme(
    normalizeMobileThemeMode(preferences?.themeMode),
    {
      light: getMobileThemeRuntimeVariables(themeIds.light, "light", Platform.OS),
      dark: getMobileThemeRuntimeVariables(themeIds.dark, "dark", Platform.OS),
    },
    themeIds,
  );
  if (source.kind !== "snapshot" || !source.aggregate) {
    const empty: AgentWidgetSnapshot = {
      appScheme,
      theme,
      overviewText: baseCopy,
      activeCount: 0,
      attentionCount: 0,
      activities: [],
      updatedAt: new Date(publishedAt).toISOString(),
    };
    widget.updateTimeline([{ date: new Date(publishedAt), props: empty }]);
    return;
  }

  const { aggregate } = source;
  const activities = aggregate.activities.map(({ status, ...row }) => ({
    ...row,
    headline: status,
  }));
  const attentionCount = activities.filter((row) => row.phase.startsWith("waiting")).length;
  const props: AgentWidgetSnapshot = {
    appScheme,
    theme,
    overviewText: baseCopy,
    activeCount: aggregate.activeCount,
    attentionCount,
    activities,
    updatedAt: aggregate.updatedAt,
  };
  const hasInFlight = activities.some((row) => row.phase !== "completed" && row.phase !== "failed");
  if (!hasInFlight) {
    widget.updateTimeline([{ date: new Date(publishedAt), props }]);
    return;
  }
  const staleProps: AgentWidgetSnapshot = {
    ...props,
    activities: activities.map((row) =>
      row.phase === "completed" || row.phase === "failed"
        ? row
        : { ...row, phase: "stale" as const, headline: baseCopy.lastKnown },
    ),
  };
  widget.updateTimeline([
    { date: new Date(publishedAt), props },
    { date: new Date(publishedAt + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS), props: staleProps },
  ]);
}
