// The helper app on the phone reads the front app's screen as text: each thing on it with
// its name, kind and place. Agents get a short list of those names and can tap by name,
// which costs fewer tokens than a picture and never misses.

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface ScreenNode {
  readonly label: string;
  readonly kind: string;
  readonly value: string;
  readonly rect: Rect;
  readonly usable: boolean;
}

export interface ScreenRead {
  /** Bundle id of the app the screen belongs to. */
  readonly app: string;
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyArray<ScreenNode>;
}

/** Kinds that only hold other things. They are left out of the list an agent reads. */
const CONTAINERS: ReadonlySet<string> = new Set([
  "application",
  "window",
  "other",
  "navigation-bar",
  "toolbar",
  "tab-bar",
  "scroll-area",
  "group",
  "table",
  "collection",
]);

const MAX_ELEMENTS = 60;
const MAX_NAME = 60;

const field = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const size = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

const readRect = (value: unknown): Rect | null => {
  const x = field(value, "x");
  const y = field(value, "y");
  const width = size(field(value, "width"));
  const height = size(field(value, "height"));
  if (typeof x !== "number" || typeof y !== "number" || width === null || height === null)
    return null;
  return { x, y, width, height };
};

/** Reads agent-device's `snapshot --json` data. Null when it is not a screen. */
export const readScreen = (data: unknown): ScreenRead | null => {
  const nodes = field(data, "nodes");
  const width = size(field(field(data, "viewport"), "width"));
  const height = size(field(field(data, "viewport"), "height"));
  if (!Array.isArray(nodes) || width === null || height === null) return null;
  const read: Array<ScreenNode> = [];
  for (const node of nodes) {
    const rect = readRect(field(node, "rect"));
    if (!rect) continue;
    read.push({
      label: text(field(node, "label")),
      kind: text(field(node, "kind")) || "other",
      value: text(field(node, "value")),
      rect,
      usable: field(node, "hittable") !== false && field(node, "enabled") !== false,
    });
  }
  return { app: text(field(data, "appBundleId")), width, height, nodes: read };
};

const named = (node: ScreenNode) => node.label.length > 0 && !CONTAINERS.has(node.kind);

const clip = (value: string) =>
  value.length > MAX_NAME ? `${value.slice(0, MAX_NAME - 1)}…` : value;

/** The screen as short lines an agent can read, such as `button "Sign In"`. */
export const listElements = (screen: ScreenRead): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  const seen = new Set<string>();
  for (const node of screen.nodes) {
    if (!named(node)) continue;
    const line =
      `${node.kind} ${JSON.stringify(clip(node.label))}` +
      (node.value && node.value !== node.label ? ` = ${JSON.stringify(clip(node.value))}` : "") +
      (node.usable ? "" : " (off)");
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    if (lines.length === MAX_ELEMENTS) break;
  }
  return lines;
};

export type ElementPlace =
  | { readonly ok: true; readonly x: number; readonly y: number }
  | { readonly ok: false; readonly reason: string };

/** Where to tap for the thing named `name`, as shares of the screen's width and height. */
export const findElement = (screen: ScreenRead, name: string): ElementPlace => {
  const wanted = name.trim().toLowerCase();
  const candidates = screen.nodes.filter(named);
  const exact = candidates.filter((node) => node.label.toLowerCase() === wanted);
  const matches =
    exact.length > 0
      ? exact
      : candidates.filter((node) => node.label.toLowerCase().includes(wanted));
  const usable = matches.filter((node) => node.usable);
  // The same control is often listed twice, as itself and as the label inside it.
  const places = new Map(
    usable.map((node) => [
      `${Math.round(node.rect.x + node.rect.width / 2)},${Math.round(node.rect.y + node.rect.height / 2)}`,
      node,
    ]),
  );
  if (places.size === 1) {
    const [node] = places.values();
    return {
      ok: true,
      x: (node!.rect.x + node!.rect.width / 2) / screen.width,
      y: (node!.rect.y + node!.rect.height / 2) / screen.height,
    };
  }
  if (places.size > 1)
    return {
      ok: false,
      reason: `${places.size} things on screen match "${name}": ${[...places.values()]
        .slice(0, 6)
        .map((node) => `${node.kind} "${clip(node.label)}"`)
        .join(", ")}. Use a longer name, or tap by x and y.`,
    };
  if (matches.length > 0)
    return { ok: false, reason: `"${name}" is on screen but cannot be tapped right now.` };
  return {
    ok: false,
    reason: `Nothing on screen is named "${name}". Look at the list of what is.`,
  };
};
