import type { PhoneAction } from "./phoneInput.ts";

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
  /** The stop button: agents are held until the owner resumes them. */
  readonly agentsStopped: boolean;
  /** When a person last acted, in ms since the epoch. Null when they have not. */
  readonly personActedAt: number | null;
}

export type GateDenial =
  | "phone_closed"
  | "person_input_off"
  | "agent_input_off"
  | "agent_time_ended"
  | "agents_stopped"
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
  if (state.agentsStopped) return deny("agents_stopped");
  if (state.personActedAt !== null && now - state.personActedAt < PERSON_PRIORITY_MS)
    return deny("person_in_control");
  return { allowed: true };
};

export const describeDenial = (reason: GateDenial) =>
  ({
    phone_closed: "This phone is not open.",
    person_input_off: "Input is turned off for this phone.",
    agent_input_off: "Agents are not allowed to control this phone.",
    agent_time_ended: "The time allowed for agents on this phone has ended.",
    agents_stopped: "Agents were stopped on this phone. Its owner has to resume them.",
    person_in_control: "A person is using the phone. Try again after they stop.",
  })[reason];

export interface ActionLogEntry {
  /** Counts up for the life of the log, so a reader can tell two entries apart. */
  readonly id: number;
  readonly at: number;
  readonly actor: PhoneActor;
  readonly action: string;
  readonly denied?: GateDenial;
}

const LOG_LIMIT = 500;

/** A short text form of an action for the log. Typed keys are counted, never recorded. */
export const describeAction = (action: PhoneAction) =>
  action.kind === "touch"
    ? `touch ${action.phase} ${action.x.toFixed(3)},${action.y.toFixed(3)}`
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
