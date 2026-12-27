import { msg } from "gt-react-native";
import type {
  DirectLiveActivityMode,
  DirectLiveActivityTheme,
  DirectPushDelivery,
  DirectPushRegistration,
  DirectPushStatus,
} from "@t3tools/contracts/directPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { requestDirectPush } from "@t3tools/client-runtime/rpc";
import {
  createRuntimeCommand,
  runAtomCommand,
  runInEnvironment,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import Constants from "expo-constants";
import * as Application from "expo-application";
import * as Notifications from "expo-notifications";
import type { LiveActivity, LiveActivityFactory } from "expo-widgets";
import { AppState } from "react-native";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { loadOrCreateAgentAwarenessDeviceId } from "../../persistence/imperative";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import type { MessageResolver } from "../../i18n/messages";
import type { WorkLiveActivityProps } from "../../widgets/pseudocode/WorkLiveActivity";
import { widgetAppScheme } from "../../widgets/pseudocode/widgetAppScheme";

const LIVE_ACTIVITY_WAITING_MAX_AGE_MS = 30 * 60_000;

export interface DirectPushSyncOptions {
  readonly liveActivityMode: DirectLiveActivityMode;
  readonly liveActivityTheme?: DirectLiveActivityTheme;
  readonly notifyOnCompletion: boolean;
  readonly notifyOnFailure: boolean;
  readonly notifyOnPrChecks: boolean;
  readonly notifyOnHostPressure?: boolean;
}

const command = createRuntimeCommand(connectionAtomRuntime, {
  label: "direct-push",
  concurrency: { mode: "serial", key: (input) => input.environmentId },
  execute: (input: {
    environmentId: EnvironmentId;
    request: Parameters<typeof requestDirectPush>[0];
  }) => runInEnvironment(input.environmentId, requestDirectPush(input.request)),
});
async function request(
  environmentId: EnvironmentId,
  input: Parameters<typeof requestDirectPush>[0],
) {
  const result = await runAtomCommand(appAtomRegistry, command, { environmentId, request: input });
  if (result._tag !== "Success") throw squashAtomCommandFailure(result);
  return result.value;
}

const factories = new Map<EnvironmentId, LiveActivityFactory<WorkLiveActivityProps>>();
const listeners = new Map<EnvironmentId, { id: string; remove: () => void }>();
const registrations = new Map<EnvironmentId, DirectPushRegistration>();
const pending = new Map<EnvironmentId, Promise<DirectPushStatus | null>>();
const queuedOptions = new Map<EnvironmentId, DirectPushSyncOptions>();
let devicePushToken: string | null = null;

export function resolveDirectLiveActivityMode(preferences: {
  readonly directLiveActivityMode?: DirectLiveActivityMode;
  readonly directLiveActivitiesEnabled?: boolean;
}): DirectLiveActivityMode {
  if (preferences.directLiveActivityMode) return preferences.directLiveActivityMode;
  return preferences.directLiveActivitiesEnabled === false ? "off" : "running";
}

function shouldShowDirectLiveActivity(
  mode: DirectLiveActivityMode,
  activities: ReadonlyArray<{ readonly phase: string; readonly updatedAt: string }>,
  nowMs: number,
  runningSubagentCount = 0,
): boolean {
  if (mode === "off") return false;
  if (runningSubagentCount > 0) return true;
  if (mode === "running") {
    return activities.some((row) => row.phase === "starting" || row.phase === "running");
  }
  return activities.some(
    (row) =>
      row.phase === "starting" ||
      row.phase === "running" ||
      (row.phase.startsWith("waiting") &&
        nowMs - Date.parse(row.updatedAt) < LIVE_ACTIVITY_WAITING_MAX_AGE_MS),
  );
}

export function rememberDirectPushToken(token: Notifications.DevicePushToken): boolean {
  if (typeof token.data !== "string" || devicePushToken === token.data) return false;
  devicePushToken = token.data;
  return true;
}
async function readDevicePushToken() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Notifications.getDevicePushTokenAsync(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Still waiting for Apple's device token. Check connectivity and reopen the app to retry.",
              ),
            ),
          15_000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function factory(environmentId: EnvironmentId) {
  const existing = factories.get(environmentId);
  if (existing) return existing;
  const [{ createLiveActivity }, { WorkLiveActivity }] = await Promise.all([
    import("expo-widgets"),
    import("../../widgets/pseudocode/WorkLiveActivity"),
  ]);
  const created = createLiveActivity(`DirectAgentActivity:${environmentId}`, WorkLiveActivity);
  factories.set(environmentId, created);
  return created;
}

function dismissEndedSafe(activityFactory: LiveActivityFactory<WorkLiveActivityProps>): void {
  try {
    activityFactory.dismissEnded?.();
  } catch {
    // Older native builds without dismissEnded ignore this cleanly.
  }
}

async function endDirectActivityInstances(environmentId: EnvironmentId): Promise<void> {
  listeners.get(environmentId)?.remove();
  listeners.delete(environmentId);
  const activityFactory = factories.get(environmentId) ?? (await factory(environmentId));
  dismissEndedSafe(activityFactory);
  await Promise.all(activityFactory.getInstances().map((activity) => activity.end("immediate")));
}

/**
 * Cleans up ended cards for every known environment, and immediately ends active cards for
 * environments that are disconnected or when Live Activities are turned off.
 */
export async function cleanupDirectLiveActivities(input: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly connectedIds: ReadonlySet<EnvironmentId>;
  readonly liveActivityMode: DirectLiveActivityMode;
}): Promise<void> {
  const targets = new Set<EnvironmentId>([...factories.keys(), ...input.environmentIds]);
  await Promise.all(
    [...targets].map(async (environmentId) => {
      try {
        if (input.liveActivityMode === "off" || !input.connectedIds.has(environmentId)) {
          await endDirectActivityInstances(environmentId);
          return;
        }
        const activityFactory = factories.get(environmentId);
        if (activityFactory) dismissEndedSafe(activityFactory);
      } catch {
        // Non-fatal if ActivityKit is unavailable.
      }
    }),
  );
}

async function attachToken(
  environmentId: EnvironmentId,
  activity: LiveActivity<WorkLiveActivityProps>,
) {
  const id = activity.getId();
  if (listeners.get(environmentId)?.id !== id) {
    listeners.get(environmentId)?.remove();
    const listener = activity.addPushTokenListener(({ pushToken }) => {
      const previous = registrations.get(environmentId);
      if (!previous) return;
      const registration = { ...previous, activityToken: pushToken };
      registrations.set(environmentId, registration);
      void request(environmentId, { action: "register", registration }).catch(() => {
        console.warn("Could not register the Live Activity token. Reopen the app to retry.");
      });
    });
    listeners.set(environmentId, { id, remove: () => listener.remove() });
  }
  return activity.getPushToken();
}

function normalizeSyncOptions(input: boolean | DirectPushSyncOptions): DirectPushSyncOptions {
  if (typeof input === "boolean") {
    return {
      liveActivityMode: input ? "running" : "off",
      notifyOnCompletion: true,
      notifyOnFailure: true,
      notifyOnPrChecks: true,
      notifyOnHostPressure: true,
    };
  }
  return input;
}

async function runDirectPushSync(
  environmentId: EnvironmentId,
  options: DirectPushSyncOptions,
): Promise<DirectPushStatus | null> {
  const status = await request(environmentId, { action: "status" });
  if (!status?.configured) return status;
  const bundleId = Application.applicationId ?? Constants.expoConfig?.ios?.bundleIdentifier;
  if (bundleId !== status.bundleId)
    throw new Error("The server's APNs bundle ID does not match this app.");
  let apsEnvironment = await Application.getIosPushNotificationServiceEnvironmentAsync();
  if (!apsEnvironment) {
    // Expo reads embedded.mobileprovision, which Apple-distributed installs can omit.
    // Its native release-type API recognizes those device installs as App Store builds.
    const releaseType = await Application.getIosApplicationReleaseTypeAsync();
    if (releaseType === Application.ApplicationReleaseType.APP_STORE) {
      apsEnvironment = "production";
    } else {
      throw new Error(
        releaseType === Application.ApplicationReleaseType.SIMULATOR
          ? "Apple push registration requires a physical iPhone or iPad."
          : "Could not determine this build's Apple push environment. Check its push provisioning profile.",
      );
    }
  }
  const permission = await Notifications.getPermissionsAsync();
  if (!devicePushToken) rememberDirectPushToken(await readDevicePushToken());
  const pushToken = devicePushToken;
  const appScheme = widgetAppScheme();
  const liveActivitiesEnabled = options.liveActivityMode !== "off";
  const registration: DirectPushRegistration = {
    deviceId: await loadOrCreateAgentAwarenessDeviceId(),
    bundleId,
    appScheme,
    apsEnvironment: apsEnvironment === "development" ? "sandbox" : "production",
    pushToken: typeof pushToken === "string" ? pushToken : null,
    activityToken: null,
    notificationsEnabled: permission.granted,
    liveActivitiesEnabled,
    liveActivityMode: options.liveActivityMode,
    ...(options.liveActivityTheme ? { liveActivityTheme: options.liveActivityTheme } : {}),
    notifyOnCompletion: options.notifyOnCompletion,
    notifyOnFailure: options.notifyOnFailure,
    notifyOnPrChecks: options.notifyOnPrChecks,
    notifyOnHostPressure: options.notifyOnHostPressure !== false,
  };
  registrations.set(environmentId, registration);
  let activityFailed = false;
  try {
    const activityFactory = await factory(environmentId);
    dismissEndedSafe(activityFactory);
    const instances = activityFactory.getInstances();
    const nowMs = Date.now();
    const runningSubagentCount = status.runningSubagentCount ?? 0;
    const shouldShow =
      liveActivitiesEnabled &&
      (runningSubagentCount > 0 ||
        (status.activity.activities.length > 0
          ? shouldShowDirectLiveActivity(
              options.liveActivityMode,
              status.activity.activities,
              nowMs,
              runningSubagentCount,
            )
          : status.activity.activeCount > 0));
    const visibleActivities = (
      options.liveActivityMode === "running"
        ? status.activity.activities.filter(
            (row) => row.phase === "starting" || row.phase === "running",
          )
        : status.activity.activities
    ).map((row) => {
      const meta = status.activityMeta?.[row.deepLink];
      return meta
        ? {
            ...row,
            ...(meta.startedAt ? { startedAt: meta.startedAt } : {}),
            ...(meta.pr ? { pr: meta.pr } : {}),
          }
        : row;
    });
    const content: WorkLiveActivityProps = {
      ...status.activity,
      activeCount:
        options.liveActivityMode === "running" && status.activity.activities.length > 0
          ? visibleActivities.length
          : status.activity.activeCount,
      ...(status.runningAgentCount !== undefined
        ? { runningAgentCount: status.runningAgentCount }
        : {}),
      ...(status.runningSubagentCount !== undefined
        ? { runningSubagentCount: status.runningSubagentCount }
        : {}),
      activities: visibleActivities,
      appScheme,
      ...(options.liveActivityTheme ? { theme: options.liveActivityTheme } : {}),
    };
    let activity: LiveActivity<WorkLiveActivityProps> | undefined = instances[0];
    for (const duplicate of instances.slice(1)) await duplicate.end("immediate");
    if (!shouldShow) {
      if (activity) await activity.end("immediate");
      activity = undefined;
      listeners.get(environmentId)?.remove();
      listeners.delete(environmentId);
    } else if (!activity && AppState.currentState === "active") {
      activity = activityFactory.start(content, undefined, new Date(nowMs + 600_000));
    }
    if (activity) {
      const token = await attachToken(environmentId, activity);
      if (token) registrations.set(environmentId, { ...registration, activityToken: token });
      await activity.update(content, new Date(nowMs + 600_000));
    }
  } catch {
    activityFailed = true;
  }
  const registered = await request(environmentId, {
    action: "register",
    registration: registrations.get(environmentId)!,
  });
  if (activityFailed)
    throw new Error(
      "Notifications registered. Live Activities are unavailable; check this app's Live Activities setting in iOS.",
    );
  return registered;
}

export function syncDirectPush(
  environmentId: EnvironmentId,
  input: boolean | DirectPushSyncOptions,
): Promise<DirectPushStatus | null> {
  const options = normalizeSyncOptions(input);
  const existing = pending.get(environmentId);
  if (existing) {
    // Collapse bursts and run the latest settings even if the in-flight sync rejects.
    queuedOptions.set(environmentId, options);
    return existing
      .catch(() => null)
      .then(() => {
        const next = queuedOptions.get(environmentId);
        if (!next) return null;
        queuedOptions.delete(environmentId);
        return syncDirectPush(environmentId, next);
      });
  }
  const operation = runDirectPushSync(environmentId, options).finally(() => {
    if (pending.get(environmentId) === operation) pending.delete(environmentId);
  });
  pending.set(environmentId, operation);
  return operation;
}

export async function disableDirectPush(environmentId: EnvironmentId) {
  queuedOptions.delete(environmentId);
  await pending.get(environmentId)?.catch(() => undefined);
  queuedOptions.delete(environmentId);
  registrations.delete(environmentId);
  try {
    await endDirectActivityInstances(environmentId);
  } finally {
    await request(environmentId, { action: "unregister" });
  }
}

/** Apple's answer to the server's latest send, the one thing that tells a bad token from a quiet agent. */
export function describeDirectPushDelivery(
  delivery: DirectPushDelivery,
  m: MessageResolver,
): string {
  if (delivery.status === 200)
    return m(msg`Last push: delivered ${{ value: formatCompactRelativeTime(delivery.at, m) }} ago`);
  if (delivery.status === null)
    return m(
      msg`Last push: no answer from Apple${{ value: delivery.reason ? ` (${delivery.reason})` : "" }}`,
    );
  return m(
    msg`Last push: rejected by Apple (${{ value: delivery.reason ?? `HTTP ${delivery.status}` }})`,
  );
}
