import { DENY_ALL } from "@t3tools/phone-bridge";
import { it as effectIt } from "@effect/vitest";
import { describe, expect, it } from "vite-plus/test";

import * as Effect from "effect/Effect";

import { bridgePolicy, certificateTeamId, readFrontScreen } from "./PhoneDeviceHost.ts";

const TURNED_ON_AT = 1_000_000;
const saved = {
  udid: "00008130-AAAA",
  personInput: true,
  agentInput: true,
  agentMinutes: 30,
  agentApps: ["com.example.notes"],
  agentSince: TURNED_ON_AT,
};

describe("phone policy", () => {
  it("allows nothing for a phone its owner has not set up", () => {
    expect(bridgePolicy(undefined)).toEqual(DENY_ALL);
  });

  it("ends agent access the saved number of minutes after the owner turned agents on", () => {
    expect(bridgePolicy(saved)).toEqual({
      personInput: true,
      agentInput: true,
      agentUntil: TURNED_ON_AT + 30 * 60_000,
      agentApps: ["com.example.notes"],
    });
  });

  it("gives agents no time when the policy never recorded the owner turning them on", () => {
    const { agentSince: _, ...unstamped } = saved;
    expect(bridgePolicy(unstamped).agentUntil).toBe(30 * 60_000);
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
    expect(bridgePolicy({ ...saved, agentMinutes: 0 }).agentUntil).toBeNull();
  });
});

describe("reading a phone's screen by name", () => {
  const snapshot = {
    appBundleId: "com.example.notes",
    viewport: { width: 393, height: 852 },
    nodes: [
      {
        label: "Sign In",
        type: "Button",
        hittable: true,
        enabled: true,
        rect: { x: 100, y: 400, width: 193, height: 50 },
      },
    ],
  };
  const read = Effect.fn("read")(function* (state: unknown) {
    const commands: Array<string> = [];
    const result = yield* readFrontScreen((args) => {
      commands.push(args[0]!);
      return Effect.succeed({ ok: true, data: args[0] === "appstate" ? state : snapshot });
    }, "phone-1");
    return { commands, result };
  });

  effectIt.effect("reads the screen while the opened app is in front", () =>
    Effect.gen(function* () {
      const { commands, result } = yield* read({ state: "runningForeground" });
      expect(commands).toEqual(["appstate", "snapshot"]);
      expect(result.ok && result.screen.app).toBe("com.example.notes");
    }),
  );

  // A snapshot brings its app back to the front, which would undo the owner pressing Home.
  for (const state of [{ state: "runningBackgroundSuspended" }, { source: "session" }])
    effectIt.effect(`takes no snapshot when the helper reports ${JSON.stringify(state)}`, () =>
      Effect.gen(function* () {
        const { commands, result } = yield* read(state);
        expect(commands).toEqual(["appstate"]);
        expect(result.ok).toBe(false);
      }),
    );
});
