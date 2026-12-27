import type { ThreadHandoffIgnoredFile, ThreadHandoffIgnoredFiles } from "@t3tools/contracts/rpc";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import { formatAttachmentSize } from "./state/attachments.ts";

export interface HandoffIgnoredRow {
  readonly path: string;
  /** The path as shown: folders end in a slash. */
  readonly label: string;
  readonly detail: string;
  readonly picked: boolean;
  readonly disabled: boolean;
}

export interface HandoffIgnoredFilesView {
  readonly rows: ReadonlyArray<HandoffIgnoredRow>;
  /** Dependencies and build output, listed apart so they do not bury the rest. */
  readonly generated: ReadonlyArray<HandoffIgnoredRow>;
  readonly generatedLabel: string;
  readonly note: string;
  /** What is picked, or null when nothing is. */
  readonly summary: string | null;
  /** Why the move cannot carry what is picked. */
  readonly problem: string | null;
  /** What to pass to the move; undefined when the other machine cannot take ignored files. */
  readonly bring: ReadonlyArray<string> | undefined;
}

function rowDetail(file: ThreadHandoffIgnoredFile, resolve: M, locale: string | undefined) {
  const size = formatAttachmentSize(file.byteLength, resolve, locale);
  const measure = file.tooLarge
    ? resolve(msg("Too large to bring"))
    : file.measured
      ? size
      : file.byteLength === 0
        ? resolve(msg("Size unknown"))
        : resolve(msg`At least ${{ size }}`);
  return [
    measure,
    ...(file.kind === "directory" && file.measured
      ? [
          resolve(
            msg`${plural(
              { count: file.fileCount },
              {
                one: part`${{ count: file.fileCount }} file`,
                other: part`${{ count: file.fileCount }} files`,
              },
            )}`,
          ),
        ]
      : []),
    ...(file.secret ? [resolve(msg("May hold secrets"))] : []),
  ].join(" · ");
}

/**
 * The ignored files a move leaves behind, as every client's move screen and card show them.
 * `choices` holds what the user changed; everything else keeps its starting state.
 */
export function handoffIgnoredFilesView(input: {
  readonly listing: ThreadHandoffIgnoredFiles;
  readonly choices: ReadonlyMap<string, boolean>;
  /** The machine the thread goes to, and whether its version takes ignored files. */
  readonly target: { readonly label: string; readonly takesIgnoredFiles: boolean } | undefined;
  readonly resolve?: M;
  readonly locale: string | undefined;
}): HandoffIgnoredFilesView {
  const { listing, choices, target, locale, resolve = mSource } = input;
  const refused = target !== undefined && !target.takesIgnoredFiles;
  const picked = refused
    ? []
    : listing.files.filter(
        (file) =>
          file.tooLarge !== true &&
          // A secret takes a click every time.
          (choices.get(file.path) ?? (file.remembered === true && file.secret !== true)),
      );
  const pickedPaths = new Set(picked.map((file) => file.path));
  const toRow = (file: ThreadHandoffIgnoredFile): HandoffIgnoredRow => ({
    path: file.path,
    label: file.kind === "directory" ? `${file.path}/` : file.path,
    detail: rowDetail(file, resolve, locale),
    picked: pickedPaths.has(file.path),
    disabled: refused || file.tooLarge === true,
  });
  const generated = listing.files.filter((file) => file.generated === true);
  const bytes = picked.reduce((total, file) => total + file.byteLength, 0);
  const note = refused
    ? resolve(
        msg`Git ignores these, so they stay on this machine. Update PseudoCode on ${{ machine: target.label }} to bring them.`,
      )
    : resolve(msg("Git ignores these, so they stay on this machine unless you pick them."));
  return {
    rows: listing.files.filter((file) => file.generated !== true).map(toRow),
    generated: generated.map(toRow),
    generatedLabel: resolve(msg`Dependencies and build output (${{ count: generated.length }})`),
    note: listing.truncated ? `${note} ${resolve(msg("There are more than listed here."))}` : note,
    summary:
      picked.length === 0
        ? null
        : resolve(
            msg`${{ count: picked.length }} picked · ${{ size: formatAttachmentSize(bytes, resolve, locale) }}`,
          ),
    problem:
      bytes > listing.maxBytes
        ? resolve(
            msg`A move brings up to ${{ size: formatAttachmentSize(listing.maxBytes, resolve, locale) }} of ignored files. Pick fewer.`,
          )
        : null,
    bring: refused ? undefined : [...pickedPaths],
  };
}
