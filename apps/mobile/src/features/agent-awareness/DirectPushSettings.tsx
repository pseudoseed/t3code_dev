import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Alert, Linking, View } from "react-native";
import type { DirectLiveActivityMode } from "@t3tools/contracts/directPush";
import { AppText as Text } from "../../components/ui/AppText";
import { runtime } from "../../lib/runtime";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironments } from "../../state/environments";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSelectRow } from "../settings/components/SettingsSelectRow";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { directPushDeliveryAtom, directPushStatusAtom } from "./DirectPushCoordinator";
import { describeDirectPushDelivery, resolveDirectLiveActivityMode } from "./directRegistration";
import { supportsDirectPush } from "./capabilities";
import { requestAgentNotificationPermission } from "./notificationPermissions";

export function DirectPushSettings() {
  const gt = useGT();
  const messages = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const statuses = useAtomValue(directPushStatusAtom);
  const deliveries = useAtomValue(directPushDeliveryAtom);
  const { environments } = useEnvironments();
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  if (!supportsDirectPush()) return null;
  const loaded = AsyncResult.isSuccess(preferences);
  const enabled = loaded && preferences.value.directPushEnabled === true;
  const onlyWhenNeeded = loaded && preferences.value.notificationsOnlyWhenNeeded === true;
  const notifyOnPrChecks = loaded && preferences.value.directNotifyOnPrChecks !== false;
  const notifyOnHostPressure = loaded && preferences.value.directNotifyOnHostPressure !== false;
  const liveActivityMode = loaded ? resolveDirectLiveActivityMode(preferences.value) : "off";

  const liveActivityLabel =
    liveActivityMode === "off"
      ? gt`Off`
      : liveActivityMode === "running_and_waiting"
        ? gt`Active and waiting`
        : gt`Active runs`;

  return (
    <SettingsSection title={gt`Apple notifications from my servers`}>
      <SettingsSwitchRow
        icon="bell.badge"
        label={gt`Use my servers`}
        value={pendingEnabled ?? enabled}
        disabled={!loaded || pendingEnabled !== null}
        subtitle={gt`Receive completion summaries, PR updates, and attention alerts directly from your servers.`}
        onValueChange={(value) => {
          setPendingEnabled(value);
          void (async () => {
            if (value) {
              const permission = await runtime.runPromise(requestAgentNotificationPermission);
              if (permission.type === "denied") {
                Alert.alert(
                  gt`Notification permission needed`,
                  gt`Allow notifications in iOS Settings to hear alerts. Live Activities can still be enabled separately.`,
                  [
                    { text: gt`Cancel`, style: "cancel" },
                    { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
                  ],
                );
              }
            }
            const result = await save({ directPushEnabled: value });
            if (result._tag === "Failure") {
              Alert.alert(gt`Could not save notification settings`, gt`Try again.`);
            }
          })()
            .catch(() =>
              Alert.alert(
                gt`Could not enable notifications`,
                gt`Check notification access in iOS Settings.`,
              ),
            )
            .finally(() => setPendingEnabled(null));
        }}
      />
      {enabled ? (
        <>
          <SettingsSwitchRow
            icon="person.badge.clock"
            label={gt`Only when a thread needs you`}
            subtitle={gt`Approvals, questions and failures. Finished turns stay quiet.`}
            value={onlyWhenNeeded}
            disabled={!loaded}
            onValueChange={(value) => void save({ notificationsOnlyWhenNeeded: value })}
          />
          <SettingsSwitchRow
            icon="checkmark.circle"
            label={gt`PR checks & merges`}
            subtitle={gt`Quiet updates when checks pass or a PR merges, and alerts when checks fail.`}
            value={notifyOnPrChecks}
            disabled={!loaded}
            onValueChange={(value) => void save({ directNotifyOnPrChecks: value })}
          />
          <SettingsSwitchRow
            icon="exclamationmark.triangle"
            label={gt`Machine overload`}
            subtitle={gt`Alert when a connected server hits high memory, CPU, or low disk space.`}
            value={notifyOnHostPressure}
            disabled={!loaded}
            onValueChange={(value) => void save({ directNotifyOnHostPressure: value })}
          />
          <SettingsSelectRow
            borderTop
            icon="bolt.horizontal.circle"
            label={gt`Live Activities`}
            value={liveActivityLabel}
            actions={[
              {
                id: "off",
                title: gt`Off`,
                state: liveActivityMode === "off" ? "on" : "off",
              },
              {
                id: "running",
                title: gt`Active runs`,
                subtitle: gt`Show only while a run is working and dismiss when it ends.`,
                state: liveActivityMode === "running" ? "on" : "off",
              },
              {
                id: "running_and_waiting",
                title: gt`Active and waiting`,
                subtitle: gt`Also keep recent approval and input requests for up to 30 minutes.`,
                state: liveActivityMode === "running_and_waiting" ? "on" : "off",
              },
            ]}
            onSelect={(id) => {
              const mode = id as DirectLiveActivityMode;
              void save({
                directLiveActivityMode: mode,
                directLiveActivitiesEnabled: mode !== "off",
              });
            }}
          />
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            {environments.map((environment) => {
              const delivery = deliveries.get(environment.environmentId);
              return (
                <View key={environment.environmentId} className="gap-0.5">
                  <Text className="text-sm text-foreground-muted">
                    {environment.label}:{" "}
                    {statuses.get(environment.environmentId) ?? gt`Connect to register this device`}
                  </Text>
                  {delivery ? (
                    <Text className="text-sm text-foreground-muted">
                      {describeDirectPushDelivery(delivery, messages)}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
        </>
      ) : null}
    </SettingsSection>
  );
}
