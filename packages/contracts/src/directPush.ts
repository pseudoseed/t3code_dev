import * as Schema from "effect/Schema";
import { RelayAgentActivityAggregateState } from "./relay.ts";
import { EnvironmentId, IsoDateTime, ThreadId } from "./baseSchemas.ts";
import { HostPressureLevel } from "./resourceTelemetry.ts";

const Token = Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]+$/), Schema.isMaxLength(1024));
const HexColor = Schema.String.check(Schema.isPattern(/^#[\da-fA-F]{6}(?:[\da-fA-F]{2})?$/));

export const DirectLiveActivityMode = Schema.Literals(["off", "running", "running_and_waiting"]);
export type DirectLiveActivityMode = typeof DirectLiveActivityMode.Type;

export const DirectLiveActivityPalette = Schema.Struct({
  accent: HexColor,
  info: HexColor,
  success: HexColor,
  warning: HexColor,
  danger: HexColor,
});
export type DirectLiveActivityPalette = typeof DirectLiveActivityPalette.Type;

export const DirectLiveActivityTheme = Schema.Struct({
  mode: Schema.Literals(["light", "dark", "system"]),
  light: DirectLiveActivityPalette,
  dark: DirectLiveActivityPalette,
});
export type DirectLiveActivityTheme = typeof DirectLiveActivityTheme.Type;

export const DirectPushRegistration = Schema.Struct({
  deviceId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  bundleId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  appScheme: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^t3code(?:-dev|-preview)?$/)),
  ),
  apsEnvironment: Schema.Literals(["sandbox", "production"]),
  pushToken: Schema.NullOr(Token),
  activityToken: Schema.NullOr(Token),
  notificationsEnabled: Schema.Boolean,
  liveActivitiesEnabled: Schema.Boolean,
  // Optional so saved records and older apps decode without migration.
  liveActivityMode: Schema.optionalKey(DirectLiveActivityMode),
  liveActivityTheme: Schema.optionalKey(DirectLiveActivityTheme),
  notifyOnCompletion: Schema.optionalKey(Schema.Boolean),
  notifyOnFailure: Schema.optionalKey(Schema.Boolean),
  notifyOnPrChecks: Schema.optionalKey(Schema.Boolean),
  notifyOnHostPressure: Schema.optionalKey(Schema.Boolean),
});
export type DirectPushRegistration = typeof DirectPushRegistration.Type;

export const DirectPushDelivery = Schema.Struct({
  at: IsoDateTime,
  kind: Schema.Literals(["alert", "liveactivity", "background"]),
  /** Apple's HTTP status; 200 is accepted. Null when the request never got an answer from Apple. */
  status: Schema.NullOr(Schema.Int),
  /** Apple's rejection reason (for example BadDeviceToken), or the send error. */
  reason: Schema.NullOr(Schema.String),
});
export type DirectPushDelivery = typeof DirectPushDelivery.Type;

export const DirectWidgetPrSummary = Schema.Struct({
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  state: Schema.Literals(["open", "closed", "merged"]),
  checks: Schema.optionalKey(Schema.Literals(["passing", "failing", "pending"])),
  additions: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  deletions: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type DirectWidgetPrSummary = typeof DirectWidgetPrSummary.Type;

export const DirectWidgetActivityMeta = Schema.Struct({
  startedAt: Schema.optionalKey(IsoDateTime),
  pr: Schema.optionalKey(DirectWidgetPrSummary),
});
export type DirectWidgetActivityMeta = typeof DirectWidgetActivityMeta.Type;

export const DirectHostCulprit = Schema.Struct({
  agent: Schema.String,
  threadId: Schema.optionalKey(ThreadId),
  threadTitle: Schema.optionalKey(Schema.String),
  deepLink: Schema.optionalKey(Schema.String),
  usageLabel: Schema.String,
});
export type DirectHostCulprit = typeof DirectHostCulprit.Type;

export const DirectHostVitals = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  sampledAt: Schema.Int,
  cpuPercent: Schema.NullOr(Schema.Int),
  cpuCount: Schema.optionalKey(Schema.Int),
  memoryUsedPercent: Schema.Int,
  memoryUsedBytes: Schema.optionalKey(Schema.Int),
  memoryTotalBytes: Schema.optionalKey(Schema.Int),
  diskUsedPercent: Schema.NullOr(Schema.Int),
  diskFreeBytes: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  pressure: HostPressureLevel,
  memoryPressure: HostPressureLevel,
  cpuPressure: HostPressureLevel,
  diskPressure: HostPressureLevel,
  ioPressure: HostPressureLevel,
  culprit: Schema.optionalKey(DirectHostCulprit),
});
export type DirectHostVitals = typeof DirectHostVitals.Type;

export const DirectPushStatus = Schema.Struct({
  configured: Schema.Boolean,
  bundleId: Schema.NullOr(Schema.String),
  registered: Schema.Boolean,
  activity: RelayAgentActivityAggregateState,
  // Optional so clients still decode status from servers that predate it.
  lastDelivery: Schema.optionalKey(DirectPushDelivery),
  activityMeta: Schema.optionalKey(Schema.Record(Schema.String, DirectWidgetActivityMeta)),
  runningAgentCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  runningSubagentCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  host: Schema.optionalKey(DirectHostVitals),
});
export type DirectPushStatus = typeof DirectPushStatus.Type;

export const DirectWidgetUpdate = Schema.Struct({
  environmentId: EnvironmentId,
  activity: RelayAgentActivityAggregateState,
  attentionCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  approvalCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  activeProjectCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  runningAgentCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  runningSubagentCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  completedToday: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  readyToReviewCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  openPrCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  passingPrCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  failingPrCount: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  activityMeta: Schema.optionalKey(Schema.Record(Schema.String, DirectWidgetActivityMeta)),
  host: Schema.optionalKey(DirectHostVitals),
});
export type DirectWidgetUpdate = typeof DirectWidgetUpdate.Type;
