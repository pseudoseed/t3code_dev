// A USB phone's part of the device menu (alpha, PseudoCode only): what its owner allows,
// the limits for agents, and what was done on it.
import { useAtomValue } from "@effect/atom-react";
import {
  fetchPhoneActivity,
  parseAgentApps,
  parseAgentMinutes,
  type PhoneActivityDenial,
  phoneActivityLines,
  phonePolicyChange,
  phonePolicyFor,
  type PhonePolicyFields,
} from "@t3tools/client-runtime/device/phone-access";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { useDeviceHubAccess } from "../../state/device";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ThreadDevicePreview } from "./threadDevicePreviews";

export function usePhoneAccessMenu(
  environmentId: EnvironmentId,
  preview: ThreadDevicePreview | null,
): {
  readonly items: ReadonlyArray<AppBarMenuItem>;
  readonly overlay: ReactNode;
  /** The phone takes no taps from here until its owner turns them on. */
  readonly tapsOff: boolean;
} {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "phone access update",
    reportFailure: true,
  });
  const canUpdate = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const [showingActivity, setShowingActivity] = useState(false);
  if (!preview?.phone) return { items: [], overlay: null, tapsOff: false };

  const udid = preview.session.deviceId;
  const policies = config?.settings.phoneDevicePolicies ?? [];
  const policy = phonePolicyFor(policies, udid);
  const save = (patch: PhonePolicyFields) =>
    void updateSettings({
      environmentId,
      input: { patch: phonePolicyChange(udid, patch) },
    });
  return {
    tapsOff: !policy.personInput,
    items: [
      {
        id: "phone-allows",
        title: gt`This phone allows`,
        inline: true,
        items: [
          {
            id: "phone-person",
            title: gt`My taps and typing`,
            selected: policy.personInput,
            disabled: !canUpdate,
            onPress: () => save({ personInput: !policy.personInput }),
          },
          {
            id: "phone-agents",
            title: gt`Agents`,
            selected: policy.agentInput,
            disabled: !canUpdate,
            onPress: () => save({ agentInput: !policy.agentInput }),
          },
        ],
      },
      {
        id: "phone-minutes",
        title: gt`Minutes agents get on this phone`,
        subtitle: policy.agentMinutes === 0 ? gt`No time limit` : String(policy.agentMinutes),
        disabled: !canUpdate,
        onPress: () =>
          Dialog.prompt({
            title: gt`Minutes agents get on this phone`,
            message: gt`0 means no time limit.`,
            initialValue: String(policy.agentMinutes),
            numeric: true,
            confirmText: gt`Save`,
            onConfirm: (typed) => {
              const minutes = parseAgentMinutes(typed);
              if (minutes === null)
                Dialog.alert(gt`Minutes not saved`, gt`Enter a whole number from 0 to 1440.`);
              else save({ agentMinutes: minutes });
            },
          }),
      },
      {
        id: "phone-apps",
        title: gt`Apps agents may see and use`,
        subtitle: policy.agentApps.length === 0 ? gt`Every app` : policy.agentApps.join(", "),
        disabled: !canUpdate,
        onPress: () =>
          Dialog.prompt({
            title: gt`Apps agents may see and use`,
            message: gt`App IDs separated by commas, such as com.apple.calculator. Leave empty to allow every app.`,
            initialValue: policy.agentApps.join(", "),
            confirmText: gt`Save`,
            onConfirm: (typed) => {
              const apps = parseAgentApps(typed);
              if (apps === null) Dialog.alert(gt`Apps not saved`, gt`List 100 apps or fewer.`);
              else save({ agentApps: apps });
            },
          }),
      },
      {
        id: "phone-activity",
        title: gt`Recent activity`,
        disabled: showingActivity,
        onPress: () => setShowingActivity(true),
      },
    ],
    overlay: showingActivity ? (
      <PhoneActivityAlert
        environmentId={environmentId}
        hostId={preview.session.hostId}
        udid={udid}
        onShowing={setShowingActivity}
      />
    ) : null,
  };
}

/** Loads a phone's activity with a ticket of its own, shows it, and asks to be removed. */
function PhoneActivityAlert(props: {
  readonly environmentId: EnvironmentId;
  readonly hostId: string;
  readonly udid: string;
  readonly onShowing: (showing: boolean) => void;
}) {
  const gt = useGT();
  const [viewer] = useState(uuidv4);
  const { access, error } = useDeviceHubAccess(props.environmentId, props.hostId, viewer);
  const { udid, onShowing } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the activity once this viewer's hub ticket arrives
  useEffect(() => {
    const title = gt`Recent activity`;
    const failed = gt`The activity could not be loaded. Check that the phone is still open.`;
    if (error) {
      Dialog.alert(title, failed);
      onShowing(false);
      return;
    }
    if (!access) return;
    let current = true;
    void fetchPhoneActivity(access, udid).then((result) => {
      if (!current) return;
      const lines = result.ok
        ? phoneActivityLines(result.entries, {
            you: gt`You`,
            agent: gt`Agent`,
            refused: (denial: PhoneActivityDenial) =>
              ({
                phone_closed: gt`Refused: the phone was not open`,
                person_input_off: gt`Refused: your taps are off`,
                agent_input_off: gt`Refused: agents are off`,
                agent_time_ended: gt`Refused: the agents' time had ended`,
                outside_allowed_apps: gt`Refused: not one of the allowed apps`,
                person_in_control: gt`Refused: you were using the phone`,
              })[denial],
          })
        : null;
      Dialog.alert(title, lines === null ? failed : lines.join("\n") || gt`Nothing yet.`);
      onShowing(false);
    });
    return () => {
      current = false;
    };
  }, [access, error, udid, gt, onShowing]);
  return null;
}
