import type { PhoneAction, PhoneButton } from "./phoneInput.ts";

export type PhoneActor = "person" | "agent";

/** What the phone's owner allows. Everything is off until they turn it on. */
export interface PhonePolicy {
  /** A person may tap and type in the Device panel. */
  readonly personInput: boolean;
  /** Agents may act on the phone. */
  readonly agentInput: boolean;
  /** Agent access ends at this time (ms since the epoch). Null means no limit. */
  readonly agentUntil: number | null;
  /** Bundle ids of the only apps agents may use. Empty means any app. */
  readonly agentApps: ReadonlyArray<string>;
}

export const DENY_ALL: PhonePolicy = {
  personInput: false,
  agentInput: false,
  agentUntil: null,
  agentApps: [],
};

/** Whether the owner lets agents use `app`. */
export const appAllowed = (policy: PhonePolicy, app: string) =>
  policy.agentApps.length === 0 || policy.agentApps.includes(app);

/** How long after a person's last touch an agent stays locked out. */
export const PERSON_PRIORITY_MS = 2_000;

export interface GateState {
  /** When a person last acted, in ms since the epoch. Null when they have not. */
  readonly personActedAt: number | null;
  /** A person has a finger or a key down on the phone right now. */
  readonly personHolding: boolean;
}

export type GateDenial =
  | "phone_closed"
  | "person_input_off"
  | "agent_input_off"
  | "agent_time_ended"
  | "outside_allowed_apps"
  | "person_in_control";

export type GateDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: GateDenial };

const deny = (reason: GateDenial): GateDecision => ({ allowed: false, reason });

/** Whether `actor` may act on the phone right now. */
export const decide = (
  policy: PhonePolicy,
  state: GateState,
  actor: PhoneActor,
  now: number,
): GateDecision => {
  if (actor === "person") return policy.personInput ? { allowed: true } : deny("person_input_off");
  if (!policy.agentInput) return deny("agent_input_off");
  if (policy.agentUntil !== null && now >= policy.agentUntil) return deny("agent_time_ended");
  const justActed = state.personActedAt !== null && now - state.personActedAt < PERSON_PRIORITY_MS;
  if (state.personHolding || justActed) return deny("person_in_control");
  return { allowed: true };
};

/** What became of one input: let through, refused by a gate, or not taken by the phone. */
export type InputResult = GateDecision | { readonly allowed: false; readonly reason: "not_taken" };

export const describeDenial = (reason: GateDenial) =>
  ({
    phone_closed: "This phone is not open.",
    person_input_off: "Input is turned off for this phone.",
    agent_input_off: "Agents are not allowed to control this phone.",
    agent_time_ended: "The time allowed for agents on this phone has ended.",
    outside_allowed_apps: "The phone's owner limits agents to certain apps.",
    person_in_control: "A person is using the phone. Try again after they stop.",
  })[reason];

/** Letting go of a touch or a key. Never refused: one left held does more harm than the event. */
export const isRelease = (action: PhoneAction) =>
  (action.kind === "touch" && action.phase === "end") ||
  (action.kind === "key" && action.phase === "up");

const TOP_EDGE = 0.05;
const BOTTOM_EDGE = 0.04;

/**
 * With an app list, the input that opens system screens over the app: the app switcher, Siri,
 * and a touch starting at the edge where the switcher and Control Center are pulled in.
 * `turned` is a phone held sideways, where any edge can be that edge.
 */
export const leavesAllowedApps = (
  policy: PhonePolicy,
  input:
    | { readonly button: PhoneButton }
    | { readonly x: number; readonly y: number; readonly turned: boolean },
) => {
  if (policy.agentApps.length === 0) return false;
  if ("button" in input) return input.button === "app_switcher" || input.button === "siri";
  const ends = input.y < TOP_EDGE || input.y > 1 - BOTTOM_EDGE;
  return input.turned ? ends || input.x < TOP_EDGE || input.x > 1 - TOP_EDGE : ends;
};

export interface ActionLogEntry {
  /** Counts up for the life of the log, so a reader can tell two entries apart. */
  readonly id: number;
  readonly at: number;
  readonly actor: PhoneActor;
  readonly action: string;
  readonly denied?: GateDenial;
}

const LOG_LIMIT = 500;

/**
 * A short text form of an action for the log. Typed keys are counted, never recorded, and a
 * person's touch is logged without its place: taps on a keypad would spell out a code.
 */
export const describeAction = (action: PhoneAction, actor: PhoneActor) =>
  action.kind === "touch"
    ? actor === "person"
      ? `touch ${action.phase}`
      : `touch ${action.phase} ${action.x.toFixed(3)},${action.y.toFixed(3)}`
    : action.kind === "button"
      ? `button ${action.name}`
      : `key ${action.phase}`;

/** The most recent actions on a phone, newest last. */
export const makeActionLog = () => {
  const entries: Array<ActionLogEntry> = [];
  let added = 0;
  return {
    add(entry: Omit<ActionLogEntry, "id">) {
      // A drag is hundreds of move samples; one line per gesture keeps the log readable.
      if (entry.action.startsWith("touch move") && entry.denied === undefined) return;
      entries.push({ id: ++added, ...entry });
      if (entries.length > LOG_LIMIT) entries.splice(0, entries.length - LOG_LIMIT);
    },
    list: (): ReadonlyArray<ActionLogEntry> => [...entries],
  };
};
