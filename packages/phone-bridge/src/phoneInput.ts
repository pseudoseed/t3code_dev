// The Device panel's input socket carries one tag byte, then JSON. These are the tags it
// sends for a device that speaks serve-sim's helper protocol, and the two it waits for.
const PANEL_TOUCH = 0x03;
const PANEL_BUTTON = 0x04;
const PANEL_KEY = 0x06;
export const PANEL_SCREEN_CONFIG = 0x82;
export const PANEL_INPUT_ADMITTED = 0x83;

const VIEWER_AXIS_MAX = 65_535;

export type PhoneButton = "home" | "lock" | "app_switcher" | "volume-up" | "volume-down" | "siri";

export type PhoneAction =
  | {
      readonly kind: "touch";
      readonly phase: "begin" | "move" | "end";
      readonly x: number;
      readonly y: number;
    }
  | { readonly kind: "button"; readonly name: PhoneButton }
  | { readonly kind: "key"; readonly phase: "down" | "up"; readonly usage: number };

/** One request to pymobiledevice3's viewer. */
export interface ViewerRequest {
  readonly path: "/touch" | "/button" | "/key";
  readonly body: Readonly<Record<string, unknown>>;
}

const BUTTONS: ReadonlySet<string> = new Set<PhoneButton>([
  "home",
  "lock",
  "app_switcher",
  "volume-up",
  "volume-down",
  "siri",
]);

const isButton = (value: unknown): value is PhoneButton =>
  typeof value === "string" && BUTTONS.has(value);

const unit = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;

/** Reads one message from the panel's input socket. Null for anything a phone cannot do. */
export const readPanelMessage = (bytes: Uint8Array): PhoneAction | null => {
  if (bytes.byteLength < 2) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes.subarray(1)));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  const get = (name: string): unknown => Reflect.get(payload, name);
  if (bytes[0] === PANEL_TOUCH) {
    const phase = get("type");
    const x = unit(get("x"));
    const y = unit(get("y"));
    if ((phase !== "begin" && phase !== "move" && phase !== "end") || x === null || y === null)
      return null;
    return { kind: "touch", phase, x, y };
  }
  if (bytes[0] === PANEL_BUTTON) {
    const name = get("button");
    return isButton(name) ? { kind: "button", name } : null;
  }
  if (bytes[0] === PANEL_KEY) {
    const phase = get("type");
    const usage = get("usage");
    if ((phase !== "down" && phase !== "up") || typeof usage !== "number") return null;
    if (!Number.isInteger(usage) || usage < 0 || usage > 0xffff) return null;
    return { kind: "key", phase, usage };
  }
  return null;
};

const press = (name: string): ViewerRequest => ({
  path: "/button",
  body: { name, state: "press" },
});

/**
 * The viewer requests that carry out one action. `heldKeys` is the keyboard state the
 * viewer was last told about; the viewer takes the whole set of held keys every time.
 */
export const viewerRequests = (
  action: PhoneAction,
  heldKeys: Set<number>,
): ReadonlyArray<ViewerRequest> => {
  if (action.kind === "touch")
    return [
      {
        path: "/touch",
        body: {
          type: action.phase === "end" ? "release" : "contact",
          x: Math.round(action.x * VIEWER_AXIS_MAX),
          y: Math.round(action.y * VIEWER_AXIS_MAX),
        },
      },
    ];
  if (action.kind === "button")
    // A phone without a home button opens the app switcher on a double press of Home.
    return action.name === "app_switcher" ? [press("home"), press("home")] : [press(action.name)];
  if (action.phase === "down") heldKeys.add(action.usage);
  else heldKeys.delete(action.usage);
  return [{ path: "/key", body: { usages: [...heldKeys] } }];
};

/** A message for the panel's input socket. */
export const panelMessage = (tag: number, payload?: unknown) => {
  const json =
    payload === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(payload));
  const message = new Uint8Array(1 + json.byteLength);
  message[0] = tag;
  message.set(json, 1);
  return message;
};

/** The panel's orientation name for the viewer's clockwise turn in degrees. */
export const panelOrientation = (degrees: number) =>
  degrees === 90
    ? "landscape_left"
    : degrees === -90 || degrees === 270
      ? "landscape_right"
      : degrees === 180
        ? "portrait_upside_down"
        : "portrait";
