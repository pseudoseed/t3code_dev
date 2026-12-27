import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import { useGT } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";
import * as Notifications from "expo-notifications";
import type { DirectPushDelivery } from "@t3tools/contracts/directPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEnvironments } from "../../state/environments";
import { useThreadShells } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { supportsDirectPush } from "./capabilities";
import {
  cleanupDirectLiveActivities,
  disableDirectPush,
  rememberDirectPushToken,
  resolveDirectLiveActivityMode,
  syncDirectPush,
} from "./directRegistration";
import { createLiveActivityTheme } from "../../widgets/widgetTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  endLocalLiveActivities,
  updateAgentAwarenessRegistrationPreferences,
} from "./remoteRegistration";
import { runtime } from "../../lib/runtime";

export const directPushStatusAtom = Atom.make<ReadonlyMap<EnvironmentId, string>>(new Map());
function setStatus(id: EnvironmentId, status: string) {
  appAtomRegistry.set(
    directPushStatusAtom,
    new Map(appAtomRegistry.get(directPushStatusAtom)).set(id, status),
  );
}
export const directPushDeliveryAtom = Atom.make<ReadonlyMap<EnvironmentId, DirectPushDelivery>>(
  new Map(),
);
function setDelivery(id: EnvironmentId, delivery: DirectPushDelivery | undefined) {
  const next = new Map(appAtomRegistry.get(directPushDeliveryAtom));
  if (delivery) next.set(id, delivery);
  else next.delete(id);
  appAtomRegistry.set(directPushDeliveryAtom, next);
}

function Coordinator() {
  const gt = useGT();
  const {
    themeMode,
    themeIds,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const threads = useThreadShells();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const [refresh, setRefresh] = useState(0);
  const loaded = AsyncResult.isSuccess(preferences);
  const liveActivityTheme = appearanceReady
    ? createLiveActivityTheme(themeMode, themeVariablesByAppearance, themeIds)
    : undefined;
  const liveActivityThemeKey = liveActivityTheme ? JSON.stringify(liveActivityTheme) : "";
  const enabled = loaded && preferences.value.directPushEnabled === true;
  const liveActivityMode = loaded ? resolveDirectLiveActivityMode(preferences.value) : "off";
  const onlyWhenNeeded = loaded && preferences.value.notificationsOnlyWhenNeeded === true;
  const notifyOnPrChecks = loaded && preferences.value.directNotifyOnPrChecks !== false;
  const notifyOnHostPressure = loaded && preferences.value.directNotifyOnHostPressure !== false;
  const chosen = loaded && preferences.value.directPushEnabled !== undefined;
  // Work on all environments, without transcript subscriptions or timestamp-only refreshes.
  const connectionKey = JSON.stringify(
    environments.map((entry) => [entry.environmentId, entry.connection.phase]),
  );
  const activityKey = JSON.stringify(
    threads.map((thread) => [
      thread.environmentId,
      thread.id,
      thread.archivedAt,
      thread.hasPendingApprovals,
      thread.hasPendingUserInput,
      thread.runtime?.status,
      thread.runtime?.activeRunId,
      thread.latestRun?.status,
      thread.runningSubagentCount ?? 0,
      thread.title,
    ]),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for app foregrounding and push token rotation
  useEffect(() => {
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") setRefresh((n) => n + 1);
    });
    const tokens = Notifications.addPushTokenListener((token) => {
      if (rememberDirectPushToken(token)) setRefresh((n) => n + 1);
    });
    return () => {
      app.remove();
      tokens.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps native Live Activities and the server's preference in step with the direct push setting
  useEffect(() => {
    if (!chosen) return;
    if (enabled) endLocalLiveActivities("Could not close the Cloud Connect Live Activity.");
    void runtime
      .runPromise(updateAgentAwarenessRegistrationPreferences({ directPushEnabled: enabled }))
      .catch(() => {
        console.warn("Could not update Cloud Connect notification preferences.");
      });
  }, [enabled, chosen]);

  const disableConnected = useEffectEvent(() => {
    void cleanupDirectLiveActivities({
      environmentIds: environments.map((environment) => environment.environmentId),
      connectedIds: new Set(),
      liveActivityMode: "off",
    });
    for (const environment of environments) {
      if (environment.connection.phase === "connected") {
        void disableDirectPush(environment.environmentId)
          .then(() => setStatus(environment.environmentId, gt`Disabled`))
          .catch(() =>
            setStatus(
              environment.environmentId,
              gt`Could not disable delivery. Reconnect to retry.`,
            ),
          );
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns direct push off on each server as it connects, backgrounded or not
  useEffect(() => {
    if (!chosen || enabled) return;
    disableConnected();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- connection changes and app foregrounding repeat the disable
  }, [connectionKey, chosen, enabled, refresh]);

  const registerConnected = useEffectEvent((isCancelled: () => boolean, _trigger: string) => {
    const connectedIds = new Set(
      environments
        .filter((environment) => environment.connection.phase === "connected")
        .map((environment) => environment.environmentId),
    );
    void cleanupDirectLiveActivities({
      environmentIds: environments.map((environment) => environment.environmentId),
      connectedIds,
      liveActivityMode,
    });
    const alertKinds = resolveThreadAlertKinds(onlyWhenNeeded);
    for (const environment of environments) {
      if (environment.connection.phase !== "connected") continue;
      const id = environment.environmentId;
      setStatus(id, gt`Registering…`);
      void syncDirectPush(id, {
        liveActivityMode,
        ...(liveActivityTheme ? { liveActivityTheme } : {}),
        notifyOnCompletion: alertKinds.notifyOnCompletion,
        notifyOnFailure: alertKinds.notifyOnFailure,
        notifyOnPrChecks,
        notifyOnHostPressure,
      })
        .then((status) => {
          if (isCancelled()) return;
          setDelivery(id, status?.lastDelivery);
          setStatus(
            id,
            status?.registered
              ? gt`Registered with Apple notification delivery`
              : gt`APNs setup needed on this server`,
          );
        })
        .catch((error: unknown) => {
          if (!isCancelled())
            setStatus(
              id,
              error instanceof Error ? error.message : gt`Registration failed. Reconnect to retry.`,
            );
        });
    }
  });
  const syncTrigger = `${connectionKey}\n${activityKey}\n${liveActivityMode}\n${liveActivityThemeKey}\n${onlyWhenNeeded}\n${notifyOnPrChecks}\n${notifyOnHostPressure}\n${refresh}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers each connected server for direct push, coalescing bursts of shell updates
  useEffect(() => {
    if (!loaded || !enabled) return;
    let cancelled = false;
    const timer = setTimeout(() => registerConnected(() => cancelled, syncTrigger), 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, loaded, syncTrigger]);
  return null;
}
export function DirectPushCoordinator() {
  return supportsDirectPush() ? <Coordinator /> : null;
}
