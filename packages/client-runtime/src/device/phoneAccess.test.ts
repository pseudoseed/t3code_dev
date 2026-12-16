import { describe, expect, it } from "vite-plus/test";

import {
  parseAgentApps,
  parseAgentMinutes,
  phoneActivityLines,
  phonePolicyFor,
  withPhonePolicy,
} from "./phoneAccess.ts";

const saved = {
  udid: "phone-a",
  personInput: true,
  agentInput: true,
  agentMinutes: 45,
  agentApps: ["com.example.notes"],
};

describe("a phone's policy", () => {
  it("allows nothing for a phone its owner has not set up", () => {
    expect(phonePolicyFor([saved], "phone-b")).toEqual({
      udid: "phone-b",
      personInput: false,
      agentInput: false,
      agentMinutes: 30,
      agentApps: [],
    });
  });

  it("changes one phone and keeps the others", () => {
    const next = withPhonePolicy([saved], "phone-b", { agentInput: true });
    expect(next).toHaveLength(2);
    expect(phonePolicyFor(next, "phone-a")).toEqual(saved);
    expect(phonePolicyFor(next, "phone-b").agentInput).toBe(true);
    expect(phonePolicyFor(next, "phone-b").personInput).toBe(false);
  });
});

describe("what a person types into the limits", () => {
  it("reads app IDs from lines or commas, once each", () => {
    expect(parseAgentApps(" com.a.one, com.a.two\ncom.a.one\n\n")).toEqual([
      "com.a.one",
      "com.a.two",
    ]);
    expect(parseAgentApps("")).toEqual([]);
  });

  it("refuses more apps than the setting holds", () => {
    const many = Array.from({ length: 101 }, (_, index) => `com.a.app${index}`).join(",");
    expect(parseAgentApps(many)).toBeNull();
  });

  it("takes whole minutes in range and nothing else", () => {
    expect(parseAgentMinutes(" 0 ")).toBe(0);
    expect(parseAgentMinutes("1440")).toBe(1440);
    expect(parseAgentMinutes("1441")).toBeNull();
    expect(parseAgentMinutes("-1")).toBeNull();
    expect(parseAgentMinutes("2.5")).toBeNull();
    expect(parseAgentMinutes("")).toBeNull();
    expect(parseAgentMinutes("soon")).toBeNull();
  });
});

describe("activity as lines", () => {
  it("names who acted and why something was refused", () => {
    const lines = phoneActivityLines(
      [
        { id: 2, at: 0, actor: "agent", action: "look", denied: "agent_time_ended" },
        { id: 1, at: 0, actor: "person", action: "button home" },
      ],
      { you: "You", agent: "Agent", refused: (denial) => `Refused: ${denial}` },
      "en-US",
    );
    expect(lines[0]).toMatch(/ {2}Agent {2}look\n {4}Refused: agent_time_ended$/);
    expect(lines[1]).toMatch(/ {2}You {2}button home$/);
  });
});
