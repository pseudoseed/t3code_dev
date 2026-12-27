import { Divider, HStack, Image, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
  activityBackgroundTint,
  contentShape,
  fixedSize,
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
} from "@expo/ui/swift-ui/modifiers";
import type { DirectLiveActivityTheme } from "@t3tools/contracts/directPush";
import { createLiveActivity, type LiveActivityComponent } from "expo-widgets";
import type { ReactElement } from "react";
import type { AgentActivityProps } from "../AgentActivity";

export type WorkLiveActivityProps = AgentActivityProps & {
  readonly appScheme?: string;
  readonly theme?: DirectLiveActivityTheme;
};

export const WorkLiveActivity: LiveActivityComponent<WorkLiveActivityProps> = (
  props,
  environment,
) => {
  "widget";

  const { text, activities, activeCount } = props;
  const runningSubagents = props.runningSubagentCount ?? 0;
  const runningAgents =
    props.runningAgentCount ??
    Math.max(
      0,
      activities.filter((row) => row.phase === "running" || row.phase === "starting").length ||
        activeCount,
    );
  const totalWorking = runningAgents + runningSubagents;
  const stale = environment.isStale && (activeCount > 0 || runningSubagents > 0);
  const waiting = stale ? [] : activities.filter((row) => row.phase.startsWith("waiting"));
  const request = waiting[0];
  const running = activities.find((row) => row.phase === "running" || row.phase === "starting");
  const failed = activities.find((row) => row.phase === "failed");
  const finished = activities.find((row) => row.phase === "completed");
  const outcome = failed ?? finished;
  const hero = request ?? (activeCount > 0 ? running : outcome) ?? activities[0];
  const capped = waiting.length > 0 && !running && activeCount > waiting.length;
  const needCount = `${waiting.length}${capped ? "+" : ""}`;
  const done = activeCount === 0 && runningSubagents === 0;
  const fleetLabel =
    runningSubagents > 0
      ? runningAgents > 0
        ? `${runningAgents} ${runningAgents === 1 ? "agent" : "agents"} · ${runningSubagents} ${runningSubagents === 1 ? "subagent" : "subagents"}`
        : `${runningSubagents} ${runningSubagents === 1 ? "subagent" : "subagents"}`
      : undefined;
  const activeLabel = fleetLabel ?? text?.active[String(activeCount)] ?? `${activeCount} active`;
  const needsLabel = capped
    ? `${needCount} need attention`
    : (text?.needAttention[String(waiting.length)] ??
      `${needCount} ${waiting.length === 1 ? "needs" : "need"} attention`);
  const headline = stale
    ? (text?.statusOutOfDate ?? "Agent status out of date")
    : request
      ? request.phase === "waiting_for_approval"
        ? (text?.approval ?? "Approval needed")
        : (text?.input ?? "Input needed")
      : done
        ? failed
          ? (text?.workFailed ?? "Agent work failed")
          : (text?.workCompleted ?? "Agent work completed")
        : activeLabel;

  const startedAtMs = hero?.startedAt ? Date.parse(hero.startedAt) : Number.NaN;
  const showTimer =
    !done &&
    !stale &&
    (hero?.phase === "running" || hero?.phase === "starting") &&
    Number.isFinite(startedAtMs) &&
    startedAtMs <= Date.now();

  const heroPr = !stale ? hero?.pr : undefined;
  const prBadge = heroPr
    ? `#${heroPr.number}${heroPr.state === "merged" ? " merged" : heroPr.checks === "failing" ? " ✗" : heroPr.checks === "passing" ? " ✓" : ""}`
    : undefined;

  const takeaway = stale
    ? undefined
    : hero?.phase === "failed" && hero.detail
      ? hero.detail
      : hero?.summary
        ? hero.summary
        : hero?.detail
          ? hero.detail
          : request
            ? [needsLabel, activeLabel].join(" · ")
            : !done && outcome
              ? `${failed ? (text?.failed ?? "Failed") : (text?.done ?? "Done")} · ${outcome.threadTitle}`
              : hero?.projectTitle;

  const compactDescription = request ? needsLabel : headline;
  const workingBadgeCount = Math.max(activeCount, totalWorking);
  const showCompactCount = !done && !stale && (Boolean(request) || workingBadgeCount > 1);
  const compactCount = request ? needCount : String(workingBadgeCount);
  const phase = stale
    ? "stale"
    : (request?.phase ?? (done ? (failed?.phase ?? "completed") : "running"));
  const symbol =
    phase === "waiting_for_input"
      ? "questionmark.circle.fill"
      : phase === "waiting_for_approval"
        ? "exclamationmark.circle.fill"
        : phase === "failed"
          ? "xmark.octagon.fill"
          : phase === "completed"
            ? "checkmark.circle.fill"
            : phase === "stale"
              ? "clock.arrow.circlepath"
              : "circle.dashed";
  const appearance = environment.colorScheme === "light" ? "light" : "dark";
  const dark = appearance === "dark";
  const muted =
    environment.isLuminanceReduced ||
    environment.widgetRenderingMode === "accented" ||
    environment.widgetRenderingMode === "vibrant";
  const themePalette = !muted ? props.theme?.[appearance] : undefined;
  const tint =
    muted || phase === "stale"
      ? "secondary"
      : phase === "waiting_for_approval"
        ? (themePalette?.warning ?? (dark ? "#fbbf24" : "#b45309"))
        : phase === "waiting_for_input"
          ? (themePalette?.info ?? (dark ? "#c4b5fd" : "#6d28d9"))
          : phase === "failed"
            ? (themePalette?.danger ?? (dark ? "#f87171" : "#dc2626"))
            : phase === "completed"
              ? (themePalette?.success ?? (dark ? "#34d399" : "#047857"))
              : (themePalette?.accent ?? (dark ? "#60a5fa" : "#2563eb"));
  const prTint =
    !heroPr || muted
      ? "secondary"
      : heroPr.state === "merged"
        ? (themePalette?.info ?? (dark ? "#c4b5fd" : "#6d28d9"))
        : heroPr.checks === "failing"
          ? (themePalette?.danger ?? (dark ? "#f87171" : "#dc2626"))
          : heroPr.checks === "passing"
            ? (themePalette?.success ?? (dark ? "#34d399" : "#047857"))
            : (themePalette?.accent ?? (dark ? "#60a5fa" : "#2563eb"));

  const destinationFor = (path: string | undefined) =>
    !stale && path?.startsWith("/threads/") && !path.includes("?") && !path.includes("#")
      ? `${props.appScheme ?? "t3code"}://${path.slice(1)}`
      : undefined;
  const destination = destinationFor(hero?.deepLink);
  const link = (content: ReactElement) =>
    destination ? <Link destination={destination}>{content}</Link> : content;
  const next =
    stale || done
      ? undefined
      : activities.find(
          (row) =>
            row.deepLink !== hero?.deepLink &&
            (row.phase.startsWith("waiting") ||
              row.phase === "running" ||
              row.phase === "starting"),
        );
  const nextDestination = destinationFor(next?.deepLink);
  const nextStatus =
    next?.phase === "waiting_for_approval"
      ? (text?.approval ?? "Approval needed")
      : next?.phase === "waiting_for_input"
        ? (text?.input ?? "Input needed")
        : (next?.summary ?? next?.status);

  const logo = (size: number) => (
    <HStack modifiers={[frame({ width: size, height: size })]}>
      <Image assetName="AppMark" modifiers={[resizable()]} />
    </HStack>
  );
  const glyph = (size: number) => (
    <HStack modifiers={[frame({ width: size, height: size }), foregroundStyle(tint)]}>
      <Image systemName={symbol} modifiers={[resizable()]} />
    </HStack>
  );
  const elapsedTimer = (size: number) =>
    showTimer ? (
      <Text
        date={new Date(startedAtMs)}
        dateStyle="timer"
        modifiers={[
          font({ size, weight: "semibold" }),
          monospacedDigit(),
          foregroundStyle(tint),
          fixedSize({ horizontal: true }),
          lineLimit(1),
          layoutPriority(1),
        ]}
      />
    ) : null;
  const heading = (size: number) => (
    <Text modifiers={[font({ size, weight: "bold" }), foregroundStyle(tint), lineLimit(1)]}>
      {headline}
    </Text>
  );
  const subject = (size: number) =>
    hero && !stale ? (
      <Text
        modifiers={[
          font({ size, weight: "semibold" }),
          foregroundStyle("primary"),
          lineLimit(1),
          privacySensitive(),
        ]}
      >
        {hero.threadTitle}
      </Text>
    ) : null;
  const metadata = (value: string | undefined) =>
    value ? (
      <Text
        modifiers={[
          font({ size: 12 }),
          foregroundStyle("secondary"),
          lineLimit(1),
          privacySensitive(),
        ]}
      >
        {value}
      </Text>
    ) : null;

  return {
    banner: link(
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[
          padding({ all: 14 }),
          activityBackgroundTint(environment.isLiquidGlassAvailable ? "clear" : null),
        ]}
      >
        <HStack spacing={7} alignment="center">
          {glyph(15)}
          {heading(16)}
          {prBadge ? (
            <Text
              modifiers={[
                font({ size: 11, weight: "semibold" }),
                monospacedDigit(),
                foregroundStyle(prTint),
                lineLimit(1),
                layoutPriority(1),
              ]}
            >
              {prBadge}
            </Text>
          ) : null}
          <Spacer minLength={4} />
          {elapsedTimer(12)}
          {logo(16)}
        </HStack>
        {subject(15)}
        {metadata(takeaway)}
      </VStack>,
    ),
    bannerSmall: link(
      <VStack alignment="leading" spacing={4} modifiers={[padding({ all: 10 })]}>
        <HStack spacing={6} alignment="center">
          {logo(13)}
          {heading(13)}
          <Spacer minLength={4} />
          {elapsedTimer(11)}
        </HStack>
        {subject(12)}
      </VStack>,
    ),
    compactLeading: <HStack>{logo(14)}</HStack>,
    compactTrailing: (
      <HStack spacing={3} modifiers={[accessibilityLabel(compactDescription)]}>
        {glyph(13)}
        {showCompactCount ? (
          <Text
            modifiers={[
              font({ size: 11, weight: "bold" }),
              monospacedDigit(),
              foregroundStyle(tint),
              lineLimit(1),
            ]}
          >
            {compactCount}
          </Text>
        ) : null}
      </HStack>
    ),
    minimal: <HStack modifiers={[accessibilityLabel(compactDescription)]}>{glyph(13)}</HStack>,
    expandedLeading: (
      <HStack spacing={5} alignment="center" modifiers={[padding({ leading: 6, vertical: 4 })]}>
        {logo(16)}
        {!done && !stale && workingBadgeCount > 1 ? (
          <Text
            modifiers={[
              font({ size: 12, weight: "bold" }),
              monospacedDigit(),
              foregroundStyle(tint),
              lineLimit(1),
            ]}
          >
            {String(workingBadgeCount)}
          </Text>
        ) : null}
      </HStack>
    ),
    expandedCenter: null,
    expandedTrailing: (
      <HStack spacing={5} alignment="center" modifiers={[padding({ trailing: 6, vertical: 4 })]}>
        {elapsedTimer(12)}
        {glyph(15)}
      </HStack>
    ),
    expandedBottom: (
      <VStack alignment="leading" spacing={6} modifiers={[padding({ horizontal: 8, bottom: 4 })]}>
        {link(
          <VStack
            alignment="leading"
            spacing={3}
            modifiers={[
              frame({ maxWidth: Infinity, minHeight: 44, alignment: "leading" }),
              contentShape(shapes.rectangle()),
            ]}
          >
            <HStack spacing={6} alignment="center">
              {heading(14)}
              {prBadge ? (
                <Text
                  modifiers={[
                    font({ size: 11, weight: "semibold" }),
                    monospacedDigit(),
                    foregroundStyle(prTint),
                    lineLimit(1),
                    layoutPriority(1),
                  ]}
                >
                  {prBadge}
                </Text>
              ) : null}
            </HStack>
            {subject(13)}
            {metadata(takeaway)}
          </VStack>,
        )}
        {next && nextDestination ? (
          <>
            <Divider />
            <Link destination={nextDestination}>
              <HStack
                spacing={6}
                modifiers={[
                  frame({ maxWidth: Infinity, minHeight: 44, alignment: "leading" }),
                  contentShape(shapes.rectangle()),
                ]}
              >
                <VStack alignment="leading" spacing={2}>
                  {metadata(nextStatus)}
                  <Text
                    modifiers={[
                      font({ size: 13, weight: "semibold" }),
                      lineLimit(1),
                      privacySensitive(),
                    ]}
                  >
                    {next.threadTitle}
                  </Text>
                </VStack>
                <Spacer minLength={4} />
                <Image
                  systemName="chevron.right"
                  modifiers={[
                    font({ size: 10, weight: "semibold" }),
                    foregroundStyle("secondary"),
                    accessibilityHidden(),
                  ]}
                />
              </HStack>
            </Link>
          </>
        ) : null}
      </VStack>
    ),
  };
};

export default createLiveActivity<WorkLiveActivityProps>("AgentActivity", WorkLiveActivity);
