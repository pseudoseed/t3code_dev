// oxlint-disable effecttsgo/node-builtin-import -- tar reads from several files in turn and asks about each destination path synchronously, and inode checks need bigint stats
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import type { ThreadHandoffIgnoredArchive } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ThreadHandoffError } from "@t3tools/contracts/peerLink";
import type { ThreadHandoffIgnoredFile, ThreadHandoffIgnoredFiles } from "@t3tools/contracts/rpc";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Tar from "tar";

import {
  FreeDiskBytes,
  LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES,
} from "../../assets/AttachmentUpload.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { forEachIgnoredPath } from "../../workspace/ignoredPaths.ts";
import { invalidName } from "./HandoffScratch.ts";

export const MAX_IGNORED_BYTES = 500 * 1024 * 1024;
const MAX_IGNORED_ENTRIES = 20_000;
/** Every connection type takes an upload this large, and one part at a time is held in memory. */
export const IGNORED_PART_BYTES = 32 * 1024 * 1024;
// Headers and padding: 512 bytes each for a header, a long name and the content's last block.
const MAX_ARCHIVE_BYTES = MAX_IGNORED_BYTES + MAX_IGNORED_ENTRIES * 2_048;

const MAX_LISTED_PATHS = 2_000;
const MAX_ROWS = 200;
const MAX_SURVEY_ENTRIES = 60_000;
const MAX_SURVEY_MS = 4_000;
const MAX_NAMED = 40;
const MAX_MESSAGE_CHARS = 20_000;

const SECRET_NAME =
  /^(?:\.env(?:[._-].+)?|.+\.env|\.envrc|\.dev\.vars(?:\..+)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.ssh|\.aws|\.gnupg|\.?secrets?(?:\.[a-z]+)?|credentials(?:\.[a-z]+)?|service-account.*\.json|id_(?:rsa|dsa|ecdsa|ed25519)|.+\.(?:pem|key|p12|pfx|jks|keystore|kdbx))$/i;
const EXAMPLE_NAME = /[._-](?:example|sample|template|defaults?)$/i;

const looksSecret = (name: string) => SECRET_NAME.test(name) && !EXAMPLE_NAME.test(name);

/** Whether `path`, or a folder above it, is named like credentials. */
const isSecretPath = (path: string) => path.split("/").some(looksSecret);

const GENERATED_NAME =
  /^(?:node_modules|bower_components|\.pnpm-store|\.yarn|\.?venv|__pycache__|\.tox|\.mypy_cache|\.pytest_cache|\.ruff_cache|dist|build|out|target|\.next|\.nuxt|\.output|\.svelte-kit|\.angular|\.expo|\.turbo|\.vite|\.cache|\.parcel-cache|\.gradle|\.cxx|coverage|Pods|DerivedData|\.DS_Store|.+\.(?:tsbuildinfo|py[co]))$/;

const isGenerated = (path: string) => path.split("/").some((name) => GENERATED_NAME.test(name));

const isWithin = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** The top of `cwd`'s checkout, where a move's paths start. */
const checkoutTop = Effect.fn("HandoffIgnored.checkoutTop")(function* (cwd: string) {
  const vcs = yield* VcsProcess.VcsProcess;
  return yield* vcs
    .run({
      operation: "HandoffIgnored.checkoutTop",
      command: "git",
      args: ["rev-parse", "--show-toplevel"],
      cwd,
    })
    .pipe(
      Effect.map((result) => result.stdout.replace(/\r?\n$/, "")),
      Effect.mapError(
        (cause) =>
          new ThreadHandoffError({
            reason: "failed",
            message: "Could not read the thread's checkout.",
            cause,
          }),
      ),
    );
});

/** What git ignores under `top`: what a person may want first, then what can be made again. */
const listIgnored = Effect.fn("HandoffIgnored.list")(function* (top: string) {
  const vcs = yield* VcsProcess.VcsProcess;
  const wanted: Array<string> = [];
  const generated: Array<string> = [];
  let more = false;
  const listed = yield* forEachIgnoredPath(vcs, top, (path) => {
    const kept = isGenerated(path.replace(/\/$/, "")) ? generated : wanted;
    if (kept.length < MAX_LISTED_PATHS) kept.push(path);
    else more = true;
  });
  // An empty list would read as nothing staying behind.
  if (!listed) {
    return yield* new ThreadHandoffError({
      reason: "failed",
      message: "Git did not list the ignored files.",
    });
  }
  // Folders first: notes and data live there, and loose files can run into the hundreds.
  const order = (a: string, b: string) =>
    Number(b.endsWith("/")) - Number(a.endsWith("/")) || (a < b ? -1 : 1);
  return { wanted: wanted.toSorted(order), generated: generated.toSorted(order), more };
});

/** What a walk through an ignored folder found. Its numbers stay readable when it is cut short. */
interface Walked {
  readonly paths: Array<string>;
  bytes: number;
  files: number;
  /** Named like credentials and not picked by name. */
  readonly secrets: Array<{ readonly path: string; readonly kind: "file" | "directory" }>;
  /** Links, special files, nested repositories and what could not be read. */
  readonly unsupported: Array<string>;
  overLimit: boolean;
}

const newWalk = (): Walked => ({
  paths: [],
  bytes: 0,
  files: 0,
  secrets: [],
  unsupported: [],
  overLimit: false,
});

const walkFolder = Effect.fnUntraced(function* (
  top: string,
  folder: string,
  picks: ReadonlyArray<string>,
  into: Walked,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secretPicks = picks.filter(isSecretPath);
  const pending = [folder];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    const entries = yield* fs
      .readDirectoryEntries(path.join(top, dir))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (entries === undefined) {
      into.unsupported.push(dir);
      continue;
    }
    into.paths.push(dir);
    const files: Array<string> = [];
    for (const { name, type } of entries) {
      const relative = `${dir}/${name}`;
      if (invalidName(name) || (type !== "File" && type !== "Directory")) {
        into.unsupported.push(relative);
      } else if (looksSecret(name) && !secretPicks.some((pick) => isWithin(relative, pick))) {
        into.secrets.push({ path: relative, kind: type === "Directory" ? "directory" : "file" });
      } else if (type === "Directory") {
        pending.push(relative);
      } else {
        files.push(relative);
      }
    }
    if (into.paths.length + files.length > MAX_IGNORED_ENTRIES) {
      into.overLimit = true;
      return;
    }
    yield* Effect.forEach(
      files,
      (file) =>
        fs.lstat(path.join(top, file)).pipe(
          Effect.map((stat) => {
            into.paths.push(file);
            into.files += 1;
            into.bytes += Number(stat.size);
          }),
          // Removed since the folder was read.
          Effect.ignore,
        ),
      { concurrency: 16, discard: true },
    );
    if (into.bytes > MAX_IGNORED_BYTES) {
      into.overLimit = true;
      return;
    }
  }
});

/**
 * What a move of the thread in `cwd` leaves behind, with sizes. Sizing stops at the move's limits
 * and at a total budget, so a huge tree costs seconds at most.
 */
export const survey = Effect.fn("HandoffIgnored.survey")(function* (
  cwd: string,
  remembered: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const top = yield* checkoutTop(cwd);
  const { wanted, generated, more } = yield* listIgnored(top);
  const deadline = (yield* Clock.currentTimeMillis) + MAX_SURVEY_MS;
  const rows: Array<ThreadHandoffIgnoredFile> = [];
  let visited = 0;
  let truncated = more;
  const flags = (row: string) => ({
    ...(isSecretPath(row) ? { secret: true as const } : {}),
    ...(isGenerated(row) ? { generated: true as const } : {}),
    ...(remembered.includes(row) && !isSecretPath(row) ? { remembered: true as const } : {}),
  });
  const measureFile = Effect.fnUntraced(function* (row: string) {
    const stat = yield* fs.lstat(path.join(top, row)).pipe(Effect.orElseSucceed(() => undefined));
    // A link cannot move; the moved thread names it.
    if (stat?.type !== "File") return;
    const byteLength = Number(stat.size);
    rows.push({
      path: row,
      kind: "file",
      byteLength,
      fileCount: 1,
      measured: true,
      ...(byteLength > MAX_IGNORED_BYTES ? { tooLarge: true as const } : {}),
      ...flags(row),
    });
  });
  const measureFolder = Effect.fnUntraced(function* (row: string) {
    const found = newWalk();
    const left = deadline - (yield* Clock.currentTimeMillis);
    const finished =
      left > 0 && visited < MAX_SURVEY_ENTRIES
        ? (yield* walkFolder(top, row, isSecretPath(row) ? [row] : [], found).pipe(
            Effect.timeoutOption(left),
          ))._tag === "Some"
        : false;
    visited += found.paths.length;
    rows.push({
      path: row,
      kind: "directory",
      byteLength: found.bytes,
      fileCount: found.files,
      measured: finished && !found.overLimit,
      ...(found.overLimit ? { tooLarge: true as const } : {}),
      ...flags(row),
    });
    return found.secrets;
  });
  for (const listed of [...wanted, ...generated]) {
    if (rows.length >= MAX_ROWS) {
      truncated = true;
      break;
    }
    const row = listed.replace(/\/$/, "");
    if (row === listed) {
      yield* measureFile(row);
      continue;
    }
    const secrets = yield* measureFolder(row);
    // Dependencies ship certificates and test keys that nobody picks one by one.
    if (isGenerated(row)) continue;
    for (const secret of secrets) {
      if (rows.length >= MAX_ROWS) {
        truncated = true;
        break;
      }
      if (secret.kind === "file") yield* measureFile(secret.path);
      else yield* measureFolder(secret.path);
    }
  }
  return {
    files: rows,
    truncated,
    maxBytes: MAX_IGNORED_BYTES,
  } satisfies ThreadHandoffIgnoredFiles;
});

/** The picks that no other pick already holds. */
const outermost = (picks: ReadonlyArray<string>) =>
  [...new Set(picks)].filter(
    (pick) => !picks.some((other) => other !== pick && isWithin(pick, other)),
  );

/** Reads the picked paths, without following a link anywhere on the way. */
const collect = Effect.fn("HandoffIgnored.collect")(function* (
  top: string,
  picks: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = newWalk();
  for (const pick of outermost(picks)) {
    const names = pick.split("/");
    if (names.some(invalidName)) {
      return yield* new ThreadHandoffError({
        reason: "refused",
        message: `"${pick}" cannot be brought along.`,
      });
    }
    let type: FileSystem.File.Type | undefined = "Directory";
    let bytes = 0;
    for (let depth = 1; depth <= names.length && type === "Directory"; depth++) {
      const stat = yield* fs
        .lstat(path.join(top, ...names.slice(0, depth)))
        .pipe(Effect.orElseSucceed(() => undefined));
      type = stat?.type;
      bytes = Number(stat?.size ?? 0);
      if (depth < names.length && type !== "Directory") type = undefined;
    }
    if (type === "Directory") {
      yield* walkFolder(top, pick, picks, found);
    } else if (type === "File") {
      found.paths.push(pick);
      found.files += 1;
      found.bytes += bytes;
    } else {
      found.unsupported.push(pick);
    }
    if (
      found.overLimit ||
      found.bytes > MAX_IGNORED_BYTES ||
      found.paths.length > MAX_IGNORED_ENTRIES
    ) {
      return yield* new ThreadHandoffError({
        reason: "refused",
        message:
          "The ignored files to bring are over the move limit of 500 MB or 20,000 files and folders. Pick fewer, then move again.",
      });
    }
  }
  return found;
});

/** Packs the picks into one tar in `outDir`, or null when none of them exists any more. */
export const pack = Effect.fn("HandoffIgnored.pack")(function* (
  cwd: string,
  picks: ReadonlyArray<string>,
  outDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const top = yield* checkoutTop(cwd);
  const { paths } = yield* collect(top, picks);
  if (paths.length === 0) return null;
  const archivePath = path.join(outDir, "ignored.tar");
  const failed = (cause?: unknown) =>
    new ThreadHandoffError({
      reason: "failed",
      message:
        "Could not pack the ignored files. One of them may have changed meanwhile. Move the thread again.",
      ...(cause === undefined ? {} : { cause }),
    });
  let replaced = false;
  yield* Effect.tryPromise({
    try: () =>
      Tar.create(
        {
          cwd: top,
          file: archivePath,
          noDirRecurse: true,
          portable: true,
          strict: true,
          filter: (_, stat) => {
            if (!("isFile" in stat) || (!stat.isFile() && !stat.isDirectory())) {
              replaced = true;
              return false;
            }
            // Tar would store a second hardlink as a link, which the other side refuses.
            stat.nlink = 1;
            return true;
          },
        },
        // The root comes first so the receiver can tell a plain tar; "./" keeps a leading @ literal.
        ["./", ...paths.map((entry) => `./${entry}`)],
      ),
    catch: failed,
  });
  if (replaced) return yield* failed();
  const hash = yield* fs.stream(archivePath).pipe(
    Stream.runFold(
      () => NodeCrypto.createHash("sha256"),
      (digest, chunk) => digest.update(chunk),
    ),
    Effect.mapError(failed),
  );
  const { size } = yield* fs.stat(archivePath).pipe(Effect.mapError(failed));
  return { archivePath, sizeBytes: Number(size), sha256: hash.digest("hex") };
});

/** Up to `MAX_NAMED` paths, one per line. */
const named = (paths: ReadonlyArray<string>, more = false) => {
  const rest = paths.length - MAX_NAMED;
  return [
    ...paths.slice(0, MAX_NAMED).map((path) => `- ${path}`),
    ...(rest > 0 ? [`- and ${rest} more`] : more ? ["- and more"] : []),
  ].join("\n");
};

/** Tells the moved thread which ignored files stayed, where, and what came along. */
export const leftBehindMessage = (input: {
  readonly machine: string;
  readonly folder: string;
  readonly left: ReadonlyArray<string>;
  readonly more?: boolean;
  readonly generated?: ReadonlyArray<string>;
  readonly unsupported?: ReadonlyArray<string>;
  readonly brought?: ReadonlyArray<string>;
}): string | undefined => {
  const { left, generated = [], unsupported = [], brought = [] } = input;
  const sections = [
    ...(left.length === 0 ? [] : [named(left, input.more)]),
    ...(unsupported.length === 0
      ? []
      : [`Links, special files and nested repositories cannot move:\n${named(unsupported)}`]),
    ...(generated.length === 0
      ? []
      : [`Dependencies, build output and caches, which can be made again:\n${named(generated)}`]),
  ];
  if (sections.length === 0) return undefined;
  return [
    `Some git-ignored files did not move with this thread. They are still on ${input.machine}, in ${input.folder}:`,
    ...sections,
    ...(brought.length === 0 ? [] : [`These ignored files did move:\n${named(brought)}`]),
  ]
    .join("\n\n")
    .slice(0, MAX_MESSAGE_CHARS);
};

/** What a move bringing `picks` leaves in `cwd`'s checkout, in words for the moved thread. */
export const describeLeft = Effect.fn("HandoffIgnored.describeLeft")(function* (
  cwd: string,
  picks: ReadonlyArray<string>,
  machine: string,
) {
  const top = yield* checkoutTop(cwd);
  const { wanted, generated, more } = yield* listIgnored(top);
  const found = yield* collect(top, picks);
  const stays = (path: string) => !picks.includes(path.replace(/\/$/, ""));
  return leftBehindMessage({
    machine,
    folder: top,
    left: [
      ...wanted.filter(stays),
      ...found.secrets.map(({ path, kind }) => (kind === "directory" ? `${path}/` : path)),
    ],
    more,
    generated: generated.filter(stays),
    unsupported: found.unsupported,
    brought: outermost(picks).filter((pick) => found.paths.includes(pick)),
  });
});

/** The picks worth ticking again next time: none that look secret, plus what this checkout lacks. */
export const remember = Effect.fn("HandoffIgnored.remember")(function* (
  cwd: string,
  picks: ReadonlyArray<string>,
  previous: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const top = yield* checkoutTop(cwd);
  const elsewhere = yield* Effect.filter(previous, (entry) =>
    fs.exists(path.join(top, entry)).pipe(
      Effect.map((exists) => !exists),
      Effect.orElseSucceed(() => false),
    ),
  );
  return [...new Set([...picks.filter((pick) => !isSecretPath(pick)), ...elsewhere])].slice(0, 50);
});

const refusal = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const UNSAFE = refusal("The ignored files could not be unpacked safely.");
const COLLIDES = refusal(
  "The destination cannot preserve all file names in the ignored files. Check for names that differ only by case.",
);

/**
 * Unpacks the uploaded `parts` into `worktree`, trusting nothing the sender says. Refuses the
 * whole archive for a link, a special file or a path outside the worktree. A path already taken
 * there is left as it is; resolves to those paths.
 */
export const unpack = Effect.fn("HandoffIgnored.unpack")(function* (
  parts: ReadonlyArray<string>,
  archive: ThreadHandoffIgnoredArchive,
  worktree: string,
) {
  const path = yield* Path.Path;
  if (archive.sizeBytes > MAX_ARCHIVE_BYTES) return yield* UNSAFE;
  const freeDiskBytes = yield* FreeDiskBytes;
  const freeBytes = yield* freeDiskBytes(worktree);
  if (freeBytes < archive.sizeBytes + LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES) {
    return yield* refusal(
      "The other machine does not have enough disk space for the ignored files.",
    );
  }

  const written = new Map<string, number>();
  const kept: Array<string> = [];
  const seen = new Set<string>();
  const realFolders = new Set<string>();
  let bytes = 0;
  let refused = false;
  let collided = false;

  const stat = (relative: string) =>
    NodeFS.lstatSync(path.join(worktree, relative), { throwIfNoEntry: false });
  // Where `.git` also answers as `.GIT`, two names in the archive can be one file. The second would
  // look like a file that was already there, so these are compared by name, not on disk.
  const foldsCase = stat(".GIT") !== undefined;
  const spellings = new Map<string, string>();
  const sharesName = (names: ReadonlyArray<string>) =>
    names.some((_, index) => {
      const spelled = names.slice(0, index + 1).join("/");
      const key = spelled.normalize("NFC").toLowerCase();
      const first = spellings.get(key) ?? spelled;
      spellings.set(key, first);
      return first !== spelled;
    });
  /** Whether something other than a real folder sits above `relative`. */
  const parentTaken = (names: ReadonlyArray<string>) => {
    for (let depth = 1; depth < names.length; depth++) {
      const folder = names.slice(0, depth).join("/");
      if (realFolders.has(folder)) continue;
      const found = stat(folder);
      if (found === undefined) return false;
      if (!found.isDirectory()) return true;
      realFolders.add(folder);
    }
    return false;
  };

  const extract = async () => {
    const extractor = Tar.extract({
      cwd: worktree,
      strict: true,
      preserveOwner: false,
      keep: true,
      zstd: false,
      brotli: false,
      filter: (name, entry) => {
        const relative = name.replace(/^\.\//, "").replace(/\/$/, "");
        if (relative === "" && "type" in entry && entry.type === "Directory") return false;
        const names = relative.split("/");
        bytes += entry.size;
        if (
          !("type" in entry) ||
          (entry.type !== "File" && entry.type !== "Directory") ||
          names.some(invalidName) ||
          seen.has(relative) ||
          seen.size >= MAX_IGNORED_ENTRIES ||
          bytes > MAX_IGNORED_BYTES
        ) {
          refused = true;
        }
        if (!refused && foldsCase && sharesName(names)) {
          collided = true;
          refused = true;
        }
        // Read on after a refusal, so no write is still under way when the worktree goes.
        if (refused || !("type" in entry)) return false;
        seen.add(relative);
        const existing = parentTaken(names) ? "taken" : stat(relative);
        if (existing !== undefined) {
          if (existing === "taken" || entry.type === "File" || !existing.isDirectory()) {
            kept.push(relative);
          }
          return false;
        }
        // Always the owner's to read, write and remove, whatever mode it was sent with.
        entry.mode = ((entry.mode ?? 0) & 0o777) | (entry.type === "Directory" ? 0o700 : 0o600);
        if (entry.type === "File") written.set(relative, entry.size);
        return true;
      },
    });
    let settled = false;
    const closed = new Promise<void>((resolve, reject) => {
      extractor.once("close", () => resolve());
      extractor.on("error", reject);
    }).finally(() => {
      settled = true;
    });
    // Awaited below; an error before that must not count as unhandled.
    closed.catch(() => undefined);
    const hash = NodeCrypto.createHash("sha256");
    let received = 0;
    try {
      for (const part of parts) {
        for await (const chunk of NodeFS.createReadStream(part) as AsyncIterable<Buffer>) {
          // Pack always starts with "./". Anything else could be compressed, which tar would detect.
          if (received === 0 && (chunk[0] !== 0x2e || chunk[1] !== 0x2f)) throw UNSAFE;
          received += chunk.byteLength;
          if (settled || received > archive.sizeBytes) throw UNSAFE;
          hash.update(chunk);
          if (!extractor.write(chunk)) {
            await Promise.race([
              new Promise<void>((resolve) => extractor.once("drain", () => resolve())),
              closed,
            ]);
          }
        }
      }
    } catch (cause) {
      // Entries already read may still be on their way to disk, and the worktree goes next.
      if (!settled) extractor.end();
      await closed.catch(() => undefined);
      throw cause;
    }
    extractor.end();
    await closed;
    if (collided) throw COLLIDES;
    if (refused || received !== archive.sizeBytes || hash.digest("hex") !== archive.sha256) {
      throw UNSAFE;
    }
  };
  yield* Effect.tryPromise({
    try: extract,
    catch: (cause) => ({ cause, refusal: cause === COLLIDES ? COLLIDES : UNSAFE }),
  }).pipe(
    Effect.uninterruptible,
    Effect.tapError(({ cause }) => Effect.logWarning("handoff.ignored-files-refused", { cause })),
    Effect.mapError(({ refusal }) => refusal),
  );

  // The disk has the last word on which names are one file, and on what was written.
  const inodes = new Set<bigint>();
  yield* Effect.forEach(
    written,
    ([relative, size]) =>
      Effect.tryPromise({
        try: () => NodeFSP.lstat(path.join(worktree, relative), { bigint: true }),
        catch: () => UNSAFE,
      }).pipe(
        Effect.flatMap((file) => {
          if (file.ino !== 0n && inodes.has(file.ino)) return Effect.fail(COLLIDES);
          if (!file.isFile() || file.size !== BigInt(size)) return Effect.fail(UNSAFE);
          inodes.add(file.ino);
          return Effect.void;
        }),
      ),
    { concurrency: 16, discard: true },
  );
  return kept;
});

/** Tells the moved thread which files were already there and won over the ones it brought. */
export const keptMessage = (kept: ReadonlyArray<string>) =>
  `These ignored files already existed in this checkout and were not replaced. The moved thread's versions are still on the machine it came from:\n\n${named(kept)}`;
