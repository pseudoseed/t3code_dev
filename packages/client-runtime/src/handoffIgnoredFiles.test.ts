import type { ThreadHandoffIgnoredFile } from "@t3tools/contracts/rpc";
import { expect, it } from "vite-plus/test";

import { handoffIgnoredFilesView } from "./handoffIgnoredFiles.ts";

const file = (
  path: string,
  extra: Partial<ThreadHandoffIgnoredFile> = {},
): ThreadHandoffIgnoredFile => ({
  path,
  kind: "directory",
  byteLength: 60 * 1024 * 1024,
  fileCount: 704,
  measured: true,
  ...extra,
});

const view = (input: Partial<Parameters<typeof handoffIgnoredFilesView>[0]>) =>
  handoffIgnoredFilesView({
    listing: {
      files: [
        file(".agent-scratch", { remembered: true }),
        file("notes"),
        file(".env", {
          kind: "file",
          byteLength: 40,
          fileCount: 1,
          secret: true,
          remembered: true,
        }),
        file("node_modules", { generated: true, tooLarge: true, measured: false }),
      ],
      truncated: false,
      maxBytes: 100 * 1024 * 1024,
    },
    choices: new Map(),
    target: { label: "Box", takesIgnoredFiles: true },
    locale: "en",
    ...input,
  });

it("brings what the last move brought, but a secret only when the user picks it", () => {
  expect(view({}).bring).toEqual([".agent-scratch"]);
  expect(view({ choices: new Map([[".env", true]]) }).bring).toContain(".env");
  expect(view({ choices: new Map([["node_modules", true]]) }).bring).not.toContain("node_modules");
});

it("blocks a pick over the limit, and leaves the choice alone for a machine that takes none", () => {
  expect(view({}).problem).toBeNull();
  expect(view({ choices: new Map([["notes", true]]) }).problem).not.toBeNull();
  const older = view({ target: { label: "Box", takesIgnoredFiles: false } });
  expect(older.bring).toBeUndefined();
  expect(older.rows.every((row) => row.disabled && !row.picked)).toBe(true);
});
