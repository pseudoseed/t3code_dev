// oxlint-disable effecttsgo/node-builtin-import -- hostile archives are built and hashed by hand
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Tar from "tar";

import * as HandoffIgnored from "./HandoffIgnored.ts";

const entry = (
  path: string,
  options: { readonly type?: "File" | "Directory" | "SymbolicLink"; readonly body?: string } = {},
) => {
  const { type = "File", body = "" } = options;
  const header = Buffer.alloc(512);
  new Tar.Header({
    path,
    type,
    size: body.length,
    mode: type === "Directory" ? 0 : 0o4644,
    mtime: DateTime.toDateUtc(DateTime.makeUnsafe(0)),
    ...(type === "SymbolicLink" ? { linkpath: "/etc/passwd" } : {}),
  }).encode(header);
  const content = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  content.write(body);
  return Buffer.concat([header, content]);
};

/** A worktree holding a file, a link out of it and a dangling link, beside a folder to protect. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-handoff-ignored-" });
  const worktree = path.join(root, "worktree");
  const outside = path.join(root, "outside");
  yield* fs.makeDirectory(worktree);
  yield* fs.makeDirectory(path.join(outside, "sub"), { recursive: true });
  yield* fs.writeFileString(path.join(worktree, "existing.txt"), "mine");
  yield* fs.symlink(outside, path.join(worktree, "out"));
  yield* fs.symlink(path.join(outside, "missing"), path.join(worktree, "dangling"));
  const unpack = (entries: ReadonlyArray<Buffer>, sha256?: string) =>
    Effect.gen(function* () {
      const tar = Buffer.concat([
        entry("./", { type: "Directory" }),
        ...entries,
        Buffer.alloc(1024),
      ]);
      // Cut inside an entry, as an upload's size would.
      const parts = [tar.subarray(0, 700), tar.subarray(700)];
      const files = parts.map((_, index) => path.join(root, `part-${index}`));
      yield* Effect.forEach(files, (file, index) => fs.writeFile(file, parts[index]!));
      return yield* HandoffIgnored.unpack(
        files,
        {
          parts: ["a", "b"],
          sizeBytes: tar.byteLength,
          sha256: sha256 ?? NodeCrypto.createHash("sha256").update(tar).digest("hex"),
        },
        worktree,
      );
    });
  return { fs, path, worktree, outside, unpack };
});

it.effect("unpacks beside what is there, replacing nothing and following no link", () =>
  Effect.gen(function* () {
    const { fs, path, worktree, outside, unpack } = yield* setup;
    const kept = yield* unpack([
      entry("./notes/", { type: "Directory" }),
      entry("./notes/plan.md", { body: "# plan" }),
      entry("./existing.txt", { body: "theirs" }),
      entry("./out/sub/planted", { body: "planted" }),
      entry("./dangling", { body: "planted" }),
    ]);
    expect(kept).toEqual(["existing.txt", "out/sub/planted", "dangling"]);
    expect(yield* fs.readFileString(path.join(worktree, "notes", "plan.md"))).toBe("# plan");
    expect(yield* fs.readFileString(path.join(worktree, "existing.txt"))).toBe("mine");
    expect(yield* fs.readDirectory(outside)).toEqual(["sub"]);
    expect(yield* fs.readDirectory(path.join(outside, "sub"))).toEqual([]);
    const mode = (yield* fs.stat(path.join(worktree, "notes", "plan.md"))).mode;
    expect(mode & 0o7000).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([
  ["a path out of the worktree", entry("./../outside/planted", { body: "planted" })],
  ["an absolute path", entry("/tmp/t3-planted", { body: "planted" })],
  ["a nested repository", entry("./notes/.git/config", { body: "planted" })],
  ["a link", entry("./link", { type: "SymbolicLink" })],
] as const)("refuses an archive holding %s", ([, hostile]) =>
  Effect.gen(function* () {
    const { fs, outside, unpack } = yield* setup;
    const failure = yield* Effect.flip(unpack([hostile]));
    expect(failure).toMatchObject({
      code: "invalid_request",
      message: "The ignored files could not be unpacked safely.",
    });
    expect(yield* fs.readDirectory(outside)).toEqual(["sub"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("refuses names a case-insensitive disk would merge", () =>
  Effect.gen(function* () {
    const { fs, path, worktree, unpack } = yield* setup;
    // What such a disk answers for the worktree's own `.git`.
    yield* fs.writeFileString(path.join(worktree, ".GIT"), "");
    const failure = yield* Effect.flip(
      unpack([entry("./Plan.md", { body: "one" }), entry("./plan.md", { body: "two" })]),
    );
    expect(failure.message).toContain("differ only by case");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("refuses an archive that is not the one that was sent", () =>
  Effect.gen(function* () {
    const { unpack } = yield* setup;
    const failure = yield* Effect.flip(
      unpack([entry("./notes.md", { body: "# plan" })], "0".repeat(64)),
    );
    expect(failure).toMatchObject({ code: "invalid_request" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
