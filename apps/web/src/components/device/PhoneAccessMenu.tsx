import type { EnvironmentId, PhoneDevicePolicy } from "@t3tools/contracts";
import { T } from "gt-react";
import { MenuCheckboxItem, MenuGroup, MenuGroupLabel, MenuSeparator } from "~/components/ui/menu";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";

const NEW_POLICY = { personInput: false, agentInput: false, agentMinutes: 30 };

/** A USB phone allows nothing until its owner turns these on. Shown in the Device panel's menu. */
export function PhoneAccessMenu(props: { environmentId: EnvironmentId; udid: string }) {
  const policies = useEnvironmentSettings(
    props.environmentId,
    (settings) => settings.phoneDevicePolicies,
  );
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const policy: PhoneDevicePolicy = policies.find((saved) => saved.udid === props.udid) ?? {
    udid: props.udid,
    ...NEW_POLICY,
  };
  const save = (patch: Partial<PhoneDevicePolicy>) =>
    updateSettings({
      phoneDevicePolicies: [
        ...policies.filter((saved) => saved.udid !== props.udid),
        { ...policy, ...patch },
      ],
    });
  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>
          <T>This phone allows</T>
        </MenuGroupLabel>
        <MenuCheckboxItem
          variant="switch"
          checked={policy.personInput}
          onCheckedChange={(checked) => save({ personInput: checked })}
        >
          <T>My taps and typing</T>
        </MenuCheckboxItem>
        <MenuCheckboxItem
          variant="switch"
          checked={policy.agentInput}
          onCheckedChange={(checked) => save({ agentInput: checked })}
        >
          <T>Agents</T>
        </MenuCheckboxItem>
      </MenuGroup>
      <MenuSeparator />
    </>
  );
}
