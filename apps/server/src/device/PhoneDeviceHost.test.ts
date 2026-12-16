import { DENY_ALL } from "@t3tools/phone-bridge";
import { describe, expect, it } from "vite-plus/test";

import { bridgePolicy, certificateTeamId } from "./PhoneDeviceHost.ts";

const OPENED_AT = 1_000_000;
const saved = {
  udid: "00008130-AAAA",
  personInput: true,
  agentInput: true,
  agentMinutes: 30,
  agentApps: ["com.example.notes"],
};

describe("phone policy", () => {
  it("allows nothing for a phone its owner has not set up", () => {
    expect(bridgePolicy(undefined, OPENED_AT)).toEqual(DENY_ALL);
  });

  it("ends agent access the saved number of minutes after the phone was opened", () => {
    expect(bridgePolicy(saved, OPENED_AT)).toEqual({
      personInput: true,
      agentInput: true,
      agentUntil: OPENED_AT + 30 * 60_000,
      agentApps: ["com.example.notes"],
    });
  });

  it("reads the team id out of an Apple Development certificate's subject", () => {
    const subject = [
      "subject=",
      "    userId                    = ABCDE12345",
      "    commonName                = Apple Development: A Person (ABCDE12345)",
      "    organizationalUnitName    = TEAM123456",
      "    organizationName          = A Person",
    ].join("\n");
    expect(certificateTeamId(subject)).toBe("TEAM123456");
    expect(certificateTeamId("unable to load certificate")).toBeNull();
  });

  it("sets no time limit when the saved limit is zero", () => {
    expect(bridgePolicy({ ...saved, agentMinutes: 0 }, OPENED_AT).agentUntil).toBeNull();
  });
});
