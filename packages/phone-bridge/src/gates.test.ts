import { describe, expect, it } from "vite-plus/test";
import {
  appAllowed,
  decide,
  DENY_ALL,
  makeActionLog,
  PERSON_PRIORITY_MS,
  type GateState,
  type PhonePolicy,
} from "./gates.ts";

const IDLE: GateState = { agentsStopped: false, personActedAt: null };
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

  it("holds agents while they are stopped and never holds the person", () => {
    const stopped = { ...IDLE, agentsStopped: true };
    expect(decide(OPEN, stopped, "agent", NOW)).toEqual({
      allowed: false,
      reason: "agents_stopped",
    });
    expect(decide(OPEN, stopped, "person", NOW)).toEqual({ allowed: true });
  });

  it("gives a person's touch priority over an agent for a short while", () => {
    const touched = { ...IDLE, personActedAt: NOW };
    expect(decide(OPEN, touched, "agent", NOW + PERSON_PRIORITY_MS - 1)).toEqual({
      allowed: false,
      reason: "person_in_control",
    });
    expect(decide(OPEN, touched, "agent", NOW + PERSON_PRIORITY_MS)).toEqual({ allowed: true });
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
    log.add({ at: 4, actor: "agent", action: "touch move 0.500,0.500", denied: "agents_stopped" });
    expect(log.list().map((entry) => entry.at)).toEqual([1, 3, 4]);
  });
});
