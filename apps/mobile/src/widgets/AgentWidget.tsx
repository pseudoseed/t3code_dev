import { HStack, Image, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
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
import type { AgentWidgetSnapshot } from "./agentWidgetSnapshot";

type AgentWidgetEnvironment = WidgetEnvironment & {
  readonly showsContainerBackground?: boolean;
};

/** Serialized for WidgetKit, including gallery defaults and layout helpers. */
export function AgentWidget(
  props: Partial<AgentWidgetSnapshot> = {},
  widgetEnvironment: AgentWidgetEnvironment,
) {
  "widget";

  const copy = {
    caughtUp: "All caught up. Start a task in PseudoCode.",
    reviewError: "Open thread to review the error",
    respond: "Waiting for your reply",
    connectAgent: "Open PseudoCode to connect.",
    moreActive: "+{extra} more",
    tapReview: "Needs review",
    tapOpen: "Recent",
    ...props.copy,
  };
  const overviewText = {
    working: "Working",
    waiting: "Need you",
    starting: "Starting",
    approval: "Approval",
    input: "Input",
    finished: "Done",
    failed: "Failed",
    lastKnown: "Last known",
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

  const scheme = props.appScheme ?? "t3code";
  const url = (path?: string) =>
    path?.startsWith("/") && !path.startsWith("//")
      ? `${scheme}://${path.slice(1)}`
      : `${scheme}://`;

  const activities = props.activities ?? [];
  const first = activities[0];
  const rows = activities.slice(0, accessory || small ? 1 : 2);
  const attention = props.attentionCount ?? 0;
  const activeCount = props.activeCount ?? 0;
  const working = Math.max(0, activeCount - attention);
  const completedToday = props.completedToday ?? 0;
  const openPrCount = props.openPrCount ?? 0;
  const failingPrCount = props.failingPrCount ?? 0;
  const usage = props.usage ?? [];

  type SFName = NonNullable<ComponentProps<typeof Image>["systemName"]>;
  const phaseSymbol = (phase?: string): SFName => {
    if (phase === "waiting_for_approval") return "exclamationmark.circle.fill";
    if (phase === "waiting_for_input") return "questionmark.circle.fill";
    if (phase === "failed") return "xmark.octagon.fill";
    if (phase === "completed") return "checkmark.circle.fill";
    if (phase === "starting") return "circle.dotted";
    if (phase === "stale") return "clock.arrow.circlepath";
    if (phase === "running") return "circle.dashed";
    return "bubble.left.fill";
  };

  const color = (phase?: string) => {
    if (tinted || phase === "stale" || !phase) return secondary;
    if (phase === "waiting_for_approval") return dark ? "#fbbf24" : "#b45309";
    if (phase === "waiting_for_input") return dark ? "#c4b5fd" : "#6d28d9";
    if (phase === "failed") return dark ? "#f87171" : "#dc2626";
    if (phase === "completed") return dark ? "#34d399" : "#047857";
    return dark ? "#60a5fa" : "#2563eb";
  };

  const label = (phase: string) =>
    phase === "waiting_for_approval"
      ? overviewText.approval
      : phase === "waiting_for_input"
        ? overviewText.input
        : phase === "failed"
          ? overviewText.failed
          : phase === "completed"
            ? overviewText.finished
            : phase === "starting"
              ? overviewText.starting
              : phase === "stale"
                ? overviewText.lastKnown
                : overviewText.working;

  const prTint = (
    pr: NonNullable<NonNullable<AgentWidgetSnapshot["activityMeta"]>[string]["pr"]>,
  ) => {
    if (tinted) return secondary;
    if (pr.state === "merged") return dark ? "#c4b5fd" : "#6d28d9";
    if (pr.checks === "failing") return dark ? "#f87171" : "#dc2626";
    if (pr.checks === "passing") return dark ? "#34d399" : "#047857";
    return dark ? "#60a5fa" : "#2563eb";
  };

  const prText = (
    pr: NonNullable<NonNullable<AgentWidgetSnapshot["activityMeta"]>[string]["pr"]>,
    withDiff = false,
  ) => {
    const mark =
      pr.state === "merged"
        ? ` ${overviewText.merged}`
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

  const pill = (text: string, tint: string) => (
    <Text
      modifiers={[
        font({ size: 10, weight: "semibold" }),
        monospacedDigit(),
        foregroundStyle(tint),
        lineLimit(1),
        layoutPriority(1),
        padding({ horizontal: 6, vertical: 2 }),
        ...(tinted ? [] : [background(surface, shapes.capsule())]),
      ]}
    >
      {text}
    </Text>
  );

  const extra = Math.max(
    0,
    activeCount -
      rows.filter((row) =>
        ["starting", "running", "waiting_for_approval", "waiting_for_input"].includes(row.phase),
      ).length,
  );

  const takeawayFor = (row: (typeof activities)[number]) => {
    if (row.phase === "failed" && row.detail) return row.detail;
    if (row.summary && row.phase !== "stale") return row.summary;
    if (row.detail && row.phase !== "stale") return row.detail;
    const pr = props.activityMeta?.[row.deepLink]?.pr;
    if (pr && pr.additions !== undefined && pr.deletions !== undefined) {
      return `+${pr.additions}/-${pr.deletions}`;
    }
    return row.phase === "failed" ? copy.reviewError : undefined;
  };

  const rootModifiers = [
    frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }),
    widgetURL(url(first?.deepLink)),
    ...(palette
      ? [containerBackground(palette.background, "widget"), environment("colorScheme", appearance)]
      : []),
  ];

  // Lock Screen rectangular widget
  if (accessory) {
    const firstPr = first ? props.activityMeta?.[first.deepLink]?.pr : undefined;
    const headerLabel =
      attention > 0
        ? `${attention} ${overviewText.waiting}`
        : working > 0
          ? `${working} ${overviewText.working}`
          : completedToday > 0
            ? `${completedToday} ${overviewText.today}`
            : "PseudoCode";
    return (
      <VStack alignment="leading" spacing={2} modifiers={rootModifiers}>
        <HStack spacing={4} alignment="center">
          <Image
            systemName={phaseSymbol(first?.phase)}
            modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(primary)]}
          />
          <Text
            modifiers={[font({ size: 12, weight: "bold" }), foregroundStyle(primary), lineLimit(1)]}
          >
            {headerLabel}
          </Text>
          {firstPr ? (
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
                {prText(firstPr)}
              </Text>
            </>
          ) : null}
        </HStack>
        <Text
          modifiers={[
            font({ size: 12, weight: "semibold" }),
            foregroundStyle(primary),
            lineLimit(1),
            privacySensitive(),
          ]}
        >
          {first
            ? first.threadTitle
            : props.activities === undefined
              ? copy.connectAgent
              : copy.caughtUp}
        </Text>
        {first ? (
          <Text
            modifiers={[
              font({ size: 11 }),
              foregroundStyle(secondary),
              lineLimit(1),
              privacySensitive(),
            ]}
          >
            {takeawayFor(first) ?? first.projectTitle}
          </Text>
        ) : null}
      </VStack>
    );
  }

  const header = (
    <HStack spacing={6} alignment="center">
      <HStack modifiers={[frame({ width: 15, height: 15 })]}>
        <Image assetName="AppMark" modifiers={[resizable(), accessibilityLabel("PseudoCode")]} />
      </HStack>
      <Text
        modifiers={[font({ size: 12, weight: "semibold" }), foregroundStyle(primary), lineLimit(1)]}
      >
        PseudoCode
      </Text>
      <Spacer minLength={4} />
      {attention > 0
        ? pill(`${attention} ${overviewText.waiting}`, color("waiting_for_approval"))
        : working > 0
          ? pill(`${working} ${overviewText.working}`, color("running"))
          : completedToday > 0
            ? pill(`${completedToday} ${overviewText.today}`, color("completed"))
            : null}
      {!small && extra > 0
        ? pill(copy.moreActive.replace("{extra}", String(extra)), secondary)
        : null}
    </HStack>
  );

  // Small Home Screen widget (2x2)
  if (small) {
    const firstPr = first ? props.activityMeta?.[first.deepLink]?.pr : undefined;
    const takeaway = first ? takeawayFor(first) : undefined;
    const tightQuota = usage[0];
    return (
      <VStack alignment="leading" spacing={6} modifiers={rootModifiers}>
        {header}
        {first ? (
          <VStack
            alignment="leading"
            spacing={4}
            modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}
          >
            <HStack spacing={4} alignment="center">
              <Image
                systemName={phaseSymbol(first.phase)}
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  foregroundStyle(color(first.phase)),
                  accessibilityHidden(),
                ]}
              />
              <Text
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  foregroundStyle(color(first.phase)),
                  lineLimit(1),
                ]}
              >
                {label(first.phase)}
              </Text>
              {firstPr ? (
                <>
                  <Spacer minLength={2} />
                  <Text
                    modifiers={[
                      font({ size: 10, weight: "semibold" }),
                      monospacedDigit(),
                      foregroundStyle(prTint(firstPr)),
                      lineLimit(1),
                      layoutPriority(1),
                    ]}
                  >
                    {prText(firstPr)}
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
              {first.threadTitle}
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
              {props.activities === undefined ? copy.connectAgent : copy.caughtUp}
            </Text>
            {openPrCount > 0 ? (
              <Text
                modifiers={[
                  font({ size: 11, weight: "semibold" }),
                  foregroundStyle(failingPrCount > 0 ? color("failed") : secondary),
                  lineLimit(1),
                ]}
              >
                {`${openPrCount} ${overviewText.prs}${failingPrCount > 0 ? ` · ${failingPrCount} ${overviewText.failing}` : ""}`}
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
            {first?.projectTitle ?? ""}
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

  // Medium Home Screen widget (4x2) with individually tappable rows
  return (
    <VStack alignment="leading" spacing={6} modifiers={rootModifiers}>
      {header}
      {rows.length > 0 ? (
        <VStack alignment="leading" spacing={4}>
          {rows.map((row) => {
            const pr = props.activityMeta?.[row.deepLink]?.pr;
            const takeaway = takeawayFor(row);
            const icon =
              row.projectIcon ??
              (row.projectId
                ? props.projectIcons?.[`${row.environmentId}:${row.projectId}`]
                : undefined);
            return (
              <Link key={`${row.environmentId}:${row.threadId}`} destination={url(row.deepLink)}>
                <HStack
                  alignment="top"
                  spacing={8}
                  modifiers={[
                    frame({ maxWidth: Infinity, minHeight: 44, alignment: "leading" }),
                    contentShape(shapes.rectangle()),
                  ]}
                >
                  {icon ? (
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
                  ) : (
                    <HStack
                      alignment="center"
                      modifiers={[
                        frame({ width: 22, height: 22 }),
                        ...(tinted
                          ? []
                          : [background(surface, shapes.roundedRectangle({ cornerRadius: 6 }))]),
                        accessibilityHidden(),
                      ]}
                    >
                      <Image
                        systemName={phaseSymbol(row.phase)}
                        modifiers={[
                          font({ size: 12, weight: "semibold" }),
                          foregroundStyle(color(row.phase)),
                        ]}
                      />
                    </HStack>
                  )}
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
                        {row.threadTitle}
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
                          {prText(pr)}
                        </Text>
                      ) : null}
                    </HStack>
                    <HStack spacing={4} alignment="center">
                      <Text
                        modifiers={[
                          font({ size: 11, weight: "medium" }),
                          foregroundStyle(color(row.phase)),
                          lineLimit(1),
                          layoutPriority(1),
                        ]}
                      >
                        {label(row.phase)}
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
                        {row.projectTitle}
                      </Text>
                    </HStack>
                    {takeaway ? (
                      <Text
                        modifiers={[
                          font({ size: 11 }),
                          foregroundStyle(secondary),
                          lineLimit(rows.length === 1 ? 2 : 1),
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
              </Link>
            );
          })}
        </VStack>
      ) : (
        <VStack alignment="leading" spacing={6}>
          <Text modifiers={[font({ size: 12 }), foregroundStyle(secondary), lineLimit(2)]}>
            {props.activities === undefined ? copy.connectAgent : copy.caughtUp}
          </Text>
          {openPrCount > 0 || usage.length > 0 ? (
            <HStack
              spacing={10}
              alignment="center"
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
              {openPrCount > 0 ? (
                <Text
                  modifiers={[
                    font({ size: 11, weight: "semibold" }),
                    monospacedDigit(),
                    foregroundStyle(failingPrCount > 0 ? color("failed") : secondary),
                    lineLimit(1),
                  ]}
                >
                  {`${openPrCount} ${overviewText.prs}${failingPrCount > 0 ? ` · ${failingPrCount} ${overviewText.failing}` : ""}`}
                </Text>
              ) : null}
              {usage.slice(0, 2).map((quota) => (
                <Text
                  key={quota.name}
                  modifiers={[
                    font({ size: 11, weight: "semibold" }),
                    monospacedDigit(),
                    foregroundStyle(secondary),
                    lineLimit(1),
                  ]}
                >
                  {`${quota.name} ${quota.remaining}%`}
                </Text>
              ))}
            </HStack>
          ) : null}
        </VStack>
      )}
      <Spacer minLength={0} />
    </VStack>
  );
}

const agentWidget = createWidget<AgentWidgetSnapshot>("AgentActivity", AgentWidget);
export default agentWidget;
