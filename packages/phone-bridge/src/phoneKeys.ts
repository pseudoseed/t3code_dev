// Typing reaches the phone as a hardware keyboard: USB HID usages on a US layout.

const LEFT_SHIFT = 0xe1;
const USAGE_A = 0x04;
const USAGE_1 = 0x1e;
const USAGE_0 = 0x27;

const PLAIN: Readonly<Record<string, number>> = {
  "\n": 0x28,
  "\t": 0x2b,
  " ": 0x2c,
  "-": 0x2d,
  "=": 0x2e,
  "[": 0x2f,
  "]": 0x30,
  "\\": 0x31,
  ";": 0x33,
  "'": 0x34,
  "`": 0x35,
  ",": 0x36,
  ".": 0x37,
  "/": 0x38,
};

const SHIFTED: Readonly<Record<string, number>> = {
  "!": 0x1e,
  "@": 0x1f,
  "#": 0x20,
  $: 0x21,
  "%": 0x22,
  "^": 0x23,
  "&": 0x24,
  "*": 0x25,
  "(": 0x26,
  ")": 0x27,
  _: 0x2d,
  "+": 0x2e,
  "{": 0x2f,
  "}": 0x30,
  "|": 0x31,
  ":": 0x33,
  '"': 0x34,
  "~": 0x35,
  "<": 0x36,
  ">": 0x37,
  "?": 0x38,
};

export interface KeyStroke {
  readonly usage: number;
  readonly shift: boolean;
}

const strokeFor = (character: string): KeyStroke | null => {
  if (character >= "a" && character <= "z")
    return { usage: USAGE_A + character.charCodeAt(0) - 97, shift: false };
  if (character >= "A" && character <= "Z")
    return { usage: USAGE_A + character.charCodeAt(0) - 65, shift: true };
  if (character >= "1" && character <= "9")
    return { usage: USAGE_1 + character.charCodeAt(0) - 49, shift: false };
  if (character === "0") return { usage: USAGE_0, shift: false };
  const plain = PLAIN[character];
  if (plain !== undefined) return { usage: plain, shift: false };
  const shifted = SHIFTED[character];
  return shifted === undefined ? null : { usage: shifted, shift: true };
};

/** The key strokes that type `text`, or the first character a US keyboard cannot type. */
export const keyStrokes = (
  text: string,
):
  | { readonly ok: true; readonly strokes: ReadonlyArray<KeyStroke> }
  | { readonly ok: false; readonly character: string } => {
  const strokes: Array<KeyStroke> = [];
  for (const character of text) {
    const stroke = strokeFor(character);
    if (!stroke) return { ok: false, character };
    strokes.push(stroke);
  }
  return { ok: true, strokes };
};

/** The sets of held keys, in order, that make one stroke: press, then let go. */
export const strokeKeySets = (stroke: KeyStroke): ReadonlyArray<ReadonlyArray<number>> =>
  stroke.shift
    ? [[LEFT_SHIFT], [LEFT_SHIFT, stroke.usage], [LEFT_SHIFT], []]
    : [[stroke.usage], []];
