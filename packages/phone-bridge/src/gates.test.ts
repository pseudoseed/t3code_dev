import { describe, expect, it } from "vite-plus/test";
import {
  appAllowed,
  decide,
  isRelease,
  leavesAllowedApps,
  DENY_ALL,
  makeActionLog,
  PERSON_PRIORITY_MS,
  type GateState,
  type PhonePolicy,
} from "./gates.ts";

const IDLE: GateState = { personActedAt: null, personHolding: false };
const OPEN: PhonePolicy = {
  personInput: true,
  agentInput: true,
  agentUntil: null,
  agentApps: [],
};
const NOW = 1_000_000;

describe("phone gates", () => {
  it("allows nothing until the owner turns it on", () => {
    expect(decide(DENY_ALL, IDLE, "person", NOW)).toEqual({
      allowed: false,
      reason: "person_input_off",
    });
    expect(decide(DENY_ALL, IDLE, "agent", NOW)).toEqual({
      allowed: false,
      reason: "agent_input_off",
    });
  });

  it("lets a person in without letting agents in", () => {
    const policy = { ...DENY_ALL, personInput: true };
    expect(decide(policy, IDLE, "person", NOW)).toEqual({ allowed: true });
    expect(decide(policy, IDLE, "agent", NOW).allowed).toBe(false);
  });

  it("ends agent access at the time limit", () => {
    const policy = { ...OPEN, agentUntil: NOW };
    expect(decide(policy, IDLE, "agent", NOW - 1)).toEqual({ allowed: true });
    expect(decide(policy, IDLE, "agent", NOW)).toEqual({
      allowed: false,
      reason: "agent_time_ended",
    });
    expect(decide(policy, IDLE, "person", NOW)).toEqual({ allowed: true });
  });

  it("gives a person's touch priority over an agent for a short while", () => {
    const touched = { ...IDLE, personActedAt: NOW };
    expect(decide(OPEN, touched, "agent", NOW + PERSON_PRIORITY_MS - 1)).toEqual({
      allowed: false,
      reason: "person_in_control",
    });
    expect(decide(OPEN, touched, "agent", NOW + PERSON_PRIORITY_MS)).toEqual({ allowed: true });
  });

  it("keeps agents out for as long as a person holds a finger or key down", () => {
    const holding = { personActedAt: NOW, personHolding: true };
    expect(decide(OPEN, holding, "agent", NOW + PERSON_PRIORITY_MS * 10)).toEqual({
      allowed: false,
      reason: "person_in_control",
    });
  });

  it("lets agents into every app until the owner names some", () => {
    expect(appAllowed(OPEN, "com.example.notes")).toBe(true);
    const limited = { ...OPEN, agentApps: ["com.example.notes"] };
    expect(appAllowed(limited, "com.example.notes")).toBe(true);
    expect(appAllowed(limited, "com.example.bank")).toBe(false);
  });

  it("logs a drag as its start and end, and always logs a refusal", () => {
    const log = makeActionLog();
    log.add({ at: 1, actor: "person", action: "touch begin 0.100,0.100" });
    log.add({ at: 2, actor: "person", action: "touch move 0.200,0.200" });
    log.add({ at: 3, actor: "person", action: "touch end 0.300,0.300" });
    log.add({ at: 4, actor: "agent", action: "touch move 0.500,0.500", denied: "agent_input_off" });
    expect(log.list().map((entry) => entry.at)).toEqual([1, 3, 4]);
  });
});

describe("letting go", () => {
  it("counts the end of a touch and a key coming up, and nothing that presses", () => {
    expect(isRelease({ kind: "touch", phase: "end", x: 0.5, y: 0.5 })).toBe(true);
    expect(isRelease({ kind: "key", phase: "up", usage: 4 })).toBe(true);
    expect(isRelease({ kind: "touch", phase: "begin", x: 0.5, y: 0.5 })).toBe(false);
    expect(isRelease({ kind: "touch", phase: "move", x: 0.5, y: 0.5 })).toBe(false);
    expect(isRelease({ kind: "key", phase: "down", usage: 4 })).toBe(false);
    expect(isRelease({ kind: "button", name: "home" })).toBe(false);
  });
});

describe("ways out of an allowed app", () => {
  const listed = { ...OPEN, agentApps: ["com.example.notes"] };
  const upright = { turned: false };

  it("blocks nothing while agents may use any app", () => {
    expect(leavesAllowedApps(OPEN, { button: "app_switcher" })).toBe(false);
    expect(leavesAllowedApps(OPEN, { x: 0.5, y: 0.999, ...upright })).toBe(false);
  });

  it("blocks the app switcher and Siri, and leaves Home, which ends the agent's access", () => {
    expect(leavesAllowedApps(listed, { button: "app_switcher" })).toBe(true);
    expect(leavesAllowedApps(listed, { button: "siri" })).toBe(true);
    expect(leavesAllowedApps(listed, { button: "home" })).toBe(false);
  });

  it("blocks a touch starting at the top or bottom edge, and not a back swipe from the side", () => {
    expect(leavesAllowedApps(listed, { x: 0.5, y: 0.01, ...upright })).toBe(true);
    expect(leavesAllowedApps(listed, { x: 0.5, y: 0.99, ...upright })).toBe(true);
    expect(leavesAllowedApps(listed, { x: 0.01, y: 0.5, ...upright })).toBe(false);
    expect(leavesAllowedApps(listed, { x: 0.5, y: 0.5, ...upright })).toBe(false);
  });

  it("blocks every edge on a phone held sideways", () => {
    expect(leavesAllowedApps(listed, { x: 0.01, y: 0.5, turned: true })).toBe(true);
    expect(leavesAllowedApps(listed, { x: 0.99, y: 0.5, turned: true })).toBe(true);
  });
});
