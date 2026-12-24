import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  DeviceServiceState,
  EasDeviceHostConfig,
  SimlockDeviceHostConfig,
  withPhoneDevicePolicyChange,
} from "./device.ts";
import { secretSettingsFields } from "./settings.ts";
const encodeState = Schema.encodeSync(DeviceServiceState);
const decodeState = Schema.decodeUnknownSync(DeviceServiceState);
// The host summary as clients decoded it before Expo hosts existed.
const decodeOlderState = Schema.decodeUnknownSync(
  Schema.Struct({
    hosts: Schema.Array(
      Schema.Struct({ id: Schema.String, kind: Schema.Literals(["local", "ssh"]) }),
    ),
  }),
);

describe("configured device hosts", () => {
  it("marks the Expo access token as a secret setting", () => {
    expect(secretSettingsFields(EasDeviceHostConfig)).toEqual(["accessToken"]);
    expect(secretSettingsFields(SimlockDeviceHostConfig)).toEqual(["agentToken"]);
  });
});

describe("device state for clients from before Expo hosts", () => {
  const summary = {
    label: "Host",
    platforms: [],
    hubInstalled: true,
    agentDeviceInstalled: true,
  };
  const state = {
    hosts: [
      { ...summary, id: "local", kind: "local" as const },
      { ...summary, id: "eas", kind: "eas" as const },
      { ...summary, id: "pool", kind: "simlock" as const },
    ],
    hostStatus: "ready" as const,
    hostStatuses: {},
    devices: [],
    sessions: [],
    onboardingCompleted: true,
    agentAccessEnabled: true,
    hubBasePath: "/api/device-hub",
    revision: 1,
  };

  it("sends Expo and Simlock hosts where an older client does not look, and reads them back", () => {
    const wire = encodeState(state);
    expect(decodeOlderState(wire).hosts.map((host) => host.id)).toEqual(["local"]);
    expect(decodeState(wire).hosts).toEqual(state.hosts);
  });
});

describe("a change to one USB phone's policy", () => {
  const NOW = 5_000_000;
  const on = {
    udid: "phone-a",
    personInput: true,
    agentInput: true,
    agentMinutes: 30,
    agentApps: [],
    agentSince: 1_000_000,
  };
  const only = (policies: ReturnType<typeof withPhoneDevicePolicyChange>) => policies[0];

  it("leaves a switch alone when another field is saved", () => {
    // A client that still shows Agents on saves new minutes after another client turned Agents off.
    const off = withPhoneDevicePolicyChange([on], { udid: "phone-a", agentInput: false }, NOW);
    const saved = withPhoneDevicePolicyChange(off, { udid: "phone-a", agentMinutes: 10 }, NOW);
    expect(only(saved)).toEqual({
      udid: "phone-a",
      personInput: true,
      agentInput: false,
      agentMinutes: 10,
      agentApps: [],
    });
  });

  it("starts agents' time when the owner turns them on, and at no other change", () => {
    const fresh = withPhoneDevicePolicyChange([], { udid: "phone-b", agentInput: true }, NOW);
    expect(only(fresh)?.agentSince).toBe(NOW);
    const later = withPhoneDevicePolicyChange(
      fresh,
      { udid: "phone-b", agentInput: true, agentMinutes: 5 },
      NOW + 60_000,
    );
    expect(only(later)?.agentSince).toBe(NOW);
  });

  it("keeps other phones as they are", () => {
    const next = withPhoneDevicePolicyChange([on], { udid: "phone-b", personInput: true }, NOW);
    expect(next).toHaveLength(2);
    expect(next.find((policy) => policy.udid === "phone-a")).toEqual(on);
  });
});
