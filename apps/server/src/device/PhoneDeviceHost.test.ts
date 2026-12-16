import { DENY_ALL } from "@t3tools/phone-bridge";
import { describe, expect, it } from "vite-plus/test";

import { bridgePolicy } from "./PhoneDeviceHost.ts";

const OPENED_AT = 1_000_000;
const saved = { udid: "00008130-AAAA", personInput: true, agentInput: true, agentMinutes: 30 };

describe("phone policy", () => {
  it("allows nothing for a phone its owner has not set up", () => {
    expect(bridgePolicy(undefined, OPENED_AT)).toEqual(DENY_ALL);
  });

  it("ends agent access the saved number of minutes after the phone was opened", () => {
    expect(bridgePolicy(saved, OPENED_AT)).toEqual({
      personInput: true,
      agentInput: true,
      agentUntil: OPENED_AT + 30 * 60_000,
    });
  });

  it("sets no time limit when the saved limit is zero", () => {
    expect(bridgePolicy({ ...saved, agentMinutes: 0 }, OPENED_AT).agentUntil).toBeNull();
  });
});
