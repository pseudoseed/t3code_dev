import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import type { AgentActivityRowProps } from "../AgentActivity";
import { AgentWidget } from "../AgentWidget";
import { OverviewWidget } from "./OverviewWidget";
import { WorkLiveActivity } from "./WorkLiveActivity";

vi.mock("@expo/ui/swift-ui", () => ({
  Divider: "Divider",
  HStack: "HStack",
  Image: "Image",
  Link: "Link",
  ProgressView: "ProgressView",
  Spacer: "Spacer",
  Text: "Text",
  VStack: "VStack",
}));
vi.mock("@expo/ui/swift-ui/modifiers", () => {
  const noop = () => undefined;
  return {
    accessibilityHidden: noop,
    accessibilityLabel: noop,
    activityBackgroundTint: noop,
    background: noop,
    clipShape: noop,
    containerBackground: (style: unknown, container: string) => ({
      containerBackground: [style, container],
    }),
    contentShape: noop,
    environment: (key: string, value: unknown) => ({ environment: [key, value] }),
    fixedSize: noop,
    font: noop,
    foregroundStyle: noop,
    frame: noop,
    layoutPriority: noop,
    lineLimit: noop,
    monospacedDigit: noop,
    opacity: noop,
    padding: noop,
    privacySensitive: noop,
    progressViewStyle: noop,
    resizable: noop,
    shapes: { capsule: noop, rectangle: noop, roundedRectangle: noop },
    tint: noop,
    widgetAccentedRenderingMode: noop,
    widgetURL: (url: string) => url,
  };
});
vi.mock("expo-widgets", () => ({
  createWidget: () => null,
  createLiveActivity: () => null,
}));

function childrenOf(
  node: ReactNode,
  type: string,
  property: "destination" | "modifiers" | "children" | "dateStyle" | "value",
): unknown[] {
  if (Array.isArray(node))
    return node.flatMap((child: ReactNode) => childrenOf(child, type, property));
  if (
    !isValidElement<{
      children?: ReactNode;
      destination?: string;
      modifiers?: unknown[];
      dateStyle?: string;
      value?: number;
    }>(node)
  )
    return [];
  return [
    ...(node.type === type && node.props[property] !== undefined ? [node.props[property]] : []),
    ...childrenOf(node.props.children, type, property),
  ];
}

const activeRow = {
  environmentId: EnvironmentId.make("remote"),
  threadId: ThreadId.make("working"),
  projectTitle: "Project",
  threadTitle: "Build fix",
  phase: "running",
  deepLink: "/threads/remote/working",
  updatedAt: "2026-11-20T12:00:00.000Z",
  modelTitle: "Model",
} as const;

const sampleTheme = {
  mode: "dark" as const,
  light: {
    background: "#ffffff",
    foreground: "#111111",
    secondary: "#666666",
    track: "#eeeeee",
    danger: "#dc2626",
  },
  dark: {
    background: "#121318",
    foreground: "#f4f5f7",
    secondary: "#9ca3af",
    track: "#1f222a",
    danger: "#f87171",
  },
};

it("renders gallery placeholders safely before WidgetKit saves props", () => {
  const overview = OverviewWidget(undefined, {
    widgetFamily: "systemExtraLarge",
    configuration: { view: "overview" },
  });
  expect(childrenOf(overview, "Text", "children")).toContain("Open PseudoCode to refresh");

  const agent = AgentWidget(undefined, {
    widgetFamily: "systemMedium",
    configuration: undefined,
  });
  expect(childrenOf(agent, "Text", "children")).toContain("Open PseudoCode to connect.");
});

it("gives iPad recent rows individual destinations beside the hero focus card and applies theme", () => {
  const recent = ["first", "second", "third"].map((threadId) => ({
    ...activeRow,
    threadId: ThreadId.make(threadId),
    deepLink: `/threads/remote/${threadId}`,
  }));
  const widget = OverviewWidget(
    {
      appScheme: "t3code-dev",
      theme: sampleTheme,
      activeCount: 8,
      attentionCount: 3,
      approvalCount: 2,
      completedToday: 4,
      openPrCount: 2,
      passingPrCount: 2,
      usage: [{ name: "Claude", label: "5h", remaining: 72 }],
      activities: [{ ...activeRow, headline: "Working" }],
      activityMeta: {
        [activeRow.deepLink]: {
          pr: { number: 142, state: "open", checks: "passing", additions: 120, deletions: 30 },
        },
      },
      work: {
        recent,
        review: [],
        finished: 0,
        failed: 0,
        messages: {
          [activeRow.deepLink]: {
            id: "message",
            role: "assistant",
            text: "The build is ready for the next check.",
          },
        },
      },
    },
    { widgetFamily: "systemExtraLarge", configuration: { view: "overview" } },
  );
  expect(childrenOf(widget, "Link", "destination")).toEqual([
    "t3code-dev://threads/remote/working",
    ...recent.map((row) => `t3code-dev://${row.deepLink.slice(1)}`),
  ]);
  expect(childrenOf(widget, "Text", "children")).toEqual(
    expect.arrayContaining([
      "3 Need you",
      "5 Working",
      "4 today",
      "#142 ✓ +120/-30",
      "Recent threads",
      "Agent · The build is ready for the next check.",
    ]),
  );
  expect(childrenOf(widget, "HStack", "modifiers")[0]).toEqual(
    expect.arrayContaining([
      { containerBackground: ["#121318", "widget"] },
      { environment: ["colorScheme", "dark"] },
    ]),
  );
});

it("shows message previews on Medium, Large, ExtraLarge, and Lock Screen Overview widgets", () => {
  const snapshot = {
    work: {
      recent: [{ ...activeRow, phase: "idle" as const }],
      review: [],
      finished: 0,
      failed: 0,
      messages: {
        [activeRow.deepLink]: {
          id: "message",
          role: "user" as const,
          text: "Check the staging logs.",
        },
      },
    },
  };
  for (const size of [
    "accessoryRectangular",
    "systemMedium",
    "systemLarge",
    "systemExtraLarge",
  ] as const) {
    const widget = OverviewWidget(snapshot, {
      widgetFamily: size,
      configuration: { view: "recent" },
    });
    expect(childrenOf(widget, "Text", "children")).toContain("You · Check the staging logs.");
  }
});

it("keeps recent threads available when Overview has no active work and scopes breakdown to Active view", () => {
  const recent = ["first", "second", "third", "fourth"].map((threadId) => ({
    ...activeRow,
    phase: "idle" as const,
    threadId: ThreadId.make(threadId),
    deepLink: `/threads/remote/${threadId}`,
  }));
  const snapshot = {
    activeCount: 0,
    attentionCount: 0,
    approvalCount: 0,
    activeProjectCount: 0,
    activities: [],
    work: { recent, review: [], finished: 0, failed: 0 },
  };
  const overview = OverviewWidget(snapshot, { widgetFamily: "systemLarge", configuration: {} });
  expect(childrenOf(overview, "Link", "destination")).toEqual(
    recent.map((row) => `t3code://${row.deepLink.slice(1)}`),
  );
  expect(childrenOf(overview, "Text", "children")).not.toContain(
    "Approvals 0 · Questions 0 · Projects 0",
  );
  const active = OverviewWidget(snapshot, {
    widgetFamily: "systemLarge",
    configuration: { view: "active" },
  });
  expect(childrenOf(active, "Text", "children")).toContain(
    "Approvals 0 · Questions 0 · Projects 0",
  );
});

it("uses pushed statuses in recents and marks omitted working threads as last known", () => {
  const completed = { ...activeRow, phase: "completed" as const, headline: "Done" };
  const missing = {
    ...activeRow,
    threadId: ThreadId.make("missing"),
    threadTitle: "Unverified run",
    deepLink: "/threads/remote/missing",
  };
  const widget = OverviewWidget(
    {
      activities: [completed],
      work: { recent: [activeRow, missing], review: [], finished: 0, failed: 0 },
    },
    { widgetFamily: "systemLarge", configuration: { view: "recent" } },
  );
  const content = childrenOf(widget, "Text", "children");
  expect(content).toEqual(expect.arrayContaining(["Done", "Last known"]));
  expect(content).not.toContain("Working");
  expect(childrenOf(widget, "VStack", "modifiers")[0]).toContain("t3code://threads/remote/working");
});

it("renders AgentWidget Medium rows with individual deep links, PR pills, and theme", () => {
  const second = {
    ...activeRow,
    threadId: ThreadId.make("second"),
    threadTitle: "Fix push routing",
    deepLink: "/threads/remote/second",
    phase: "completed" as const,
    headline: "Done",
    summary: "Added trigger payload fallback",
  };
  const widget = AgentWidget(
    {
      appScheme: "t3code-dev",
      theme: sampleTheme,
      activeCount: 1,
      attentionCount: 0,
      completedToday: 3,
      activities: [{ ...activeRow, headline: "Working", summary: "Running iOS checks" }, second],
      activityMeta: {
        [second.deepLink]: { pr: { number: 168, state: "open", checks: "passing" } },
      },
    },
    { widgetFamily: "systemMedium", configuration: undefined },
  );
  expect(childrenOf(widget, "Link", "destination")).toEqual([
    "t3code-dev://threads/remote/working",
    "t3code-dev://threads/remote/second",
  ]);
  expect(childrenOf(widget, "Text", "children")).toEqual(
    expect.arrayContaining(["Running iOS checks", "Added trigger payload fallback", "#168 ✓"]),
  );
  expect(childrenOf(widget, "VStack", "modifiers")[0]).toEqual(
    expect.arrayContaining([{ containerBackground: ["#121318", "widget"] }]),
  );
});

it("leads the Live Activity with attention, shows timer and summary when working, and clears when stale", () => {
  const approval: AgentActivityRowProps = {
    ...activeRow,
    threadId: "approval",
    threadTitle: "Needs a decision",
    deepLink: "/threads/remote/approval",
    phase: "waiting_for_approval",
    status: "Approval needed",
    summary: "Run pnpm test in apps/server",
    pr: { number: 168, state: "open", checks: "passing" },
  };
  const props = {
    appScheme: "t3code-dev",
    title: "Activity",
    subtitle: "Work",
    updatedAt: activeRow.updatedAt,
    activeCount: 6,
    activities: [{ ...activeRow, status: "Working" }, approval],
  };
  const environment = {
    isStale: false,
    isLiquidGlassAvailable: false,
    colorScheme: "dark",
  } as const;
  const live = WorkLiveActivity(props, environment);
  expect(childrenOf(live.banner, "Text", "children")).toEqual(
    expect.arrayContaining(["Needs a decision", "Run pnpm test in apps/server", "#168 ✓"]),
  );
  expect(childrenOf(live.banner, "Link", "destination")).toEqual([
    "t3code-dev://threads/remote/approval",
  ]);
  expect(childrenOf(live.expandedBottom, "Link", "destination")).toEqual([
    "t3code-dev://threads/remote/approval",
    "t3code-dev://threads/remote/working",
  ]);
  expect(childrenOf(live.compactTrailing, "Text", "children")).toEqual(["1"]);
  expect(childrenOf(live.banner, "Text", "dateStyle")).toEqual([]);

  const runningOnly = WorkLiveActivity(
    {
      ...props,
      activeCount: 1,
      activities: [
        {
          ...activeRow,
          status: "Working",
          summary: "Refactoring Live Activities",
          startedAt: "2020-01-01T00:00:00.000Z",
        },
      ],
    },
    environment,
  );
  expect(childrenOf(runningOnly.banner, "Text", "dateStyle")).toEqual(["timer"]);
  expect(childrenOf(runningOnly.banner, "Text", "children")).toContain(
    "Refactoring Live Activities",
  );
  // Single quiet running thread omits redundant "1" badge in compact trailing.
  expect(childrenOf(runningOnly.compactTrailing, "Text", "children")).toEqual([]);

  const stale = WorkLiveActivity(props, { ...environment, isStale: true });
  expect(childrenOf(stale.banner, "Text", "children")).toEqual(["Agent status out of date"]);
  expect(childrenOf(stale.compactTrailing, "Text", "children")).toEqual([]);
  expect(childrenOf(stale.expandedBottom, "Link", "destination")).toEqual([]);

  const withSubagents = WorkLiveActivity(
    {
      ...props,
      activeCount: 1,
      runningAgentCount: 1,
      runningSubagentCount: 4,
      activities: [{ ...activeRow, status: "Working" }],
    },
    environment,
  );
  expect(childrenOf(withSubagents.banner, "Text", "children")).toContain("1 agent · 4 subagents");
  expect(childrenOf(withSubagents.compactTrailing, "Text", "children")).toEqual(["5"]);
});

it("renders Machine health bars, fleet counts, culprit deep links, and replaces idle overview filler", () => {
  const strainedHost = {
    environmentId: EnvironmentId.make("macbook"),
    label: "MacBook Pro",
    sampledAt: 1_000,
    cpuPercent: 78,
    memoryUsedPercent: 93,
    diskUsedPercent: 64,
    diskFreeBytes: 80 * 1024 ** 3,
    pressure: "severe" as const,
    memoryPressure: "severe" as const,
    cpuPressure: "elevated" as const,
    diskPressure: "none" as const,
    ioPressure: "none" as const,
    culprit: {
      agent: "claude",
      threadId: ThreadId.make("hog"),
      threadTitle: "Refactor tests",
      deepLink: "/threads/macbook/hog",
      usageLabel: "6.0 GB",
    },
  };
  const calmHost = {
    environmentId: EnvironmentId.make("vps"),
    label: "Build VPS",
    sampledAt: 1_000,
    cpuPercent: null,
    memoryUsedPercent: 45,
    diskUsedPercent: 50,
    diskFreeBytes: 120 * 1024 ** 3,
    pressure: "none" as const,
    memoryPressure: "none" as const,
    cpuPressure: "none" as const,
    diskPressure: "none" as const,
    ioPressure: "none" as const,
  };
  const idleThread = {
    ...activeRow,
    threadId: ThreadId.make("idle-1"),
    threadTitle: "New thread",
    phase: "idle" as const,
    deepLink: "/threads/remote/idle-1",
  };

  // Dedicated Machine health view shows progress bars, culprit thread deep link, and fleet counts.
  const machinesMedium = OverviewWidget(
    {
      appScheme: "t3code-dev",
      activeCount: 2,
      attentionCount: 0,
      runningAgentCount: 2,
      runningSubagentCount: 5,
      activities: [],
      hosts: [strainedHost, calmHost],
    },
    { widgetFamily: "systemMedium", configuration: { view: "machines" } },
  );
  expect(childrenOf(machinesMedium, "Text", "children")).toEqual(
    expect.arrayContaining([
      "Machine health",
      "2 agents · 5 subagents",
      "MacBook Pro",
      "Memory high",
      "78%",
      "93%",
      "claude · Refactor tests · 6.0 GB",
      "Build VPS",
      "--",
    ]),
  );
  expect(childrenOf(machinesMedium, "ProgressView", "value")).toEqual([
    0.78, 0.93, 0.64, 0, 0.45, 0.5,
  ]);
  expect(childrenOf(machinesMedium, "Link", "destination")).toEqual([
    "t3code-dev://threads/macbook/hog",
  ]);

  // Idle overview replaces "New thread" filler with primary host vitals when hosts exist.
  const idleOverview = OverviewWidget(
    {
      appScheme: "t3code-dev",
      activeCount: 0,
      attentionCount: 0,
      activities: [],
      hosts: [strainedHost],
      work: { recent: [idleThread], review: [], finished: 0, failed: 0 },
    },
    { widgetFamily: "systemMedium", configuration: { view: "overview" } },
  );
  const idleOverviewTexts = childrenOf(idleOverview, "Text", "children");
  expect(idleOverviewTexts).toEqual(expect.arrayContaining(["MacBook Pro", "93%", "Memory high"]));
  expect(idleOverviewTexts).not.toContain("New thread");

  // AgentWidget shows host vitals when idle and fleet split when subagents run.
  const idleAgent = AgentWidget(
    {
      appScheme: "t3code-dev",
      activeCount: 0,
      attentionCount: 0,
      activities: [],
      hosts: [strainedHost],
    },
    { widgetFamily: "systemMedium", configuration: undefined },
  );
  expect(childrenOf(idleAgent, "Text", "children")).toEqual(
    expect.arrayContaining(["MacBook Pro", "78%", "93%", "claude · Refactor tests · 6.0 GB"]),
  );
  expect(childrenOf(idleAgent, "ProgressView", "value")).toEqual([0.78, 0.93, 0.64]);
});
