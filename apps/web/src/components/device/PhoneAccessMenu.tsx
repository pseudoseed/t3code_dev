import type { EnvironmentId, PhoneDevicePolicy } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
} from "~/components/ui/menu";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "~/components/ui/number-field";
import { Textarea } from "~/components/ui/textarea";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";

const MAX_AGENT_MINUTES = 1440;
const MAX_AGENT_APPS = 100;

/** A USB phone allows nothing until its owner turns these on. */
function usePhonePolicy(environmentId: EnvironmentId, udid: string) {
  const policies = useEnvironmentSettings(
    environmentId,
    (settings) => settings.phoneDevicePolicies,
  );
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const policy: PhoneDevicePolicy = policies.find((saved) => saved.udid === udid) ?? {
    udid,
    personInput: false,
    agentInput: false,
    agentMinutes: 30,
    agentApps: [],
  };
  const save = (patch: Partial<PhoneDevicePolicy>) =>
    updateSettings({
      phoneDevicePolicies: [
        ...policies.filter((saved) => saved.udid !== udid),
        { ...policy, ...patch },
      ],
    });
  return { policy, save };
}

/** The phone's part of the Device panel's menu. */
export function PhoneAccessMenu(props: {
  environmentId: EnvironmentId;
  udid: string;
  onEditLimits: () => void;
}) {
  const { policy, save } = usePhonePolicy(props.environmentId, props.udid);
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
        <MenuItem onClick={props.onEditLimits}>
          <SlidersHorizontal />
          <T>Agent limits</T>
        </MenuItem>
      </MenuGroup>
      <MenuSeparator />
    </>
  );
}

export function PhoneAgentLimitsDialog(props: {
  environmentId: EnvironmentId;
  udid: string;
  onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const { policy, save } = usePhonePolicy(props.environmentId, props.udid);
  const [minutes, setMinutes] = useState<number | null>(policy.agentMinutes);
  const [apps, setApps] = useState(policy.agentApps.join("\n"));
  const appList = [
    ...new Set(
      apps
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  const tooManyApps = appList.length > MAX_AGENT_APPS;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (minutes === null || tooManyApps) return;
            save({ agentMinutes: minutes, agentApps: appList });
            props.onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Agent limits</T>
            </DialogTitle>
            <DialogDescription>
              <T>These apply to this phone whenever agents are allowed to use it.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <NumberField
                id={`${id}-minutes`}
                min={0}
                max={MAX_AGENT_MINUTES}
                step={1}
                value={minutes}
                onValueChange={setMinutes}
              >
                <Label htmlFor={`${id}-minutes`}>
                  <T>Minutes agents get after the phone is opened</T>
                </Label>
                <NumberFieldGroup>
                  <NumberFieldDecrement aria-label={gt`Fewer minutes`} />
                  <NumberFieldInput required />
                  <NumberFieldIncrement aria-label={gt`More minutes`} />
                </NumberFieldGroup>
                <p className="text-xs text-muted-foreground">
                  <T>0 means no time limit.</T>
                </p>
              </NumberField>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-apps`}>
                  <T>Apps agents may see and use</T>
                </Label>
                <Textarea
                  id={`${id}-apps`}
                  rows={4}
                  spellCheck={false}
                  autoCapitalize="off"
                  placeholder="com.apple.calculator"
                  aria-invalid={tooManyApps}
                  value={apps}
                  onChange={(event) => setApps(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {tooManyApps ? (
                    <T>List 100 apps or fewer.</T>
                  ) : (
                    <T>
                      One app ID per line. Leave empty to allow every app. With a list, agents get
                      no picture and no taps while any other app is in front.
                    </T>
                  )}
                </p>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit">
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
