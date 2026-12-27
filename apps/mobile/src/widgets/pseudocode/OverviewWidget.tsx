import { Divider, HStack, Image, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
  background,
  clipShape,
  containerBackground,
  contentShape,
  environment,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  monospacedDigit,
  padding,
  privacySensitive,
  resizable,
  shapes,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import type { ComponentProps } from "react";
import type { AgentWidgetSnapshot } from "../agentWidgetSnapshot";
import type { WorkThread } from "./workSnapshot";

type OverviewConfiguration = { readonly view?: "overview" | "active" | "recent" | "review" };
type OverviewRow = WorkThread & {
  readonly projectIcon?: string;
  readonly summary?: string;
  readonly detail?: string;
};
type OverviewEnvironment = WidgetEnvironment<OverviewConfiguration> & {
  readonly showsContainerBackground?: boolean;
};

export function OverviewWidget(
  props: Partial<AgentWidgetSnapshot> = {},
  widgetEnvironment: OverviewEnvironment,
) {
  "widget";

  const copy = {
    overview: "Overview",
    active: "Active now",
    recent: "Recent threads",
    review: "Ready to review",
    working: "Working",
    waiting: "Need you",
    approvals: "Approvals",
    questions: "Questions",
    projects: "Projects",
    starting: "Starting",
    approval: "Approval",
    input: "Input",
    finished: "Done",
    failed: "Failed",
    idle: "Idle",
    lastKnown: "Last known",
    noActive: "No active threads",
    noRecent: "No recent threads",
    noReview: "All caught up",
    sync: "Open PseudoCode to refresh",
    you: "You",
    agent: "Agent",
    today: "today",
    prs: "PRs",
    passing: "passing",
    failing: "failing",
    merged: "Merged",
    ...props.overviewText,
  };

  const family = widgetEnvironment.widgetFamily;
  const accessory = family === "accessoryRectangular";
  const small = family === "systemSmall";
  const wide = family === "systemExtraLarge";
  const large = wide || family === "systemLarge";
  const view = widgetEnvironment.configuration?.view ?? "overview";

  const tinted =
    widgetEnvironment.widgetRenderingMode === "accented" ||
    widgetEnvironment.widgetRenderingMode === "vibrant" ||
    widgetEnvironment.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : widgetEnvironment.colorScheme === "light"
        ? "light"
        : "dark";
  const dark = appearance === "dark";
  const palette =
    !accessory && !tinted && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  const surface = palette?.track ?? (dark ? "#22252C" : "#EEF1F6");

  const now = Math.max(widgetEnvironment.date?.getTime() ?? 0, Date.now());
  const delayed = props.overviewStaleAt !== undefined && now >= props.overviewStaleAt;
  const scheme = props.appScheme ?? "t3code";
  const url = (path?: string) =>
    path?.startsWith("/threads/") && !path.includes("?") && !path.includes("#")
      ? `${scheme}://${path.slice(1)}`
      : `${scheme}://`;

  const working = Math.max(0, (props.activeCount ?? 0) - (props.attentionCount ?? 0));
  const waiting = props.attentionCount ?? 0;
  const approvals = props.approvalCount;
  const questions = approvals === undefined ? undefined : Math.max(0, waiting - approvals);
  const completedToday = props.completedToday ?? props.work?.completedToday ?? 0;
  const openPrCount = props.openPrCount ?? props.work?.openPrCount ?? 0;
  const passingPrCount = props.passingPrCount ?? props.work?.passingPrCount ?? 0;
  const failingPrCount = props.failingPrCount ?? props.work?.failingPrCount ?? 0;
  const usage = props.usage ?? [];

  const inFlight = (phase: WorkThread["phase"]) =>
    phase === "starting" || phase === "running" || phase.startsWith("waiting");
  const stalePhase = (phase: WorkThread["phase"]): WorkThread["phase"] =>
    delayed && inFlight(phase) ? "stale" : phase;

  const active: OverviewRow[] = (props.activities ?? [])
    .filter((row) => inFlight(row.phase))
    .map((row) => {
      const meta = props.activityMeta?.[row.deepLink];
      return {
        ...row,
        ...(meta?.startedAt ? { startedAt: meta.startedAt } : {}),
        ...(meta?.pr ? { pr: meta.pr } : {}),
      };
    });
  const waitingRows = active.filter((row) => row.phase.startsWith("waiting"));
  const workingRows = active.filter((row) => !row.phase.startsWith("waiting"));

  const recent: OverviewRow[] = (props.work?.recent ?? []).map((row) => {
    const source =
      props.environments?.find((entry) => entry.environmentId === row.environmentId)?.snapshot ??
      props;
    const current = source.activities?.find(
      (activity) =>
        activity.environmentId === row.environmentId && activity.threadId === row.threadId,
    );
    const meta = props.activityMeta?.[row.deepLink];
    const base = {
      ...row,
      ...(current?.summary ? { summary: current.summary } : {}),
      ...(current?.detail ? { detail: current.detail } : {}),
      ...(current?.projectIcon ? { projectIcon: current.projectIcon } : {}),
      ...(meta?.startedAt && !row.startedAt ? { startedAt: meta.startedAt } : {}),
      ...(meta?.pr && !row.pr ? { pr: meta.pr } : {}),
    };
    if (current && current.updatedAt >= row.updatedAt) return { ...base, phase: current.phase };
    return !current && inFlight(row.phase) ? { ...base, phase: "stale" as const } : base;
  });

  const review: OverviewRow[] = (props.work?.review ?? []).map((row) => {
    const current = props.activities?.find(
      (activity) =>
        activity.environmentId === row.environmentId && activity.threadId === row.threadId,
    );
    const meta = props.activityMeta?.[row.deepLink];
    return {
      ...row,
      ...(current?.summary ? { summary: current.summary } : {}),
      ...(current?.detail ? { detail: current.detail } : {}),
      ...(current?.projectIcon ? { projectIcon: current.projectIcon } : {}),
      ...(meta?.pr && !row.pr ? { pr: meta.pr } : {}),
    };
  });

  const dedupeRows = (lists: readonly (readonly OverviewRow[])[]) => {
    const seen = new Set<string>();
    const combined: OverviewRow[] = [];
    for (const entries of lists) {
      for (const entry of entries) {
        if (seen.has(entry.deepLink)) continue;
        seen.add(entry.deepLink);
        combined.push(entry);
      }
    }
    return combined;
  };

  const recentActivities: OverviewRow[] = (props.activities ?? [])
    .filter((row) => !inFlight(row.phase))
    .map((row) => {
      const meta = props.activityMeta?.[row.deepLink];
      return {
        ...row,
        ...(meta?.startedAt ? { startedAt: meta.startedAt } : {}),
        ...(meta?.pr ? { pr: meta.pr } : {}),
      };
    });
  const overviewRows = dedupeRows([waitingRows, workingRows, review, recent, recentActivities]);

  const labels: Record<WorkThread["phase"], string> = {
    starting: copy.starting,
    running: copy.working,
    waiting_for_approval: copy.approval,
    waiting_for_input: copy.input,
    completed: copy.finished,
    failed: copy.failed,
    idle: copy.idle,
    stale: copy.lastKnown,
  };

  type SFName = NonNullable<ComponentProps<typeof Image>["systemName"]>;
  const phaseSymbol = (phase: WorkThread["phase"]): SFName => {
    if (phase === "waiting_for_approval") return "exclamationmark.circle.fill";
    if (phase === "waiting_for_input") return "questionmark.circle.fill";
    if (phase === "failed") return "xmark.octagon.fill";
    if (phase === "completed") return "checkmark.circle.fill";
    if (phase === "starting") return "circle.dotted";
    if (phase === "running") return "circle.dashed";
    if (phase === "stale") return "clock.arrow.circlepath";
    return "bubble.left.fill";
  };

  const color = (phase: WorkThread["phase"]) => {
    if (tinted || phase === "idle" || phase === "stale") return secondary;
    if (phase === "waiting_for_approval") return dark ? "#fbbf24" : "#b45309";
    if (phase === "waiting_for_input") return dark ? "#c4b5fd" : "#6d28d9";
    if (phase === "completed") return dark ? "#34d399" : "#047857";
    if (phase === "failed") return dark ? "#f87171" : "#dc2626";
    return dark ? "#60a5fa" : "#2563eb";
  };

  const prTint = (pr: NonNullable<OverviewRow["pr"]>) => {
    if (tinted) return secondary;
    if (pr.state === "merged") return dark ? "#c4b5fd" : "#6d28d9";
    if (pr.checks === "failing") return dark ? "#f87171" : "#dc2626";
    if (pr.checks === "passing") return dark ? "#34d399" : "#047857";
    return dark ? "#60a5fa" : "#2563eb";
  };

  const prLabel = (pr: NonNullable<OverviewRow["pr"]>, withDiff = false) => {
    const mark =
      pr.state === "merged"
        ? ` ${copy.merged}`
        : pr.checks === "failing"
          ? " ✗"
          : pr.checks === "passing"
            ? " ✓"
            : "";
    const diff =
      withDiff && pr.additions !== undefined && pr.deletions !== undefined
        ? ` +${pr.additions}/-${pr.deletions}`
        : "";
    return `#${pr.number}${mark}${diff}`;
  };

  const pill = (text: string, tint: string, fill = surface) => (
    <Text
      modifiers={[
        font({ size: 10, weight: "semibold" }),
        monospacedDigit(),
        foregroundStyle(tint),
        lineLimit(1),
        layoutPriority(1),
        padding({ horizontal: 6, vertical: 2 }),
        ...(tinted ? [] : [background(fill, shapes.capsule())]),
      ]}
    >
      {text}
    </Text>
  );

  const takeawayFor = (item: OverviewRow, phase: WorkThread["phase"]) => {
    if (phase === "failed" && item.detail) return item.detail;
    if (item.summary && phase !== "stale") return item.summary;
    const message = props.work?.messages?.[item.deepLink];
    if (message) {
      const author = message.role === "user" ? copy.you : copy.agent;
      return `${author} · ${message.text}`;
    }
    if (item.detail && phase !== "stale") return item.detail;
    if (item.pr && item.pr.additions !== undefined && item.pr.deletions !== undefined) {
      return `+${item.pr.additions}/-${item.pr.deletions}`;
    }
    return undefined;
  };

  const logo = (size: number) => (
    <HStack modifiers={[frame({ width: size, height: size })]}>
      <Image assetName="AppMark" modifiers={[resizable(), accessibilityLabel("PseudoCode")]} />
    </HStack>
  );

  const badgeIcon = (item: OverviewRow, phase: WorkThread["phase"]) => {
    const icon =
      item.projectIcon ?? props.projectIcons?.[`${item.environmentId}:${item.projectId}`];
    if (icon) {
      return (
        <Image
          uiImage={icon}
          modifiers={[
            resizable(),
            widgetAccentedRenderingMode("fullColor"),
            frame({ width: 22, height: 22 }),
            clipShape("roundedRectangle", 6),
            accessibilityHidden(),
          ]}
        />
      );
    }
    return (
      <HStack
        alignment="center"
        modifiers={[
          frame({ width: 22, height: 22 }),
          ...(tinted ? [] : [background(surface, shapes.roundedRectangle({ cornerRadius: 6 }))]),
          accessibilityHidden(),
        ]}
      >
        <Image
          systemName={phaseSymbol(phase)}
          modifiers={[font({ size: 12, weight: "semibold" }), foregroundStyle(color(phase))]}
        />
      </HStack>
    );
  };

  const headerTitle =
    view === "active"
      ? copy.active
      : view === "recent"
        ? copy.recent
        : view === "review"
          ? copy.review
          : "PseudoCode";

  const header = (
    <HStack spacing={6} alignment="center">
      {logo(15)}
      <Text
        modifiers={[font({ size: 12, weight: "semibold" }), foregroundStyle(primary), lineLimit(1)]}
      >
        {headerTitle}
      </Text>
      <Spacer minLength={4} />
      {waiting > 0
        ? pill(`${waiting} ${copy.waiting}`, color(stalePhase("waiting_for_approval")))
        : null}
      {working > 0 && (!small || waiting === 0)
        ? pill(`${working} ${copy.working}`, color(stalePhase("running")))
        : null}
      {waiting === 0 && working === 0 && completedToday > 0
        ? pill(`${completedToday} ${copy.today}`, color("completed"))
        : null}
      {delayed && waiting === 0 && working === 0 ? pill(copy.lastKnown, secondary) : null}
    </HStack>
  );

  const row = (item: OverviewRow, previewLines = 1, showRelativeTime = false) => {
    const phase = stalePhase(item.phase);
    const pr = item.pr ?? props.activityMeta?.[item.deepLink]?.pr;
    const takeaway = previewLines > 0 ? takeawayFor(item, phase) : undefined;
    const content = (
      <HStack
        alignment="top"
        spacing={8}
        modifiers={[
          frame({ maxWidth: Infinity, minHeight: 44, alignment: "leading" }),
          contentShape(shapes.rectangle()),
        ]}
      >
        {badgeIcon(item, phase)}
        <VStack
          alignment="leading"
          spacing={2}
          modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}
        >
          <HStack spacing={5} alignment="center">
            <Text
              modifiers={[
                font({ size: 13, weight: "semibold" }),
                foregroundStyle(primary),
                lineLimit(1),
                privacySensitive(),
              ]}
            >
              {item.threadTitle}
            </Text>
            <Spacer minLength={2} />
            {pr ? (
              <Text
                modifiers={[
                  font({ size: 10, weight: "semibold" }),
                  monospacedDigit(),
                  foregroundStyle(prTint(pr)),
                  lineLimit(1),
                  layoutPriority(1),
                ]}
              >
                {prLabel(pr)}
              </Text>
            ) : null}
          </HStack>
          <HStack spacing={4} alignment="center">
            <Text
              modifiers={[
                font({ size: 11, weight: "medium" }),
                foregroundStyle(color(phase)),
                lineLimit(1),
                layoutPriority(1),
              ]}
            >
              {labels[phase]}
            </Text>
            <Text modifiers={[font({ size: 11 }), foregroundStyle(secondary)]}>·</Text>
            <Text
              modifiers={[
                font({ size: 11 }),
                foregroundStyle(secondary),
                lineLimit(1),
                privacySensitive(),
              ]}
            >
              {item.projectTitle}
            </Text>
            {showRelativeTime ? (
              <>
                <Spacer minLength={2} />
                <Text
                  date={new Date(item.updatedAt)}
                  dateStyle="relative"
                  modifiers={[
                    font({ size: 10 }),
                    monospacedDigit(),
                    foregroundStyle(secondary),
                    lineLimit(1),
                    layoutPriority(1),
                  ]}
                />
              </>
            ) : null}
          </HStack>
          {takeaway ? (
            <Text
              modifiers={[
                font({ size: wide ? 12 : 11 }),
                foregroundStyle(secondary),
                lineLimit(previewLines),
                privacySensitive(),
              ]}
            >
              {takeaway}
            </Text>
          ) : null}
        </VStack>
        <Image
          systemName="chevron.right"
          modifiers={[
            font({ size: 9, weight: "semibold" }),
            foregroundStyle(secondary),
            padding({ top: 4 }),
            accessibilityHidden(),
          ]}
        />
      </HStack>
    );
    return (
      <Link key={`${item.environmentId}:${item.threadId}`} destination={url(item.deepLink)}>
        {content}
      </Link>
    );
  };

  const breakdown = [
    { count: approvals, label: copy.approvals },
    { count: questions, label: copy.questions },
    { count: props.activeProjectCount, label: copy.projects },
  ].filter(({ count }) => count !== undefined && (count > 0 || view === "active"));

  const pulseStrip = () => {
    const items: Array<{ readonly text: string; readonly tint: string }> = [];
    if (view === "active" || waiting > 0 || working > 0) {
      if (working > 0 || view === "active") {
        items.push({
          text: `${working} ${copy.working}`,
          tint: working > 0 ? color(stalePhase("running")) : secondary,
        });
      }
      if (waiting > 0 || view === "active") {
        items.push({
          text: `${waiting} ${copy.waiting}`,
          tint: waiting > 0 ? color(stalePhase("waiting_for_approval")) : secondary,
        });
      }
    }
    if (view === "review" && props.work) {
      items.push({ text: `${props.work.finished} ${copy.finished}`, tint: color("completed") });
      if (props.work.failed > 0) {
        items.push({ text: `${props.work.failed} ${copy.failed}`, tint: color("failed") });
      }
    } else if (completedToday > 0) {
      items.push({ text: `${completedToday} ${copy.today}`, tint: color("completed") });
    }
    if (openPrCount > 0) {
      const prText =
        failingPrCount > 0
          ? `${openPrCount} ${copy.prs} · ${failingPrCount} ${copy.failing}`
          : passingPrCount > 0
            ? `${openPrCount} ${copy.prs} · ${passingPrCount} ${copy.passing}`
            : `${openPrCount} ${copy.prs}`;
      items.push({
        text: prText,
        tint: tinted
          ? secondary
          : failingPrCount > 0
            ? dark
              ? "#f87171"
              : "#dc2626"
            : passingPrCount > 0
              ? dark
                ? "#34d399"
                : "#047857"
              : secondary,
      });
    }
    for (const quota of usage.slice(0, 2)) {
      items.push({
        text: `${quota.name} ${quota.remaining}%`,
        tint: tinted
          ? secondary
          : quota.remaining <= 10
            ? (palette?.danger ?? (dark ? "#f87171" : "#dc2626"))
            : secondary,
      });
    }
    if (items.length === 0 && breakdown.length === 0) return null;
    return (
      <VStack
        alignment="leading"
        spacing={3}
        modifiers={[
          frame({ maxWidth: Infinity, alignment: "leading" }),
          ...(tinted
            ? []
            : [
                padding({ horizontal: 9, vertical: 6 }),
                background(surface, shapes.roundedRectangle({ cornerRadius: 10 })),
              ]),
        ]}
      >
        {items.length > 0 ? (
          <HStack spacing={8} alignment="center">
            {items.slice(0, wide ? 4 : 3).map((entry) => (
              <Text
                key={entry.text}
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  monospacedDigit(),
                  foregroundStyle(entry.tint),
                  lineLimit(1),
                ]}
              >
                {entry.text}
              </Text>
            ))}
          </HStack>
        ) : null}
        {breakdown.length > 0 && view === "active" ? (
          <Text modifiers={[font({ size: 10 }), foregroundStyle(secondary), lineLimit(1)]}>
            {breakdown.map(({ count, label }) => `${label} ${count}`).join(" · ")}
          </Text>
        ) : null}
      </VStack>
    );
  };

  const viewRows =
    view === "active"
      ? active
      : view === "recent"
        ? recent
        : view === "review"
          ? review
          : overviewRows;
  const emptyText =
    props.activities === undefined && props.work === undefined
      ? copy.sync
      : view === "active"
        ? copy.noActive
        : view === "recent"
          ? props.work
            ? copy.noRecent
            : copy.sync
          : view === "review"
            ? props.work
              ? copy.noReview
              : copy.sync
            : copy.noRecent;

  const focusRow = viewRows[0];
  const rootModifiers = [
    frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }),
    widgetURL(url(focusRow?.deepLink)),
    ...(palette
      ? [containerBackground(palette.background, "widget"), environment("colorScheme", appearance)]
      : []),
  ];

  // Lock Screen rectangular widget
  if (accessory) {
    const heroPhase = focusRow ? stalePhase(focusRow.phase) : "idle";
    const heroPr = focusRow
      ? (focusRow.pr ?? props.activityMeta?.[focusRow.deepLink]?.pr)
      : undefined;
    const summaryLine = focusRow
      ? (takeawayFor(focusRow, heroPhase) ??
        (heroPr ? prLabel(heroPr, true) : focusRow.projectTitle))
      : openPrCount > 0
        ? `${openPrCount} ${copy.prs}${failingPrCount > 0 ? ` · ${failingPrCount} ${copy.failing}` : ""}`
        : emptyText;
    const topLabel =
      waiting > 0
        ? `${waiting} ${copy.waiting}`
        : working > 0
          ? `${working} ${copy.working}`
          : completedToday > 0
            ? `${completedToday} ${copy.today}`
            : "PseudoCode";
    return (
      <VStack alignment="leading" spacing={2} modifiers={rootModifiers}>
        <HStack spacing={4} alignment="center">
          <Image
            systemName={phaseSymbol(heroPhase)}
            modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(primary)]}
          />
          <Text
            modifiers={[font({ size: 12, weight: "bold" }), foregroundStyle(primary), lineLimit(1)]}
          >
            {topLabel}
          </Text>
          {heroPr ? (
            <>
              <Spacer minLength={2} />
              <Text
                modifiers={[
                  font({ size: 10, weight: "semibold" }),
                  monospacedDigit(),
                  foregroundStyle(secondary),
                  lineLimit(1),
                  layoutPriority(1),
                ]}
              >
                {prLabel(heroPr)}
              </Text>
            </>
          ) : null}
        </HStack>
        {focusRow ? (
          <Text
            modifiers={[
              font({ size: 12, weight: "semibold" }),
              foregroundStyle(primary),
              lineLimit(1),
              privacySensitive(),
            ]}
          >
            {focusRow.threadTitle}
          </Text>
        ) : null}
        <Text
          modifiers={[
            font({ size: 11 }),
            foregroundStyle(secondary),
            lineLimit(1),
            privacySensitive(),
          ]}
        >
          {summaryLine}
        </Text>
      </VStack>
    );
  }

  // Small Home Screen widget (2x2)
  if (small) {
    const heroPhase = focusRow ? stalePhase(focusRow.phase) : "idle";
    const heroPr = focusRow
      ? (focusRow.pr ?? props.activityMeta?.[focusRow.deepLink]?.pr)
      : undefined;
    const takeaway = focusRow ? takeawayFor(focusRow, heroPhase) : undefined;
    const tightQuota = usage[0];
    return (
      <VStack alignment="leading" spacing={6} modifiers={rootModifiers}>
        {header}
        {focusRow ? (
          <VStack
            alignment="leading"
            spacing={4}
            modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}
          >
            <HStack spacing={4} alignment="center">
              <Image
                systemName={phaseSymbol(heroPhase)}
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  foregroundStyle(color(heroPhase)),
                  accessibilityHidden(),
                ]}
              />
              <Text
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  foregroundStyle(color(heroPhase)),
                  lineLimit(1),
                ]}
              >
                {labels[heroPhase]}
              </Text>
              {heroPr ? (
                <>
                  <Spacer minLength={2} />
                  <Text
                    modifiers={[
                      font({ size: 10, weight: "semibold" }),
                      monospacedDigit(),
                      foregroundStyle(prTint(heroPr)),
                      lineLimit(1),
                      layoutPriority(1),
                    ]}
                  >
                    {prLabel(heroPr)}
                  </Text>
                </>
              ) : null}
            </HStack>
            <Text
              modifiers={[
                font({ size: 14, weight: "semibold" }),
                foregroundStyle(primary),
                lineLimit(takeaway ? 2 : 3),
                privacySensitive(),
              ]}
            >
              {focusRow.threadTitle}
            </Text>
            {takeaway ? (
              <Text
                modifiers={[
                  font({ size: 11 }),
                  foregroundStyle(secondary),
                  lineLimit(2),
                  privacySensitive(),
                ]}
              >
                {takeaway}
              </Text>
            ) : null}
          </VStack>
        ) : (
          <VStack alignment="leading" spacing={4}>
            <Text modifiers={[font({ size: 12 }), foregroundStyle(secondary), lineLimit(3)]}>
              {emptyText}
            </Text>
            {openPrCount > 0 ? (
              <Text
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  foregroundStyle(failingPrCount > 0 ? color("failed") : secondary),
                  lineLimit(1),
                ]}
              >
                {`${openPrCount} ${copy.prs}${failingPrCount > 0 ? ` · ${failingPrCount} ${copy.failing}` : ""}`}
              </Text>
            ) : null}
          </VStack>
        )}
        <Spacer minLength={0} />
        <HStack spacing={4} alignment="center">
          <Text
            modifiers={[
              font({ size: 10 }),
              foregroundStyle(secondary),
              lineLimit(1),
              privacySensitive(),
            ]}
          >
            {focusRow ? focusRow.projectTitle : delayed ? copy.lastKnown : ""}
          </Text>
          <Spacer minLength={2} />
          {tightQuota ? (
            <Text
              modifiers={[
                font({ size: 10, weight: "medium" }),
                monospacedDigit(),
                foregroundStyle(secondary),
                lineLimit(1),
                layoutPriority(1),
              ]}
            >
              {`${tightQuota.name} ${tightQuota.remaining}%`}
            </Text>
          ) : null}
        </HStack>
      </VStack>
    );
  }

  // ExtraLarge iPad dashboard (8x4)
  if (wide) {
    const hero = viewRows[0];
    const remaining = viewRows.slice(1, 5);
    const heroPhase = hero ? stalePhase(hero.phase) : "idle";
    const heroPr = hero ? (hero.pr ?? props.activityMeta?.[hero.deepLink]?.pr) : undefined;
    const heroTakeaway = hero ? takeawayFor(hero, heroPhase) : undefined;
    return (
      <HStack alignment="top" spacing={16} modifiers={rootModifiers}>
        <VStack
          alignment="leading"
          spacing={10}
          modifiers={[frame({ maxWidth: Infinity, alignment: "topLeading" })]}
        >
          {header}
          {pulseStrip()}
          {hero ? (
            <Link destination={url(hero.deepLink)}>
              <VStack
                alignment="leading"
                spacing={6}
                modifiers={[
                  frame({ maxWidth: Infinity, alignment: "leading" }),
                  contentShape(shapes.rectangle()),
                  ...(tinted
                    ? []
                    : [
                        padding({ all: 12 }),
                        background(surface, shapes.roundedRectangle({ cornerRadius: 12 })),
                      ]),
                ]}
              >
                <HStack spacing={6} alignment="center">
                  {badgeIcon(hero, heroPhase)}
                  <Text
                    modifiers={[
                      font({ size: 11, weight: "semibold" }),
                      foregroundStyle(color(heroPhase)),
                      lineLimit(1),
                    ]}
                  >
                    {labels[heroPhase]}
                  </Text>
                  <Text modifiers={[font({ size: 11 }), foregroundStyle(secondary)]}>·</Text>
                  <Text
                    modifiers={[
                      font({ size: 11 }),
                      foregroundStyle(secondary),
                      lineLimit(1),
                      privacySensitive(),
                    ]}
                  >
                    {hero.projectTitle}
                  </Text>
                  <Spacer minLength={4} />
                  {heroPr ? pill(prLabel(heroPr, true), prTint(heroPr)) : null}
                </HStack>
                <Text
                  modifiers={[
                    font({ size: 15, weight: "semibold" }),
                    foregroundStyle(primary),
                    lineLimit(2),
                    privacySensitive(),
                  ]}
                >
                  {hero.threadTitle}
                </Text>
                {heroTakeaway ? (
                  <Text
                    modifiers={[
                      font({ size: 12 }),
                      foregroundStyle(secondary),
                      lineLimit(4),
                      privacySensitive(),
                    ]}
                  >
                    {heroTakeaway}
                  </Text>
                ) : null}
              </VStack>
            </Link>
          ) : (
            <Text modifiers={[font({ size: 12 }), foregroundStyle(secondary)]}>{emptyText}</Text>
          )}
          <Spacer minLength={0} />
        </VStack>
        {remaining.length > 0 ? <Divider /> : null}
        {remaining.length > 0 ? (
          <VStack
            alignment="leading"
            spacing={6}
            modifiers={[frame({ maxWidth: Infinity, alignment: "topLeading" })]}
          >
            <Text
              modifiers={[
                font({ size: 12, weight: "semibold" }),
                foregroundStyle(secondary),
                lineLimit(1),
              ]}
            >
              {view === "active" ? copy.active : view === "review" ? copy.review : copy.recent}
            </Text>
            {remaining.map((item) => row(item, 1, view === "recent"))}
            <Spacer minLength={0} />
          </VStack>
        ) : null}
      </HStack>
    );
  }

  // Medium (4x2) & Large (4x4) Home Screen widgets
  const limit = large ? 4 : 2;
  const visible = viewRows.slice(0, limit);
  const showPulse = large || visible.length === 0;
  return (
    <VStack alignment="leading" spacing={large ? 8 : 6} modifiers={rootModifiers}>
      {header}
      {showPulse ? pulseStrip() : null}
      {visible.length > 0 ? (
        <VStack alignment="leading" spacing={large ? 6 : 4}>
          {visible.map((item, index) =>
            row(
              item,
              large ? (index === 0 && visible.length <= 3 ? 2 : 1) : visible.length === 1 ? 2 : 1,
              view === "recent",
            ),
          )}
        </VStack>
      ) : (
        <Text modifiers={[font({ size: 12 }), foregroundStyle(secondary), lineLimit(3)]}>
          {emptyText}
        </Text>
      )}
      <Spacer minLength={0} />
    </VStack>
  );
}

export default createWidget<AgentWidgetSnapshot, OverviewConfiguration>(
  "PseudoCodeOverview",
  OverviewWidget,
);
