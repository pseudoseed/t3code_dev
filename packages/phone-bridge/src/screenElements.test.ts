import { describe, expect, it } from "vite-plus/test";
import { findElement, listElements, readScreen } from "./screenElements.ts";

const node = (fields: Record<string, unknown>) => ({
  hittable: true,
  enabled: true,
  rect: { x: 0, y: 0, width: 100, height: 40 },
  ...fields,
});

const snapshot = (...nodes: ReadonlyArray<Record<string, unknown>>) => ({
  appBundleId: "com.example.notes",
  viewport: { width: 400, height: 800 },
  nodes,
});

const read = (...nodes: ReadonlyArray<Record<string, unknown>>) => readScreen(snapshot(...nodes))!;

describe("screen elements", () => {
  it("lists what an agent can use by name and leaves containers out", () => {
    const screen = read(
      node({ kind: "application", label: "Notes" }),
      node({ kind: "button", label: "New Note" }),
      node({ kind: "text-field", label: "Title", value: "Groceries" }),
      node({ kind: "button", label: "Delete", enabled: false }),
      node({ kind: "button", label: "New Note" }),
      node({ kind: "button", label: "" }),
    );
    expect(screen.app).toBe("com.example.notes");
    expect(listElements(screen)).toEqual([
      'button "New Note"',
      'text-field "Title" = "Groceries"',
      'button "Delete" (off)',
    ]);
  });

  it("finds the middle of a named thing as shares of the screen", () => {
    const screen = read(
      node({ kind: "button", label: "Sign In", rect: { x: 100, y: 600, width: 200, height: 80 } }),
    );
    expect(findElement(screen, "sign in")).toEqual({ ok: true, x: 0.5, y: 0.8 });
  });

  it("prefers an exact name over a longer one that contains it", () => {
    const screen = read(
      node({ kind: "key", label: "7", rect: { x: 0, y: 0, width: 80, height: 80 } }),
      node({ kind: "key", label: "17", rect: { x: 200, y: 0, width: 80, height: 80 } }),
    );
    expect(findElement(screen, "7")).toEqual({ ok: true, x: 0.1, y: 0.05 });
  });

  it("treats a control and the label inside it as one thing", () => {
    const rect = { x: 40, y: 40, width: 120, height: 40 };
    const screen = read(
      node({ kind: "button", label: "Save", rect }),
      node({ kind: "text", label: "Save", rect }),
    );
    expect(findElement(screen, "Save")).toMatchObject({ ok: true });
  });

  it("says why it will not guess between two matches, or tap what is off or missing", () => {
    const screen = read(
      node({ kind: "button", label: "Edit", rect: { x: 0, y: 0, width: 50, height: 50 } }),
      node({ kind: "button", label: "Edit", rect: { x: 300, y: 0, width: 50, height: 50 } }),
      node({ kind: "button", label: "Send", enabled: false }),
    );
    expect(findElement(screen, "Edit")).toMatchObject({ ok: false });
    expect(findElement(screen, "Edit")).not.toHaveProperty("x");
    expect(findElement(screen, "Send")).toEqual({
      ok: false,
      reason: '"Send" is on screen but cannot be tapped right now.',
    });
    expect(findElement(screen, "Archive")).toMatchObject({ ok: false });
  });

  it("rejects data that is not a screen", () => {
    expect(readScreen({ nodes: "none" })).toBeNull();
    expect(readScreen({ nodes: [], viewport: { width: 0, height: 800 } })).toBeNull();
  });
});
