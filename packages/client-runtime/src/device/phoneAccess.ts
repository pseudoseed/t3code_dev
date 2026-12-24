// oxlint-disable effecttsgo/global-fetch -- This client transport runs without an Effect runtime, like the screenshot.
// What a USB phone's owner allows, and what was done on it (alpha, PseudoCode only).
// Every client's phone menu reads and saves through here.
import {
  defaultPhoneDevicePolicy,
  PhoneActivity,
  type PhoneDevicePolicy,
  type PhoneDevicePolicyChange,
} from "@t3tools/contracts/device";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { type DeviceHubAccess, withDeviceHubQuery } from "./hubAccess.ts";

export const MAX_AGENT_MINUTES = 1440;
const MAX_AGENT_APPS = 100;
const ACTIVITY_LINES = 30;

/** A phone's saved policy. A phone its owner has not set up allows nothing. */
export const phonePolicyFor = (
  policies: ReadonlyArray<PhoneDevicePolicy>,
  udid: string,
): PhoneDevicePolicy =>
  policies.find((saved) => saved.udid === udid) ?? defaultPhoneDevicePolicy(udid);

/** The parts of a phone's policy its owner can change. */
export type PhonePolicyFields = Omit<PhoneDevicePolicyChange, "udid">;

/**
 * The settings patch that changes one phone's policy. Only the named fields are sent, and the
 * server merges them into the policy it has, so a client that has not caught up cannot undo
 * a switch another client just changed.
 */
export const phonePolicyChange = (
  udid: string,
  change: PhonePolicyFields,
): { readonly setPhoneDevicePolicy: PhoneDevicePolicyChange } => ({
  setPhoneDevicePolicy: { udid, ...change },
});

/** App IDs a person typed, one per line or separated by commas. Null when there are too many. */
export const parseAgentApps = (text: string): ReadonlyArray<string> | null => {
  const apps = [
    ...new Set(
      text
        .split(/[\n,]/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  return apps.length > MAX_AGENT_APPS ? null : apps;
};

/** Whole minutes a person typed. Null when it is not a number the limit accepts. */
export const parseAgentMinutes = (text: string): number | null => {
  const typed = text.trim();
  const minutes = Number(typed);
  return typed !== "" && Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_AGENT_MINUTES
    ? minutes
    : null;
};

export type PhoneActivityEntry = PhoneActivity["entries"][number];
export type PhoneActivityDenial = NonNullable<PhoneActivityEntry["denied"]>;

const decodeActivity = Schema.decodeUnknownOption(PhoneActivity);

export type PhoneActivityResult =
  | { readonly ok: true; readonly entries: ReadonlyArray<PhoneActivityEntry> }
  | { readonly ok: false; readonly unauthorized: boolean };

/** The latest things done on a phone, newest first. A tap and a key are one entry each. */
export const fetchPhoneActivity = (
  access: DeviceHubAccess,
  udid: string,
): Promise<PhoneActivityResult> =>
  fetch(
    withDeviceHubQuery(
      `${access.httpBase}/vendor/serve-sim/helper/${encodeURIComponent(udid)}/activity`,
      access,
    ),
    { credentials: access.credentials ? "include" : "omit" },
  )
    .then(async (response): Promise<PhoneActivityResult> => {
      if (!response.ok) return { ok: false, unauthorized: response.status === 401 };
      const activity = decodeActivity(await response.json());
      return activity._tag === "Some"
        ? {
            ok: true,
            // A tap is logged as a begin and an end, a key as a down and an up.
            entries: activity.value.entries.filter(
              (entry) => entry.denied !== undefined || !/^(touch end|key up)/.test(entry.action),
            ),
          }
        : { ok: false, unauthorized: false };
    })
    .catch((): PhoneActivityResult => ({ ok: false, unauthorized: false }));

/** Activity as plain lines, for clients that show it in an alert. */
export const phoneActivityLines = (
  entries: ReadonlyArray<PhoneActivityEntry>,
  text: {
    readonly you: string;
    readonly agent: string;
    readonly refused: (denial: PhoneActivityDenial) => string;
  },
  locale?: string,
): ReadonlyArray<string> =>
  entries
    .slice(0, ACTIVITY_LINES)
    .map(
      (entry) =>
        `${DateTime.formatLocal(DateTime.makeUnsafe(entry.at), { locale, timeStyle: "medium" })}  ${entry.actor === "agent" ? text.agent : text.you}  ${entry.action}${entry.denied ? `\n    ${text.refused(entry.denied)}` : ""}`,
    );
