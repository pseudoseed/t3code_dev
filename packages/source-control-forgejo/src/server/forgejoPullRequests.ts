import { PositiveInt, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind, type ChangeRequest } from "@t3tools/contracts/sourceControl";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Forgejo marks a draft by its title; these are its default `WORK_IN_PROGRESS_PREFIXES`. */
const FORGEJO_WIP_PREFIX = /^\s*(?:\[WIP\]|WIP:)\s*/iu;

/** Forgejo truncates pull request titles to 255 UTF-8 bytes on create and edit. */
export const FORGEJO_TITLE_MAX_BYTES = 255;

export const isForgejoWipTitle = (title: string): boolean => FORGEJO_WIP_PREFIX.test(title);

export const addForgejoWipPrefix = (title: string): string =>
  isForgejoWipTitle(title) ? title : `WIP: ${title.trimStart()}`;

export const stripForgejoWipPrefix = (title: string): string =>
  title.replace(FORGEJO_WIP_PREFIX, "");

export const exceedsForgejoTitleByteLimit = (title: string): boolean =>
  Buffer.byteLength(title, "utf8") > FORGEJO_TITLE_MAX_BYTES;

export interface NormalizedForgejoPullRequestRecord {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly baseRefName: string;
  readonly headRefName: string;
  readonly state: "open" | "closed" | "merged";
  readonly updatedAt: Option.Option<DateTime.Utc>;
  readonly headSha?: string;
  readonly closedAt: string | null;
  readonly mergedAt: string | null;
  readonly isCrossRepository?: boolean;
  readonly headRepositoryNameWithOwner?: string | null;
  readonly headRepositoryOwnerLogin?: string | null;
}

export const ForgejoRepoRefSchema = Schema.Struct({
  full_name: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  clone_url: Schema.optional(Schema.NullOr(Schema.String)),
  ssh_url: Schema.optional(Schema.NullOr(Schema.String)),
  default_branch: Schema.optional(Schema.NullOr(Schema.String)),
  owner: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        login: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
      }),
    ),
  ),
});

export const ForgejoPullBranchSchema = Schema.Struct({
  ref: TrimmedNonEmptyString,
  label: Schema.optional(Schema.String),
  sha: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.NullOr(ForgejoRepoRefSchema)),
});

// Once a pull request's head branch is deleted, Forgejo reports `ref` as `refs/pull/<N>/head`
// and keeps the branch name only in `label`. An AGit pull request (`flow` 1) has no branch, only a
// `user/topic` label, and without `repo` (a deleted fork) the label could name any repository's
// branch, so the ref stays in both cases.
export function forgejoHeadBranch(pr: {
  readonly flow?: number | undefined;
  readonly head: {
    readonly ref: string;
    readonly label?: string | undefined;
    readonly repo?: unknown;
  };
}) {
  const { ref, label, repo } = pr.head;
  return ref.startsWith("refs/pull/") && label && repo != null && pr.flow !== 1 ? label : ref;
}

export const ForgejoPullRequestSchema = Schema.Struct({
  number: PositiveInt,
  draft: Schema.optional(Schema.Boolean),
  flow: Schema.optional(Schema.Int),
  closed_at: Schema.optional(Schema.NullOr(Schema.String)),
  merged_at: Schema.optional(Schema.NullOr(Schema.String)),
  title: TrimmedNonEmptyString,
  state: Schema.optional(Schema.NullOr(Schema.String)),
  merged: Schema.optional(Schema.NullOr(Schema.Boolean)),
  html_url: TrimmedNonEmptyString,
  updated_at: Schema.optional(Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)),
  base: ForgejoPullBranchSchema,
  head: ForgejoPullBranchSchema,
});

export const ForgejoPullRequestListSchema = Schema.Array(ForgejoPullRequestSchema);

function trimOptional(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeState(
  state: string | null | undefined,
  merged: boolean | null | undefined,
): "open" | "closed" | "merged" {
  if (merged === true) return "merged";
  return state?.trim().toLowerCase() === "closed" ? "closed" : "open";
}

export function normalizeForgejoPullRequestRecord(
  raw: typeof ForgejoPullRequestSchema.Type,
): NormalizedForgejoPullRequestRecord {
  const headFullName = trimOptional(raw.head.repo?.full_name);
  const baseFullName = trimOptional(raw.base.repo?.full_name);
  const headOwner =
    trimOptional(raw.head.repo?.owner?.login) ??
    (headFullName?.includes("/") ? (headFullName.split("/")[0] ?? null) : null);
  const isCrossRepository =
    headFullName !== null && baseFullName !== null && headFullName !== baseFullName;

  return {
    number: raw.number,
    title: raw.title,
    url: raw.html_url,
    baseRefName: raw.base.ref,
    headRefName: forgejoHeadBranch(raw),
    state: normalizeState(raw.state, raw.merged ?? null),
    ...((raw.head.sha ?? "").trim().length > 0 ? { headSha: (raw.head.sha ?? "").trim() } : {}),
    closedAt: raw.closed_at ?? null,
    mergedAt: raw.merged_at ?? null,
    updatedAt: raw.updated_at ?? Option.none(),
    ...(isCrossRepository ? { isCrossRepository: true } : {}),
    ...(isCrossRepository && headFullName ? { headRepositoryNameWithOwner: headFullName } : {}),
    ...(isCrossRepository && headOwner ? { headRepositoryOwnerLogin: headOwner } : {}),
  };
}

export function toForgejoChangeRequest(raw: typeof ForgejoPullRequestSchema.Type): ChangeRequest {
  return {
    ...normalizeForgejoPullRequestRecord(raw),
    provider: SourceControlProviderKind.make("forgejo"),
    isCrossRepository:
      (raw.head.repo === null && raw.base.repo != null) ||
      (raw.head.repo?.full_name != null &&
        raw.base.repo?.full_name != null &&
        raw.head.repo.full_name.toLowerCase() !== raw.base.repo.full_name.toLowerCase()),
    headRepositoryNameWithOwner: raw.head.repo?.full_name ?? null,
    headRepositoryOwnerLogin: raw.head.repo?.owner?.login ?? null,
    isDraft: raw.draft ?? isForgejoWipTitle(raw.title),
    closedAt: raw.closed_at ?? null,
    mergedAt: raw.merged_at ?? null,
  };
}
