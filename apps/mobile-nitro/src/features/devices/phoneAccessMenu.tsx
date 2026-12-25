// A USB phone's part of the device menu (alpha, PseudoCode only): what its owner allows,
// the limits for agents, and what was done on it. apps/mobile's phoneAccessMenu in this app's menu shape.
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
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { type ReactNode, useEffect, useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { useDeviceHubAccess } from "../../state/device.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { alert, prompt } from "../../ui/uikit.ts";
import type { ThreadDevicePreview } from "./threadDevicePreviews.ts";

let nextActivityViewer = 0;

export function usePhoneAccessMenu(
  environmentId: EnvironmentId,
  preview: ThreadDevicePreview | null,
) {
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canUpdate = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const [showingActivity, setShowingActivity] = useState(false);
  if (!preview?.phone)
    return { items: [], select: () => false, overlay: null as ReactNode, tapsOff: false };

  const udid = preview.session.deviceId;
  const policies = config?.settings.phoneDevicePolicies ?? [];
  const policy = phonePolicyFor(policies, udid);
  const group = m(msg("This phone allows"));
  const save = (patch: PhonePolicyFields) =>
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.updateSettings,
      {
        environmentId,
        input: { patch: phonePolicyChange(udid, patch) },
      },
      { label: "phone access update" },
    );
  const editMinutes = async () => {
    const typed = await prompt({
      title: mNow(msg("Minutes agents get on this phone. 0 means no time limit.")),
      initialValue: String(policy.agentMinutes),
      confirmText: mNow(msg("Save")),
    });
    if (typed === undefined) return;
    const minutes = parseAgentMinutes(typed);
    if (minutes === null)
      alert(mNow(msg("Minutes not saved")), mNow(msg("Enter a whole number from 0 to 1440.")));
    else save({ agentMinutes: minutes });
  };
  const editApps = async () => {
    const typed = await prompt({
      title: mNow(
        msg("App IDs agents may see and use, separated by commas. Leave empty to allow every app."),
      ),
      initialValue: policy.agentApps.join(", "),
      confirmText: mNow(msg("Save")),
    });
    if (typed === undefined) return;
    const apps = parseAgentApps(typed);
    if (apps === null) alert(mNow(msg("Apps not saved")), mNow(msg("List 100 apps or fewer.")));
    else save({ agentApps: apps });
  };
  return {
    /** The phone takes no taps from here until its owner turns them on. */
    tapsOff: !policy.personInput,
    items: [
      {
        id: "phone-person",
        title: m(msg("My taps and typing")),
        group,
        on: policy.personInput,
        disabled: !canUpdate,
      },
      {
        id: "phone-agents",
        title: m(msg("Agents")),
        group,
        on: policy.agentInput,
        disabled: !canUpdate,
      },
      {
        id: "phone-minutes",
        title: m(msg("Minutes agents get on this phone")),
        subtitle: policy.agentMinutes === 0 ? m(msg("No time limit")) : String(policy.agentMinutes),
        group,
        on: false,
        disabled: !canUpdate,
      },
      {
        id: "phone-apps",
        title: m(msg("Apps agents may see and use")),
        subtitle: policy.agentApps.length === 0 ? m(msg("Every app")) : policy.agentApps.join(", "),
        group,
        on: false,
        disabled: !canUpdate,
      },
      {
        id: "phone-activity",
        title: m(msg("Recent activity")),
        group,
        on: false,
        disabled: showingActivity,
      },
    ],
    /** Handles a phone item. False when `id` is not one. */
    select: (id: string) => {
      if (id === "phone-person") save({ personInput: !policy.personInput });
      else if (id === "phone-agents") save({ agentInput: !policy.agentInput });
      else if (id === "phone-minutes") void editMinutes();
      else if (id === "phone-apps") void editApps();
      else if (id === "phone-activity") setShowingActivity(true);
      else return false;
      return true;
    },
    overlay: (showingActivity ? (
      <PhoneActivityAlert
        environmentId={environmentId}
        hostId={preview.session.hostId}
        udid={udid}
        onShowing={setShowingActivity}
      />
    ) : null) as ReactNode,
  };
}

/** Loads a phone's activity with a ticket of its own, shows it, and asks to be removed. */
function PhoneActivityAlert(props: {
  readonly environmentId: EnvironmentId;
  readonly hostId: string;
  readonly udid: string;
  readonly onShowing: (showing: boolean) => void;
}) {
  const [viewer] = useState(() => `nitro-phone-activity-${++nextActivityViewer}`);
  const { access, error } = useDeviceHubAccess(props.environmentId, props.hostId, viewer);
  const { udid, onShowing } = props;
  useEffect(() => {
    const title = mNow(msg("Recent activity"));
    const failed = mNow(
      msg("The activity could not be loaded. Check that the phone is still open."),
    );
    if (error) {
      alert(title, failed);
      onShowing(false);
      return;
    }
    if (!access) return;
    let current = true;
    void fetchPhoneActivity(access, udid).then((result) => {
      if (!current) return;
      const lines = result.ok
        ? phoneActivityLines(result.entries, {
            you: mNow(msg("You")),
            agent: mNow(msg("Agent")),
            refused: (denial: PhoneActivityDenial) =>
              ({
                phone_closed: mNow(msg("Refused: the phone was not open")),
                person_input_off: mNow(msg("Refused: your taps are off")),
                agent_input_off: mNow(msg("Refused: agents are off")),
                agent_time_ended: mNow(msg("Refused: the agents' time had ended")),
                outside_allowed_apps: mNow(msg("Refused: not one of the allowed apps")),
                person_in_control: mNow(msg("Refused: you were using the phone")),
              })[denial],
          })
        : null;
      alert(title, lines === null ? failed : lines.join("\n") || mNow(msg("Nothing yet.")));
      onShowing(false);
    });
    return () => {
      current = false;
    };
  }, [access, error, udid, onShowing]);
  return null;
}
