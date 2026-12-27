import {
  Background,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  Spacer,
  Text,
  VStack,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  aspectRatio,
  clipped,
  containerBackground,
  environment,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  opacity,
  padding,
  progressViewStyle,
  resizable,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { SubscriptionUsageSnapshot as SubscriptionUsageProps } from "./subscriptionUsageSnapshot";

type UsageConfiguration = {
  codexPeriod?: "auto" | "session" | "weekly";
  claudePeriod?: "auto" | "session" | "weekly";
};

export function SubscriptionUsage(
  props: SubscriptionUsageProps,
  widgetEnvironment: WidgetEnvironment<UsageConfiguration> & {
    showsContainerBackground?: boolean;
    widgetContentMargins?: {
      top?: number;
      bottom?: number;
      leading?: number;
      trailing?: number;
    };
  },
) {
  "widget";
  // The extension evaluates this function without the app's module scope.
  const family = widgetEnvironment.widgetFamily;
  // Gallery snapshots can render an old timeline entry after it has expired.
  const now = Math.max(widgetEnvironment.date?.getTime() ?? 0, Date.now());
  const accessory = family === "accessoryRectangular";
  const compact =
    family === "systemSmall" || accessory || widgetEnvironment.levelOfDetail === "simplified";
  const dense = family === "systemSmall" || family === "systemMedium";
  const limit = family === "systemExtraLarge" ? 6 : family === "systemLarge" ? 4 : 2;
  const monochrome =
    widgetEnvironment.widgetRenderingMode !== "fullColor" || widgetEnvironment.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : widgetEnvironment.colorScheme === "dark"
        ? "dark"
        : "light";
  // StandBy can remove the card even in full color; text must then follow the host.
  const palette =
    !accessory && !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  const margins = widgetEnvironment.widgetContentMargins;
  const contentPadding = accessory
    ? undefined
    : padding({
        top: margins?.top ?? 16,
        bottom: margins?.bottom ?? 16,
        leading: margins?.leading ?? 16,
        trailing: margins?.trailing ?? 16,
      });
  const backgroundStyle = palette
    ? palette.backgroundEnd && palette.backgroundEnd !== palette.background
      ? {
          type: "linearGradient" as const,
          colors: [palette.background, palette.backgroundEnd],
          startPoint: { x: 0, y: 0 },
          endPoint: { x: 1, y: 1 },
        }
      : palette.background
    : undefined;
  // English until the app publishes its first snapshot in the UI language.
  const text = props.text ?? {
    refresh: "Open PseudoCode to refresh",
    noSessionLimit: "No session limit reported",
    noWeeklyLimit: "No weekly limit reported",
    subscriptionRemaining: "Subscription remaining",
    percentLeft: "{remaining}% left",
    windowPercentLeft: "{window} · {remaining}% left",
    notApplicable: "N/A",
    openApp: "Open PseudoCode",
    noLimits: "No subscription limits available.",
    asOf: "As of {time}",
    tapToConnect: "Tap to connect in PseudoCode",
    providerAccessibility: "{provider}. {detail}.",
    windowAccessibility: "{provider}, {window}, {remaining} percent remaining. {reset}. {detail}.",
    moreInApp: {} as Record<string, string>,
  };
  const providers = props.providers ?? [
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Codex", detail: "Open PseudoCode to connect", windows: [], expiresAt: 0 },
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Claude", detail: "Open PseudoCode to connect", windows: [], expiresAt: 0 },
  ];
  const columns = providers.map((provider) => {
    const stale =
      Boolean(provider.stale) ||
      (provider.windows.length > 0 && provider.expiresAt > 0 && now >= provider.expiresAt);
    const period =
      widgetEnvironment.configuration?.[
        provider.name === "Claude" ? "claudePeriod" : "codexPeriod"
      ] ?? "auto";
    const activeWindows = provider.windows.filter(
      (window) => window.resetsAt === undefined || window.resetsAt > now,
    );
    const windows = activeWindows.filter((window) => period === "auto" || window.kind === period);
    const tightest = windows.reduce<(typeof windows)[number] | undefined>(
      (result, window) => (!result || window.remaining < result.remaining ? window : result),
      undefined,
    );
    const compactWindows = [
      windows.find((window) => window.kind === "session"),
      windows.find((window) => window.kind === "weekly"),
    ].filter((window) => window !== undefined);
    const shown =
      accessory || widgetEnvironment.levelOfDetail === "simplified"
        ? tightest
          ? [tightest]
          : []
        : family === "systemSmall" && compactWindows.length > 0
          ? compactWindows
          : period === "auto" && compactWindows.length > 0
            ? [
                ...compactWindows,
                ...windows.filter((window) => !compactWindows.includes(window)),
              ].slice(0, limit)
            : windows.slice(0, limit);
    const detail = stale
      ? text.refresh
      : period !== "auto" && windows.length === 0 && activeWindows.length > 0
        ? period === "session"
          ? text.noSessionLimit
          : text.noWeeklyLimit
        : provider.detail;
    const hiddenCount =
      (period === "auto" ? (provider.totalWindows ?? windows.length) : windows.length) - limit;
    const providerBarTint =
      provider.name === "Claude" ? (palette?.info ?? "#d97757") : (palette?.accent ?? "#8e8e93");
    const barModifiers = [
      progressViewStyle("linear"),
      frame({ height: 4 }),
      ...(monochrome ? [] : [tint(stale ? secondary : providerBarTint)]),
    ];
    if (accessory) {
      return (
        <VStack
          key={provider.name}
          alignment="leading"
          spacing={2}
          modifiers={[
            accessibilityElement("ignore"),
            accessibilityLabel(
              tightest
                ? text.windowAccessibility
                    .replace("{provider}", provider.name)
                    .replace("{window}", tightest.label)
                    .replace("{remaining}", String(tightest.remaining))
                    .replace("{reset}", tightest.reset)
                    .replace("{detail}", detail)
                : text.providerAccessibility
                    .replace("{provider}", provider.name)
                    .replace("{detail}", detail),
            ),
            ...(stale && tightest ? [opacity(0.6)] : []),
          ]}
        >
          <HStack spacing={4}>
            <Text
              modifiers={[
                font({ textStyle: "caption", weight: "semibold" }),
                lineLimit(1),
                foregroundStyle(stale ? secondary : primary),
              ]}
            >
              {provider.name}
              {tightest ? ` · ${tightest.label}` : ""}
            </Text>
            <Spacer />
            <Text
              modifiers={[
                font({ textStyle: "caption", weight: "semibold" }),
                lineLimit(1),
                layoutPriority(1),
                foregroundStyle(stale ? secondary : primary),
              ]}
            >
              {tightest
                ? text.percentLeft.replace("{remaining}", String(tightest.remaining))
                : period !== "auto" && !stale && activeWindows.length > 0
                  ? text.notApplicable
                  : text.openApp}
            </Text>
          </HStack>
          {tightest ? (
            <ProgressView value={tightest.remaining / 100} modifiers={barModifiers} />
          ) : null}
        </VStack>
      );
    }
    return (
      <VStack
        key={provider.name}
        alignment="leading"
        spacing={dense ? 1 : compact ? 2 : 4}
        modifiers={[
          frame({ maxWidth: Infinity, alignment: "leading" }),
          fixedSize({ horizontal: false, vertical: true }),
        ]}
      >
        <Text
          modifiers={[
            font({ textStyle: compact ? "caption" : "headline", weight: "bold" }),
            lineLimit(1),
            foregroundStyle(primary),
          ]}
        >
          {provider.name}
        </Text>
        {!compact || shown.length === 0 || stale ? (
          <Text
            modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
          >
            {detail === text.subscriptionRemaining ? " " : detail}
          </Text>
        ) : null}
        {shown.map((window) => (
          <VStack
            key={window.label}
            alignment="leading"
            spacing={dense ? 1 : 2}
            modifiers={[
              accessibilityElement("ignore"),
              accessibilityLabel(
                text.windowAccessibility
                  .replace("{provider}", provider.name)
                  .replace("{window}", window.label)
                  .replace("{remaining}", String(window.remaining))
                  .replace("{reset}", window.reset)
                  .replace("{detail}", detail),
              ),
              ...(stale ? [opacity(0.6)] : []),
            ]}
          >
            <HStack spacing={4}>
              <Text
                modifiers={[
                  font({ textStyle: compact || dense ? "caption2" : "caption" }),
                  foregroundStyle(secondary),
                  lineLimit(1),
                ]}
              >
                {window.label}
              </Text>
              <Spacer />
              <Text
                modifiers={[
                  font({
                    textStyle: compact || dense ? "caption2" : "caption",
                    weight: "semibold",
                  }),
                  lineLimit(1),
                  layoutPriority(1),
                  foregroundStyle(
                    stale
                      ? secondary
                      : window.remaining <= 10 && !monochrome
                        ? (palette?.danger ??
                          (widgetEnvironment.colorScheme === "light" ? "#dc2626" : "#fca5a5"))
                        : primary,
                  ),
                ]}
              >
                {text.percentLeft.replace("{remaining}", String(window.remaining))}
              </Text>
            </HStack>
            <ProgressView value={window.remaining / 100} modifiers={barModifiers} />
            {!compact ? (
              <Text modifiers={[font({ size: 10 }), foregroundStyle(secondary), lineLimit(1)]}>
                {window.reset}
              </Text>
            ) : null}
          </VStack>
        ))}
        {!compact && !stale && hiddenCount > 0 ? (
          <Text
            modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
          >
            {/* oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text */}
            {text.moreInApp[String(hiddenCount)] ?? `${hiddenCount} more in PseudoCode`}
          </Text>
        ) : null}
      </VStack>
    );
  });
  const containerModifiers = [
    frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }),
    ...(props.url ? [widgetURL(props.url)] : []),
    ...(backgroundStyle
      ? [containerBackground(backgroundStyle, "widget"), environment("colorScheme", appearance)]
      : []),
  ];
  const hasScene = Boolean(palette?.sceneAsset);
  const content = (
    <VStack
      alignment="leading"
      spacing={accessory || dense ? 2 : 6}
      modifiers={
        hasScene
          ? [
              ...(contentPadding ? [contentPadding] : []),
              frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }),
            ]
          : [...(contentPadding ? [contentPadding] : []), ...containerModifiers]
      }
    >
      {providers.length === 0 ? (
        <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary)]}>
          {text.noLimits}
        </Text>
      ) : compact ? (
        <VStack alignment="leading" spacing={accessory || dense ? 4 : 8}>
          {columns}
        </VStack>
      ) : (
        <HStack alignment="top" spacing={16}>
          {columns}
        </HStack>
      )}
      {!accessory ? <Spacer /> : null}
      {!accessory ? (
        <Text
          modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
        >
          {props.checkedAt
            ? text.asOf.replace(
                "{time}",
                new Date(props.checkedAt).toLocaleString(undefined, {
                  hour: "numeric",
                  minute: "2-digit",
                  month: "short",
                  day: "numeric",
                }),
              )
            : text.tapToConnect}
        </Text>
      ) : null}
    </VStack>
  );
  if (!palette?.sceneAsset) return content;
  return (
    <Background alignment="bottom" modifiers={containerModifiers}>
      <Background.Content>
        <ZStack
          alignment="bottom"
          modifiers={[
            frame({ minWidth: 0, maxWidth: Infinity, minHeight: 0, maxHeight: Infinity }),
            clipped(),
          ]}
        >
          <Image
            assetName={palette.sceneAsset}
            modifiers={[resizable(), aspectRatio({ contentMode: "fill" })]}
          />
          {palette.scrimTop && palette.scrimBottom ? (
            <Rectangle
              modifiers={[
                foregroundStyle({
                  type: "linearGradient",
                  colors: [palette.scrimTop, palette.scrimBottom],
                  startPoint: { x: 0, y: 0 },
                  endPoint: { x: 0, y: 1 },
                }),
              ]}
            />
          ) : null}
        </ZStack>
      </Background.Content>
      {content}
    </Background>
  );
}

export default createWidget("SubscriptionUsage", SubscriptionUsage);
