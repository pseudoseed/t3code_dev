import * as Effect from "effect/Effect";

import type * as VcsProcess from "../vcs/VcsProcess.ts";

/**
 * Hands `onPath` each path git ignores in `cwd`, as git prints it: a folder holding nothing but
 * ignored files is one `name/` row, so git never walks into `node_modules`. Paths arrive while
 * git runs, so the caller decides how many to keep. Resolves to whether git could answer.
 */
export const forEachIgnoredPath = (
  vcsProcess: VcsProcess.VcsProcess["Service"],
  cwd: string,
  onPath: (path: string) => void,
): Effect.Effect<boolean> => {
  let pending = Buffer.alloc(0);
  return vcsProcess
    .run({
      operation: "ignoredPaths.forEachIgnoredPath",
      command: "git",
      args: [
        "-c",
        "core.fsmonitor=false",
        "ls-files",
        "--others",
        "--ignored",
        "--exclude-standard",
        "--directory",
        "--no-empty-directory",
        "-z",
      ],
      cwd,
      allowNonZeroExit: true,
      timeoutMs: 10_000,
      maxOutputBytes: 1,
      outputMode: "truncate",
      onStdoutChunk: (chunk) => {
        const buffer = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);
        let start = 0;
        for (let end = buffer.indexOf(0); end !== -1; end = buffer.indexOf(0, start)) {
          if (end > start) onPath(buffer.toString("utf8", start, end));
          start = end + 1;
        }
        pending = buffer.subarray(start);
      },
    })
    .pipe(
      Effect.map((result) => result.exitCode === 0),
      Effect.orElseSucceed(() => false),
    );
};
