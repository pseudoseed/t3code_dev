import { useAtomMount } from "@effect/atom-react";
import type { DevicePlatform, DeviceSummary } from "@t3tools/contracts/device";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SheetPane } from "../../components/ui/SheetPane";
import { deviceEnvironment, deviceListProbeAtom, noDeviceListProbeAtom } from "../../state/device";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadDevicePreviews } from "./threadDevicePreviews";

const devicePreviewKey = (device: { readonly hostId: string; readonly deviceId: string }) =>
  JSON.stringify([device.hostId, device.deviceId]);

/** The thread's devices beside the chat: its running previews, and the host's devices to boot. */
export function ThreadDevicesPane(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly supportEnabled: boolean;
  readonly onOpenPreview: (deviceKey: string) => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const state = useEnvironmentQuery(
    deviceEnvironment.state({ environmentId: props.environmentId, input: {} }),
  );
  const data = state.data;
  const ready =
    props.supportEnabled &&
    data !== null &&
    data.onboardingCompleted &&
    data.hostStatus !== "disabled";
  useAtomMount(ready ? deviceListProbeAtom(props.environmentId) : noDeviceListProbeAtom);
  const list = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const open = useAtomCommand(deviceEnvironment.open, { reportFailure: false });
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const openDevice = async (device: DeviceSummary) => {
    if (opening !== null) return;
    const key = devicePreviewKey({ hostId: device.hostId, deviceId: device.id });
    setOpening(key);
    setOpenError(null);
    const result = await open({
      environmentId: props.environmentId,
      input: {
        threadId: props.threadId,
        hostId: device.hostId,
        deviceId: device.id,
        platform: device.platform,
      },
    }).finally(() => setOpening(null));
    if (result._tag === "Failure") {
      setOpenError(String(Cause.squash(result.cause)));
      return;
    }
    props.onOpenPreview(devicePreviewKey(result.value));
  };

  const previews = threadDevicePreviews(data, props.threadId);
  const groups = data === null ? [] : groupDevices(data.devices);
  const notice = !props.supportEnabled
    ? gt`Device support is off. Turn it on in Settings, Devices, on desktop.`
    : data === null
      ? state.error
      : !data.onboardingCompleted || data.hostStatus === "disabled"
        ? gt`Set up device support in Settings, Devices, on desktop.`
        : data.hostStatus === "failed"
          ? (data.hostStatusDetail ?? gt`The device hub failed to start.`)
          : null;
  const loading =
    props.supportEnabled &&
    notice === null &&
    (data === null || data.hostStatus === "installing" || data.hostStatus === "starting");

  return (
    <SheetPane surface="screen">
      <AppBar
        title={gt`Devices`}
        onBack={props.onBack}
        actions={
          ready
            ? [
                {
                  accessibilityLabel: gt`Refresh devices`,
                  icon: "arrow.clockwise",
                  onPress: () => void list({ environmentId: props.environmentId, input: {} }),
                },
              ]
            : []
        }
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-1 px-3 py-2"
      >
        {notice !== null ? (
          <Text className="px-3 pt-6 text-center text-sm text-foreground-muted">{notice}</Text>
        ) : null}
        {loading ? (
          <View className="items-center pt-6">
            <AppActivityIndicator />
          </View>
        ) : null}
        {openError !== null ? (
          <Text className="px-3 py-2 text-sm text-danger-foreground">{openError}</Text>
        ) : null}
        {previews.length > 0 ? (
          <SectionTitle>
            <T>Running in this thread</T>
          </SectionTitle>
        ) : null}
        {previews.map((preview) => (
          <DeviceRow
            key={preview.key}
            title={preview.name}
            detail={preview.description}
            accessibilityLabel={gt`Show ${{ device: preview.name }}`}
            onPress={() => props.onOpenPreview(preview.key)}
          />
        ))}
        {groups.map((group) => (
          <View key={group.platform} className="gap-1">
            <SectionTitle>{group.platform === "ios" ? gt`iOS` : gt`Android`}</SectionTitle>
            {group.devices.map((device) => {
              const key = devicePreviewKey({ hostId: device.hostId, deviceId: device.id });
              return (
                <DeviceRow
                  key={key}
                  title={device.name}
                  detail={[device.version, device.booted ? gt`Booted` : null]
                    .filter(Boolean)
                    .join(" · ")}
                  accessibilityLabel={gt`Open ${{ device: device.name }}`}
                  loading={opening === key}
                  disabled={opening !== null}
                  onPress={() => void openDevice(device)}
                />
              );
            })}
          </View>
        ))}
        {ready && !loading && groups.length === 0 && previews.length === 0 ? (
          <View className="items-center gap-3 pt-6">
            <Text className="text-center text-sm text-foreground-muted">
              <T>No simulators or emulators found</T>
            </Text>
            <Button
              label={gt`Refresh`}
              tone="secondary"
              size="compact"
              onPress={() => void list({ environmentId: props.environmentId, input: {} })}
            />
          </View>
        ) : null}
      </ScrollView>
    </SheetPane>
  );
}

function SectionTitle(props: { readonly children: React.ReactNode }) {
  return (
    <Text className="px-3 pt-3 pb-1 text-xs font-medium text-foreground-muted uppercase">
      {props.children}
    </Text>
  );
}

function DeviceRow(props: {
  readonly title: string;
  readonly detail: string;
  readonly accessibilityLabel: string;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled === true, busy: props.loading === true }}
      disabled={props.disabled}
      className="min-h-11 flex-row items-center gap-2.5 rounded-xl px-3 py-2 active:bg-subtle"
      onPress={props.onPress}
    >
      <SymbolView name="iphone" size={14} tintColorClassName="accent-foreground-muted" />
      <View className="flex-1">
        <Text className="text-sm text-foreground" numberOfLines={1}>
          {props.title}
        </Text>
        {props.detail.length > 0 ? (
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {props.detail}
          </Text>
        ) : null}
      </View>
      {props.loading ? <AppActivityIndicator /> : null}
    </Pressable>
  );
}

function groupDevices(devices: ReadonlyArray<DeviceSummary>) {
  return (["ios", "android"] as const satisfies ReadonlyArray<DevicePlatform>)
    .map((platform) => ({
      platform,
      devices: devices
        .filter((device) => device.platform === platform)
        .sort((a, b) => Number(b.booted) - Number(a.booted) || a.name.localeCompare(b.name)),
    }))
    .filter((group) => group.devices.length > 0);
}
