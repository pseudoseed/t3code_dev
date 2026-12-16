import {
  type DeviceHubAccess,
  withDeviceHubQuery,
} from "@t3tools/client-runtime/state/deviceHubAccess";
import { type EnvironmentId, PhoneActivity, type PhoneDevicePolicy } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { History, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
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
import { useFormattingLocale } from "~/i18n/I18nProvider";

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
function PhoneAccessMenu(props: {
  environmentId: EnvironmentId;
  udid: string;
  onEditLimits: () => void;
  onShowActivity: () => void;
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
        <MenuItem onClick={props.onShowActivity}>
          <History />
          <T>Recent activity</T>
        </MenuItem>
      </MenuGroup>
      <MenuSeparator />
    </>
  );
}

function PhoneAgentLimitsDialog(props: {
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

type ActivityState = PhoneActivity | "loading" | "failed";

const decodeActivity = Schema.decodeUnknownOption(PhoneActivity);

const fetchPhoneActivity = (access: DeviceHubAccess, udid: string): Promise<ActivityState> =>
  fetch(
    withDeviceHubQuery(
      `${access.httpBase}/vendor/serve-sim/helper/${encodeURIComponent(udid)}/activity`,
      access,
    ),
    { credentials: access.credentials ? "include" : "omit" },
  )
    .then((response) => (response.ok ? response.json() : null))
    .then((body: unknown) => {
      const activity = decodeActivity(body);
      return activity._tag === "Some" ? activity.value : "failed";
    })
    .catch(() => "failed" as const);

/** The phone's menu entries and the dialogs they open, which outlive the menu. */
export function usePhoneDialogs(
  environmentId: EnvironmentId,
  udid: string,
  access: DeviceHubAccess | null,
): { menu: ReactNode; dialogs: ReactNode } {
  const [open, setOpen] = useState<"limits" | "activity" | null>(null);
  const [activity, setActivity] = useState<ActivityState>("loading");
  const loadActivity = () => {
    setActivity("loading");
    if (access) void fetchPhoneActivity(access, udid).then(setActivity);
    else setActivity("failed");
  };
  return {
    menu: (
      <PhoneAccessMenu
        environmentId={environmentId}
        udid={udid}
        onEditLimits={() => setOpen("limits")}
        onShowActivity={() => {
          setOpen("activity");
          loadActivity();
        }}
      />
    ),
    dialogs:
      open === "limits" ? (
        <PhoneAgentLimitsDialog
          environmentId={environmentId}
          udid={udid}
          onClose={() => setOpen(null)}
        />
      ) : open === "activity" ? (
        <PhoneActivityDialog
          activity={activity}
          onRefresh={loadActivity}
          onClose={() => setOpen(null)}
        />
      ) : null,
  };
}

function PhoneActivityDialog(props: {
  activity: ActivityState;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const refusals: Record<NonNullable<PhoneActivity["entries"][number]["denied"]>, string> = {
    phone_closed: gt`Refused: the phone was not open`,
    person_input_off: gt`Refused: your taps are off`,
    agent_input_off: gt`Refused: agents are off`,
    agent_time_ended: gt`Refused: the agents' time had ended`,
    outside_allowed_apps: gt`Refused: not one of the allowed apps`,
    person_in_control: gt`Refused: you were using the phone`,
  };
  // A tap is logged as a begin and an end, a key as a down and an up; one line each is enough.
  const entries =
    typeof props.activity === "string"
      ? []
      : props.activity.entries.filter(
          (entry) => entry.denied !== undefined || !/^(touch end|key up)/.test(entry.action),
        );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Recent activity</T>
          </DialogTitle>
          <DialogDescription>
            <T>The latest things you and agents did on this phone, newest first.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {props.activity === "loading" ? (
            <p className="text-sm text-muted-foreground">
              <T>Loading…</T>
            </p>
          ) : props.activity === "failed" ? (
            <p role="alert" className="text-sm text-destructive">
              <T>The activity could not be loaded. Check that the phone is still open.</T>
            </p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>Nothing yet.</T>
            </p>
          ) : (
            <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto text-xs">
              {entries.map((entry) => (
                <li key={entry.id} className="flex items-baseline gap-2">
                  <span className="w-20 shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
                    {new Date(entry.at).toLocaleTimeString(locale)}
                  </span>
                  <span className="w-12 shrink-0 font-medium">
                    {entry.actor === "agent" ? <T>Agent</T> : <T>You</T>}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    <span className="font-mono">{entry.action}</span>
                    {entry.denied ? (
                      <span className="block text-destructive">{refusals[entry.denied]}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onRefresh}>
            <T>Refresh</T>
          </Button>
          <Button type="button" onClick={props.onClose}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
