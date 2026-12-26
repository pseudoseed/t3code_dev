import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { ForgejoApiInput } from "./ForgejoCli.ts";

import { ForgejoCli, ForgejoCliError } from "./ForgejoCli.ts";
import * as ForgejoPullRequestApi from "./ForgejoPullRequestApi.ts";
import * as ForgejoPullRequestProvider from "./ForgejoPullRequestProvider.ts";

const layer = it.layer(Layer.mock(ForgejoCli)({}));

function apiError(status?: number) {
  return new ForgejoPullRequestApi.ForgejoPullRequestApiError({
    operation: "listChangeRequests",
    detail: "Forgejo said no.",
    ...(status === undefined ? {} : { status }),
  });
}

it("treats a refused token as the instance not being set up", () => {
  // A token with too few scopes is refused with 403, and the fix is the same as for 401: sign
  // in again with the access this needs. Both therefore report as unauthenticated rather than
  // as one request having gone wrong.
  assert.deepStrictEqual(ForgejoPullRequestProvider.forgejoProviderFailure(apiError(401)), {
    reason: "unauthenticated",
  });
  assert.deepStrictEqual(ForgejoPullRequestProvider.forgejoProviderFailure(apiError(403)), {
    reason: "unauthenticated",
  });
  assert.deepStrictEqual(ForgejoPullRequestProvider.forgejoProviderFailure(apiError(429)), {
    reason: "rate-limited",
  });
  assert.deepStrictEqual(ForgejoPullRequestProvider.forgejoProviderFailure(apiError(404)), {
    reason: "failed",
  });
  assert.deepStrictEqual(ForgejoPullRequestProvider.forgejoProviderFailure(apiError()), {
    reason: "failed",
  });
});

it.effect(
  "keeps draft conversion, automatic merge and line replies on the shared fj/tea transport",
  () => {
    const requests: ForgejoApiInput[] = [];
    let title = "WIP: Keep review features";
    return Effect.gen(function* () {
      const provider = yield* ForgejoPullRequestProvider.make;
      const target = { cwd: "/repo", host: "forgejo.test", repository: "acme/web", number: 7 };
      yield* provider.runAction({ ...target, action: "ready" });
      yield* provider.runAction({ ...target, action: "enable-auto-merge", mergeMethod: "squash" });
      yield* provider.runAction({ ...target, action: "disable-auto-merge" });
      yield* provider.replyToThread({ ...target, threadId: "12:src/app.ts", body: "Follow-up" });
      const writes = requests.filter(
        (request) => request.method !== undefined && request.method !== "GET",
      );
      assert.deepStrictEqual(
        writes.map(({ method, path, body }) => ({ method, path, body })),
        [
          {
            method: "PATCH",
            path: "repos/acme/web/pulls/7",
            body: { title: "Keep review features" },
          },
          {
            method: "POST",
            path: "repos/acme/web/pulls/7/merge",
            body: {
              Do: "squash",
              delete_branch_after_merge: false,
              merge_when_checks_succeed: true,
            },
          },
          { method: "DELETE", path: "repos/acme/web/pulls/7/merge", body: undefined },
          {
            method: "POST",
            path: "repos/acme/web/pulls/7/reviews/21/comments",
            body: { path: "src/app.ts", body: "Follow-up", new_position: 12 },
          },
        ],
      );
    }).pipe(
      Effect.provide(
        Layer.mock(ForgejoCli)({
          api: (input) => {
            requests.push(input);
            if (input.method === "PATCH") title = (input.body as { title: string }).title;
            const reviews = input.path.startsWith("repos/acme/web/pulls/7/reviews?")
              ? input.path.includes("page=1&")
                ? [{ id: 21, state: "COMMENT" }]
                : []
              : input.path === "repos/acme/web/pulls/7/reviews/21/comments"
                ? [{ id: 31, path: "src/app.ts", position: 12 }]
                : undefined;
            if (reviews !== undefined) return Effect.succeed(output(JSON.stringify(reviews)));
            return Effect.succeed({
              exitCode: ChildProcessSpawner.ExitCode(0),
              stdout: JSON.stringify(
                input.path === "repos/acme/web"
                  ? { full_name: "acme/web" }
                  : {
                      number: 7,
                      title,
                      body: "",
                      html_url: "https://forgejo.test/acme/web/pulls/7",
                      user: { login: "chris" },
                      state: "open",
                      merged: false,
                      head: { ref: "feature", sha: "head", repo: null },
                      base: { ref: "main", sha: "base", repo: null },
                      created_at: "2026-09-01T00:00:00Z",
                      updated_at: "2026-09-01T00:00:00Z",
                      closed_at: null,
                      merged_at: null,
                      labels: [],
                    },
              ),
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
            });
          },
        }),
      ),
    );
  },
);

it.effect(
  "searches pull request descriptions without repeating filtered rows on the next page",
  () => {
    const rows = [1, 2, 3, 4].map((number) => ({
      number,
      title: "Change",
      body: number % 2 === 0 ? "Repair reconnect" : "Unrelated",
      state: "open",
      merged: false,
      html_url: `https://forgejo.test/acme/web/pulls/${number}`,
      user: { login: "chris" },
      head: { ref: "feature", sha: "head", repo: null },
      base: { ref: "main", sha: "base", repo: null },
      created_at: "2026-09-01T00:00:00Z",
      updated_at: "2026-09-01T00:00:00Z",
      closed_at: null,
      merged_at: null,
      labels: [],
    }));
    return Effect.gen(function* () {
      const provider = yield* ForgejoPullRequestProvider.make;
      const target = {
        cwd: "/repo",
        host: "forgejo.test",
        repository: "acme/web",
        state: "open" as const,
        involvement: "all" as const,
        viewer: "chris",
        query: "reconnect",
        limit: 1,
      };
      const first = yield* provider.listChangeRequests(target);
      assert.deepStrictEqual(
        first.items.map((row) => row.number),
        [2],
      );
      assert.strictEqual(first.cursorAdvance, 2);
      assert.strictEqual(first.truncated, true);
      const second = yield* provider.listChangeRequests({
        ...target,
        cursor: { delivered: 2, updatedBefore: "2026-09-01T00:00:00Z" },
      });
      assert.deepStrictEqual(
        second.items.map((row) => row.number),
        [4],
      );
      assert.strictEqual(second.cursorAdvance, 2);
      assert.strictEqual(second.truncated, false);
    }).pipe(
      Effect.provide(
        Layer.mock(ForgejoCli)({
          api: () =>
            Effect.succeed({
              exitCode: ChildProcessSpawner.ExitCode(0),
              stdout: JSON.stringify(rows),
              stderr: 'link: <https://forgejo.test/>; rel="last"',
              stdoutTruncated: false,
              stderrTruncated: false,
            }),
        }),
      ),
    );
  },
);

layer("declares what Forgejo can do", (it) => {
  it.effect("offers no conversation resolution, because Forgejo exposes no route for it", () =>
    Effect.gen(function* () {
      const provider = yield* ForgejoPullRequestProvider.make;
      assert.strictEqual(provider.kind, "forgejo");
      assert.strictEqual(provider.capabilities.review.resolve, false);
      // Everything else on a review is there.
      assert.strictEqual(provider.capabilities.review.inlineComment, true);
      assert.strictEqual(provider.capabilities.review.reply, true);
      assert.deepStrictEqual(provider.capabilities.review.verdicts, [
        "comment",
        "approve",
        "request-changes",
      ]);
    }),
  );

  it.effect("offers both ways of bringing a stale branch up to date", () =>
    Effect.gen(function* () {
      const provider = yield* ForgejoPullRequestProvider.make;
      assert.deepStrictEqual(provider.capabilities.updateMethods, ["merge", "rebase"]);
      assert.deepStrictEqual(provider.capabilities.mergeMethods, [
        "merge",
        "squash",
        "rebase",
        "fast-forward",
      ]);
      assert.ok(provider.capabilities.actions.includes("enable-auto-merge"));
      assert.strictEqual(provider.capabilities.reactions, true);
    }),
  );

  it.effect("refuses to resolve a conversation if it is ever asked to", () =>
    Effect.gen(function* () {
      const provider = yield* ForgejoPullRequestProvider.make;
      const exit = yield* Effect.exit(
        provider.setThreadResolution({
          cwd: "/repo",
          host: "git.example.org",
          repository: "acme/web",
          number: 7,
          threadId: "12:src/app.ts",
          resolved: true,
        }),
      );
      assert.strictEqual(exit._tag, "Failure");
    }),
  );
});

const reference = {
  cwd: "/repo",
  repository: "acme/project",
  host: "https://forgejo.example.com",
  number: 42,
};
const output = (stdout: string) => ({
  exitCode: ChildProcessSpawner.ExitCode(0),
  stdout,
  stderr: "",
  stdoutTruncated: false,
  stderrTruncated: false,
});
const cliError = (detail: string, httpStatus?: number) =>
  new ForgejoCliError({
    command: "fj",
    cwd: reference.cwd,
    detail,
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(httpStatus === 403 ? { reason: "forbidden" as const } : {}),
  });
const repository = (deleteBranch: boolean | undefined) => ({
  full_name: "acme/project",
  default_branch: "main",
  default_delete_branch_after_merge: deleteBranch,
});
const headRepository = { full_name: "acme/project", default_branch: "main", push: true };
const pullRequest = (input: {
  readonly merged?: boolean;
  readonly ref?: string;
  readonly head?: { full_name: string; default_branch: string; push: boolean } | null;
}) => {
  const head = input.head === undefined ? headRepository : input.head;
  return {
    number: reference.number,
    title: "Change",
    body: null,
    html_url: "https://forgejo.example.com/acme/project/pulls/42",
    user: { login: "author" },
    state: input.merged ? "closed" : "open",
    merged: input.merged ?? false,
    head: {
      ref: input.ref ?? "feature",
      sha: "head",
      repo:
        head === null
          ? null
          : {
              full_name: head.full_name,
              default_branch: head.default_branch,
              permissions: { push: head.push, admin: false },
            },
    },
    base: { ref: "main", sha: "base", repo: { full_name: "acme/project" } },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    closed_at: null,
    merged_at: null,
    labels: [],
  };
};
const isForgejoCliError = Schema.is(ForgejoCliError);
const REPO_PATH = "repos/acme/project";
const PULL_PATH = "repos/acme/project/pulls/42";
const MERGE_PATH = "repos/acme/project/pulls/42/merge";

it.effect("keeps branch-policy checks on both summary and detail reads", () => {
  const requests: ForgejoApiInput[] = [];
  return Effect.gen(function* () {
    const provider = yield* ForgejoPullRequestProvider.make;
    if (!provider.getChangeRequestChecks) return yield* Effect.die("checks read missing");
    const summary = yield* provider.getChangeRequestChecks(reference);
    const detail = yield* provider.getChangeRequest(reference);
    for (const result of [summary, detail]) {
      expect(
        result.checks.map(({ name, status, required }) => ({ name, status, required })),
      ).toEqual([
        { name: "optional", status: "failure", required: undefined },
        { name: "build/linux", status: "success", required: true },
        { name: "security", status: "pending", required: true },
      ]);
    }
    expect(detail.viewerPermissions.actions).toContain("draft");
    expect(detail.viewerPermissions.actions).toContain("enable-auto-merge");
    expect(requests.filter(({ path }) => path === `${REPO_PATH}/branches/main`)).toHaveLength(2);
  }).pipe(
    Effect.provide(
      Layer.mock(ForgejoCli)({
        api: (request) => {
          requests.push(request);
          const uri = new URL(request.path, "https://forgejo.example.com/");
          const endpoint = uri.pathname.slice(1);
          let body: unknown;
          switch (endpoint) {
            case PULL_PATH:
              body = pullRequest({});
              break;
            case REPO_PATH:
              body = { ...repository(true), permissions: { push: true, admin: false } };
              break;
            case "user":
              body = { login: "reviewer" };
              break;
            case `${REPO_PATH}/branches/main`:
              body = { enable_status_check: true, status_check_contexts: ["build/*", "security"] };
              break;
            case `${REPO_PATH}/statuses/head`:
              body =
                uri.searchParams.get("page") === "1"
                  ? ["build/linux", "optional"].map((context) => ({
                      context,
                      status: context === "optional" ? "failure" : "success",
                      description: null,
                      target_url: null,
                      updated_at: "2026-01-01T00:00:00Z",
                    }))
                  : [];
              break;
            case "repos/acme/project/issues/42/timeline":
              body = [];
              break;
            default:
              return Effect.die(`unexpected request ${request.path}`);
          }
          return Effect.succeed(output(JSON.stringify(body)));
        },
      }),
    ),
  );
});

it.effect("bounds commit payloads while preserving timeline and file revisions", () => {
  const requests: ForgejoApiInput[] = [];
  const commit = {
    sha: "commit-1",
    author: { login: "author" },
    commit: { message: "Fix reconnect", committer: { date: "2026-01-01T00:00:00Z" } },
    parents: [{ sha: "parent-1" }],
  };
  // A push to the commented line moved `updated_at`; nobody edited the comment.
  const reviewComment = {
    id: 501,
    body: "Verify the old token first",
    user: { login: "review-bot" },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:15:00Z",
    path: "src/app.ts",
    position: 62,
    original_position: 0,
    commit_id: "commit-1",
    original_commit_id: "",
    resolver: null,
  };
  return Effect.gen(function* () {
    const provider = yield* ForgejoPullRequestProvider.make;
    const activity = yield* provider.getChangeRequestActivity(reference);
    expect(activity.commits.map(({ oid }) => oid)).toEqual(["commit-1"]);
    for (const comments of [activity.comments, activity.reviewThreads[0]?.comments ?? []]) {
      const comment = comments.find(({ id }) => id === "501");
      expect(comment?.createdAt).toBe("2026-01-01T00:00:00.000Z");
      expect(comment?.editedAt).toBeUndefined();
    }
    if (!provider.getDiffFileContents) return yield* Effect.die("file contents read missing");
    const contents = yield* provider.getDiffFileContents({
      ...reference,
      commit: "commit-1",
      oldPath: "src/app.ts",
      newPath: "src/app.ts",
      changeType: "change",
    });
    expect(contents).toEqual({ oldContents: "before", newContents: "after" });
    const commitReads = requests.filter(({ path }) => path.includes("/commits"));
    expect(commitReads).toHaveLength(3);
    for (const { path } of commitReads) {
      const query = new URL(path, "https://forgejo.example.com/").searchParams;
      expect(query.get("files")).toBe("false");
      expect(query.get("verification")).toBe("false");
    }
  }).pipe(
    Effect.provide(
      Layer.mock(ForgejoCli)({
        api: (request) => {
          requests.push(request);
          const uri = new URL(request.path, "https://forgejo.example.com/");
          const endpoint = uri.pathname.slice(1);
          let body: unknown;
          switch (endpoint) {
            case PULL_PATH:
              body = pullRequest({});
              break;
            case "user":
              body = { login: "reviewer" };
              break;
            case `${PULL_PATH}/commits`:
              body = uri.searchParams.get("page") === "1" ? [commit] : [];
              break;
            case `${REPO_PATH}/git/commits/commit-1`:
              body = commit;
              break;
            case `${REPO_PATH}/contents/src/app.ts`:
              body = {
                encoding: "base64",
                content: Buffer.from(
                  uri.searchParams.get("ref") === "parent-1" ? "before" : "after",
                ).toString("base64"),
              };
              break;
            case `${PULL_PATH}/reviews`:
              body =
                uri.searchParams.get("page") === "1"
                  ? [
                      {
                        id: 7,
                        body: "",
                        user: { login: "review-bot" },
                        state: "COMMENT",
                        submitted_at: "2026-01-01T00:00:00Z",
                        comments_count: 1,
                      },
                    ]
                  : [];
              break;
            case `${PULL_PATH}/reviews/7/comments`:
              body = [reviewComment];
              break;
            case `${REPO_PATH}/issues/42/comments`:
            case `${REPO_PATH}/issues/42/reactions`:
            case `${REPO_PATH}/issues/comments/501/reactions`:
              body = [];
              break;
            case "repos/acme/project/issues/42/timeline":
              body = [];
              break;
            default:
              return Effect.die(`unexpected request ${request.path}`);
          }
          return Effect.succeed(output(JSON.stringify(body)));
        },
      }),
    ),
  );
});

it.effect("counts a thread as resolved when Forgejo resolved the comment that opened it", () => {
  // Forgejo puts the resolver on a conversation's first comment only.
  const comment = (id: number, position: number, resolved: boolean) => ({
    id,
    body: `Comment ${id}`,
    user: { login: "review-bot" },
    created_at: "2026-01-01T00:00:00Z",
    path: "src/app.ts",
    position,
    original_position: 0,
    commit_id: "commit-1",
    original_commit_id: "",
    resolver: resolved ? { login: "reviewer" } : null,
  });
  const commentsByReview: Record<string, ReadonlyArray<ReturnType<typeof comment>>> = {
    7: [
      comment(501, 12, true),
      comment(505, 12, false),
      comment(502, 40, false),
      comment(504, 40, false),
    ],
    8: [comment(503, 40, true)],
  };
  return Effect.gen(function* () {
    const provider = yield* ForgejoPullRequestProvider.make;
    const activity = yield* provider.getChangeRequestActivity(reference);
    expect(
      activity.reviewThreads.map(({ id, isResolved, comments }) => ({
        id,
        isResolved,
        comments: comments.map((entry) => entry.id),
      })),
    ).toEqual([
      { id: "12:src/app.ts", isResolved: true, comments: ["501", "505"] },
      { id: "40:src/app.ts", isResolved: false, comments: ["502", "503", "504"] },
    ]);
  }).pipe(
    Effect.provide(
      Layer.mock(ForgejoCli)({
        api: (request) => {
          const uri = new URL(request.path, "https://forgejo.example.com/");
          const endpoint = uri.pathname.slice(1);
          const review = /\/reviews\/(\d+)\/comments$/.exec(endpoint)?.[1];
          const body =
            endpoint === "user"
              ? { login: "reviewer" }
              : review !== undefined
                ? commentsByReview[review]
                : endpoint === `${PULL_PATH}/reviews` && uri.searchParams.get("page") === "1"
                  ? Object.entries(commentsByReview).map(([id, comments]) => ({
                      id: Number(id),
                      body: "",
                      user: { login: "review-bot" },
                      state: "COMMENT",
                      submitted_at: "2026-01-01T00:00:00Z",
                      comments_count: comments.length,
                    }))
                  : [];
          return Effect.succeed(output(JSON.stringify(body)));
        },
      }),
    ),
  );
});

/** Serves the repository, the pull request, and the merge, recording every request. */
const forgejo = (input: {
  readonly repository?: unknown;
  readonly pullRequest?: ReturnType<typeof pullRequest>;
  readonly afterMerge?: ReturnType<typeof pullRequest> | ForgejoCliError;
  readonly merge?: ForgejoCliError;
}) => {
  const requests: ForgejoApiInput[] = [];
  let merged = false;
  const layer = Layer.mock(ForgejoCli)({
    api: (request) => {
      requests.push(request);
      switch (request.path) {
        case REPO_PATH:
          return Effect.succeed(output(JSON.stringify(input.repository ?? repository(true))));
        case PULL_PATH: {
          const pull = merged
            ? (input.afterMerge ?? pullRequest({ merged: true }))
            : (input.pullRequest ?? pullRequest({}));
          return isForgejoCliError(pull)
            ? Effect.fail(pull)
            : Effect.succeed(output(JSON.stringify(pull)));
        }
        case MERGE_PATH:
          merged = true;
          return input.merge ? Effect.fail(input.merge) : Effect.succeed(output(""));
        default:
          return Effect.die(`unexpected request ${request.path}`);
      }
    },
  });
  return { requests, layer };
};

describe("Forgejo merge branch deletion", () => {
  for (const mergeMethod of [undefined, "merge", "squash", "rebase"] as const) {
    it.effect.each([true, false, undefined])(
      `respects repository deletion setting %s when merging with ${mergeMethod ?? "the default"}`,
      (deleteBranch) =>
        Effect.gen(function* () {
          const host = forgejo({ repository: repository(deleteBranch) });
          const provider = yield* ForgejoPullRequestProvider.make.pipe(Effect.provide(host.layer));

          yield* provider.runAction({
            ...reference,
            action: "merge",
            ...(mergeMethod === undefined ? {} : { mergeMethod }),
          });

          expect(host.requests.map((request) => request.path)).toEqual(
            deleteBranch ? [REPO_PATH, PULL_PATH, MERGE_PATH] : [REPO_PATH, MERGE_PATH],
          );
          expect(host.requests[0]).toMatchObject({ ...reference, path: REPO_PATH });
          expect(host.requests[0]?.method ?? "GET").toBe("GET");
          expect(host.requests.at(-1)).toMatchObject({
            ...reference,
            path: MERGE_PATH,
            method: "POST",
            body: {
              Do: mergeMethod ?? "merge",
              delete_branch_after_merge: deleteBranch ?? false,
            },
          });
        }),
    );
  }

  it.effect.each([
    {
      name: "a fork the viewer cannot push to",
      pullRequest: pullRequest({
        head: { full_name: "contributor/project", default_branch: "main", push: false },
      }),
    },
    {
      name: "the head repository's default branch",
      pullRequest: pullRequest({
        ref: "main",
        head: { full_name: "contributor/project", default_branch: "main", push: true },
      }),
    },
    { name: "a deleted head repository", pullRequest: pullRequest({ head: null }) },
  ])("keeps the head branch when it is $name", ({ pullRequest }) =>
    Effect.gen(function* () {
      const host = forgejo({ pullRequest });
      const provider = yield* ForgejoPullRequestProvider.make.pipe(Effect.provide(host.layer));

      yield* provider.runAction({ ...reference, action: "merge" });

      expect(host.requests.at(-1)).toMatchObject({
        path: MERGE_PATH,
        body: { Do: "merge", delete_branch_after_merge: false },
      });
    }),
  );

  it.effect("deletes a branch in a fork the viewer can push to", () =>
    Effect.gen(function* () {
      const host = forgejo({
        pullRequest: pullRequest({
          head: { full_name: "contributor/project", default_branch: "main", push: true },
        }),
      });
      const provider = yield* ForgejoPullRequestProvider.make.pipe(Effect.provide(host.layer));

      yield* provider.runAction({ ...reference, action: "merge" });

      expect(host.requests.at(-1)).toMatchObject({
        path: MERGE_PATH,
        body: { delete_branch_after_merge: true },
      });
    }),
  );

  it.effect("reports a merge that landed when Forgejo refuses to delete the branch", () =>
    Effect.gen(function* () {
      const host = forgejo({ merge: cliError("the head branch is protected", 403) });
      const provider = yield* ForgejoPullRequestProvider.make.pipe(Effect.provide(host.layer));

      yield* provider.runAction({ ...reference, action: "merge" });

      expect(host.requests.map((request) => request.path)).toEqual([
        REPO_PATH,
        PULL_PATH,
        MERGE_PATH,
        PULL_PATH,
      ]);
    }),
  );

  it.effect.each([
    { name: "the pull request is still open", afterMerge: pullRequest({ merged: false }) },
    { name: "the merge cannot be confirmed", afterMerge: cliError("Unavailable", 503) },
  ])("reports a failed merge when $name", ({ afterMerge }) =>
    Effect.gen(function* () {
      const host = forgejo({ afterMerge, merge: cliError("Merge conflict", 409) });
      const provider = yield* ForgejoPullRequestProvider.make.pipe(Effect.provide(host.layer));

      const result = yield* Effect.result(provider.runAction({ ...reference, action: "merge" }));

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag: "PullRequestProviderError",
          operation: MERGE_PATH,
          detail: "Merge conflict",
        },
      });
      expect(host.requests.map((request) => request.path)).toEqual([
        REPO_PATH,
        PULL_PATH,
        MERGE_PATH,
        PULL_PATH,
      ]);
    }),
  );

  it.effect("does not reread a failed merge that never asked to delete the branch", () =>
    Effect.gen(function* () {
      const host = forgejo({
        repository: repository(false),
        merge: cliError("Merge conflict", 409),
      });
      const provider = yield* ForgejoPullRequestProvider.make.pipe(Effect.provide(host.layer));

      const result = yield* Effect.result(provider.runAction({ ...reference, action: "merge" }));

      expect(result).toMatchObject({ _tag: "Failure", failure: { detail: "Merge conflict" } });
      expect(host.requests.map((request) => request.path)).toEqual([REPO_PATH, MERGE_PATH]);
    }),
  );

  it.effect.each([
    "repository request failure",
    "invalid repository",
    "truncated repository",
    "pull request request failure",
  ] as const)("does not merge when reading branch deletion settings fails: %s", (failure) =>
    Effect.gen(function* () {
      const requests: ForgejoApiInput[] = [];
      const provider = yield* ForgejoPullRequestProvider.make.pipe(
        Effect.provide(
          Layer.mock(ForgejoCli)({
            api: (input) => {
              requests.push(input);
              if (
                failure ===
                (input.path === REPO_PATH
                  ? "repository request failure"
                  : "pull request request failure")
              ) {
                return Effect.fail(cliError("Repository settings unavailable"));
              }
              return Effect.succeed({
                ...output(
                  JSON.stringify(
                    input.path === REPO_PATH
                      ? {
                          ...repository(true),
                          default_delete_branch_after_merge:
                            failure === "invalid repository" ? "true" : true,
                        }
                      : pullRequest({}),
                  ),
                ),
                stdoutTruncated: failure === "truncated repository",
              });
            },
          }),
        ),
      );

      const result = yield* Effect.result(provider.runAction({ ...reference, action: "merge" }));

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "PullRequestProviderError", provider: "forgejo", operation: "merge" },
      });
      expect(result._tag === "Failure" && result.failure.detail).toMatch(
        /^The pull request was not merged because its branch deletion setting could not be read\./,
      );
      expect(requests.map((request) => request.path)).not.toContain(MERGE_PATH);
    }),
  );
});

it.effect("filters listed pull requests by the requested state", () =>
  Effect.gen(function* () {
    // Forgejo answers a `state=closed` query with merged and closed-unmerged rows alike.
    const rows = [true, false].map((merged) => ({
      number: merged ? 1 : 2,
      title: `Pull request ${merged ? 1 : 2}`,
      body: "",
      html_url: `https://forge.example:3000/maria/project/pulls/${merged ? 1 : 2}`,
      user: { login: "maria" },
      state: "closed",
      merged,
      head: { ref: "feature", sha: "head-sha", repo: null },
      base: { ref: "main", sha: "base-sha", repo: null },
      created_at: "2026-10-12T00:00:00Z",
      updated_at: "2026-10-12T00:00:00Z",
      closed_at: "2026-10-13T00:00:00Z",
      merged_at: merged ? "2026-10-13T00:00:00Z" : null,
      labels: [],
    }));
    const provider = yield* ForgejoPullRequestProvider.make.pipe(
      Effect.provide(
        Layer.mock(ForgejoCli)({
          api: (input) => {
            const [path, query] = input.path.split("?");
            assert.strictEqual(path, "repos/maria/project/pulls");
            const params = new URLSearchParams(query);
            // A merged list asks Forgejo for closed rows and separates them itself.
            const state = params.get("state");
            assert.ok(state === "closed" || state === "open" || state === "all");
            const page = params.get("page") === "1" && state !== "open" ? rows : [];
            return Effect.succeed(TestSourceControlHost.processOutput(JSON.stringify(page)));
          },
        }),
      ),
    );
    const input = {
      cwd: "/forgejo",
      repository: "maria/project",
      host: "forge.example:3000",
      involvement: "all" as const,
      viewer: "maria",
      limit: 10,
    };
    const numbers = (state: "open" | "closed" | "merged" | "all") =>
      provider
        .listChangeRequests({ ...input, state })
        .pipe(Effect.map((page) => page.items.map((item) => item.number)));

    assert.deepStrictEqual(yield* numbers("merged"), [1]);
    assert.deepStrictEqual(yield* numbers("closed"), [2]);
    assert.deepStrictEqual(yield* numbers("all"), [1, 2]);
    assert.deepStrictEqual(yield* numbers("open"), []);
  }),
);

const fastForwardOnly = {
  cwd: "/forgejo",
  repository: "maria/project",
  host: "forge.example:3000",
  number: 3,
};
const fastForwardOnlySettings = {
  allow_merge_commits: false,
  allow_squash_merge: false,
  allow_rebase: false,
  allow_rebase_explicit: false,
  allow_fast_forward_only_merge: true,
  default_merge_style: "fast-forward-only",
};
const fastForwardOnlyProvider = (
  writes: Array<{ path: string; body: unknown; method?: string }>,
  mergeSettings: object = fastForwardOnlySettings,
  timeline: ReadonlyArray<{ type: string } | null> = [],
) =>
  ForgejoPullRequestProvider.make.pipe(
    Effect.provide(
      Layer.mock(ForgejoCli)({
        api: (input) => {
          const [path, query] = input.path.split("?");
          const reply = (value: unknown) =>
            Effect.succeed(TestSourceControlHost.processOutput(JSON.stringify(value)));
          if (input.method === "POST") {
            writes.push({ path: input.path, body: input.body });
            return reply("");
          }
          if (input.method === "DELETE") {
            writes.push({ path: input.path, body: input.body, method: "DELETE" });
            return reply("");
          }
          switch (path) {
            case "user":
              return reply({ login: "maria" });
            case "repos/maria/project":
              return reply({
                full_name: "maria/project",
                permissions: { push: true, admin: true },
                ...mergeSettings,
              });
            case "repos/maria/project/pulls/3":
              return reply({
                number: 3,
                title: "Fast-forward me",
                body: "",
                html_url: "https://forge.example:3000/maria/project/pulls/3",
                user: { login: "maria" },
                state: "open",
                merged: false,
                mergeable: true,
                head: { ref: "feature", sha: "head-sha", repo: null },
                base: { ref: "main", sha: "base-sha", repo: null },
                merge_base: "base-sha",
                created_at: "2026-10-12T00:00:00Z",
                updated_at: "2026-10-12T00:00:00Z",
                closed_at: null,
                merged_at: null,
                labels: [],
              });
            case "repos/maria/project/branches/main":
              return reply({});
            case "repos/maria/project/issues/3/timeline":
              // Without a `link` header the provider pages until one comes back empty.
              return reply(new URLSearchParams(query).get("page") === "1" ? timeline : []);
            default:
              return reply([]);
          }
        },
      }),
    ),
  );

it.effect("offers a fast-forward merge on a repository that only allows fast-forward", () =>
  Effect.gen(function* () {
    const provider = yield* fastForwardOnlyProvider([]);
    const detail = yield* provider.getChangeRequest(fastForwardOnly);
    const allowed = provider.capabilities.mergeMethods.filter(
      (method) => detail.mergeCapabilities[method],
    );
    assert.deepStrictEqual(allowed, ["fast-forward"]);
  }),
);

it.effect("schedules a squash merge for when checks succeed", () =>
  Effect.gen(function* () {
    const writes: Array<{ path: string; body: unknown }> = [];
    const provider = yield* fastForwardOnlyProvider(writes, {});
    yield* provider.runAction({
      ...fastForwardOnly,
      action: "enable-auto-merge",
      mergeMethod: "squash",
    });
    assert.deepStrictEqual(writes, [
      {
        path: "repos/maria/project/pulls/3/merge",
        body: { Do: "squash", delete_branch_after_merge: false, merge_when_checks_succeed: true },
      },
    ]);
  }),
);

it.effect("reads auto-merge state from the latest timeline schedule event", () =>
  Effect.gen(function* () {
    const autoMerge = (timeline: ReadonlyArray<{ type: string }>) =>
      fastForwardOnlyProvider([], {}, timeline).pipe(
        Effect.flatMap((provider) => provider.getChangeRequest(fastForwardOnly)),
        Effect.map((detail) => detail.autoMergeEnabled),
      );
    assert.strictEqual(yield* autoMerge([]), false);
    assert.strictEqual(
      yield* autoMerge([{ type: "comment" }, { type: "pull_scheduled_merge" }, { type: "label" }]),
      true,
    );
    assert.strictEqual(
      yield* autoMerge([{ type: "pull_scheduled_merge" }, { type: "pull_cancel_scheduled_merge" }]),
      false,
    );
  }),
);

// Forgejo answers `null` for a timeline event whose referenced issue or comment is gone.
it.effect("reads auto-merge state past a null timeline entry", () =>
  Effect.gen(function* () {
    const detail = yield* fastForwardOnlyProvider([], {}, [
      { type: "comment" },
      null,
      { type: "pull_scheduled_merge" },
    ]).pipe(Effect.flatMap((provider) => provider.getChangeRequest(fastForwardOnly)));
    assert.strictEqual(detail.autoMergeEnabled, true);
  }),
);

// An empty `link` header marks the last page.
const labelPage = (value: unknown) =>
  Effect.succeed({
    ...TestSourceControlHost.processOutput(JSON.stringify(value)),
    stderr: "link: \n",
  });

it.effect("lists organization labels after repository labels, tolerating a personal owner", () =>
  Effect.gen(function* () {
    // A stateful pull request: org labels refuse a DELETE by id as Forgejo 17 does, and
    // `afterRead` lands another user's edit right after the next read is answered.
    const catalog = [
      { id: 3, name: "bug", color: "d73a4a" },
      { id: 4, name: "wip", color: "cccccc" },
      { id: 101, name: "security", color: "ff0000" },
    ];
    let applied: Array<number> = [];
    let afterRead: (() => void) | undefined;
    const respond = (
      input: ForgejoApiInput,
      orgLabels: ReturnType<typeof labelPage> | Effect.Effect<never, ForgejoCliError>,
    ) => {
      const [route] = input.path.split("?");
      const body = input.body as { labels: Array<number> } | undefined;
      if (route === "repos/forgejo/acme/web/issues/3/labels") {
        if (input.method === "POST")
          applied = [...applied, ...body!.labels.filter((id) => !applied.includes(id))];
        if (input.method === "PUT") applied = [...body!.labels];
        return labelPage("");
      }
      const deleted = /^repos\/forgejo\/acme\/web\/issues\/3\/labels\/(\d+)$/.exec(route ?? "");
      if (deleted && input.method === "DELETE") {
        const id = Number(deleted[1]);
        if (id === 101)
          return Effect.fail(
            new ForgejoCliError({
              command: "fj",
              cwd: "/forgejo",
              detail: "label does not exist",
              httpStatus: 422,
            }),
          );
        applied = applied.filter((other) => other !== id);
        return labelPage("");
      }
      if (route === "repos/forgejo/acme/web/labels") {
        return labelPage(catalog.filter((label) => label.id < 100));
      }
      if (route === "orgs/acme/labels") return orgLabels;
      if (route === "repos/forgejo/acme/web/pulls/3") {
        return labelPage({
          number: 3,
          title: "Tighten auth",
          body: "",
          html_url: "https://forge.example:3000/forgejo/acme/web/pulls/3",
          user: { login: "maria" },
          state: "open",
          merged: false,
          head: { ref: "feature", sha: "head-sha", repo: null },
          base: { ref: "main", sha: "base-sha", repo: null },
          created_at: "2026-10-12T00:00:00Z",
          updated_at: "2026-10-12T00:00:00Z",
          closed_at: null,
          merged_at: null,
          labels: catalog.filter((label) => applied.includes(label.id)),
        });
      }
      return Effect.die(`unexpected route ${route}`);
    };
    const make = (
      orgLabels: ReturnType<typeof labelPage> | Effect.Effect<never, ForgejoCliError>,
    ) =>
      ForgejoPullRequestProvider.make.pipe(
        Effect.provide(
          Layer.mock(ForgejoCli)({
            api: (input) =>
              Effect.suspend(() => {
                const response = respond(input, orgLabels);
                const edit = input.method === undefined ? afterRead : undefined;
                if (!edit) return response;
                afterRead = undefined;
                edit();
                return response;
              }),
          }),
        ),
      );
    const input = { cwd: "/forgejo", repository: "forgejo/acme/web", host: "forge.example:3000" };

    const org = yield* make(
      labelPage([
        { id: 99, name: "bug", color: "000000" },
        { id: 101, name: "security", color: "ff0000" },
      ]),
    );
    assert.deepStrictEqual(yield* org.listRepositoryLabels!(input), {
      items: [
        { name: "bug", color: "d73a4a" },
        { name: "wip", color: "cccccc" },
        { name: "security", color: "ff0000" },
      ],
      truncated: false,
    });
    const pull = { ...input, number: 3 };
    yield* org.setLabels!({ ...pull, labels: ["bug", "security"], applied: true });
    assert.deepStrictEqual(applied, [3, 101]);
    assert.deepStrictEqual(yield* org.listLabelCandidates!(pull), {
      candidates: [
        { name: "bug", color: "d73a4a", description: null, isApplied: true },
        { name: "wip", color: "cccccc", description: null, isApplied: false },
        { name: "security", color: "ff0000", description: null, isApplied: true },
      ],
      truncated: false,
    });

    afterRead = () => {
      applied = [...applied, 4];
    };
    yield* org.setLabels!({ ...pull, labels: ["bug"], applied: false });
    assert.deepStrictEqual(applied, [101, 4]);
    yield* org.setLabels!({ ...pull, labels: ["security"], applied: false });
    assert.deepStrictEqual(applied, [4]);

    const personal = yield* make(
      Effect.fail(
        new ForgejoCliError({
          command: "fj",
          cwd: "/forgejo",
          detail: "404",
          reason: "not-found",
          httpStatus: 404,
        }),
      ),
    );
    assert.deepStrictEqual(yield* personal.listRepositoryLabels!(input), {
      items: [
        { name: "bug", color: "d73a4a" },
        { name: "wip", color: "cccccc" },
      ],
      truncated: false,
    });
  }),
);

it.effect("drafts and readies a pull request through Forgejo's WIP title prefix", () =>
  Effect.gen(function* () {
    const pullResponse = (title: string, draft?: boolean) =>
      TestSourceControlHost.processOutput(
        JSON.stringify({
          number: 3,
          title,
          ...(draft === undefined ? {} : { draft }),
          body: "",
          html_url: "https://forge.example:3000/maria/project/pulls/3",
          user: { login: "maria" },
          state: "open",
          merged: false,
          head: { ref: "feature", sha: "head-sha", repo: null },
          base: { ref: "main", sha: "base-sha", repo: null },
          created_at: "2026-10-12T00:00:00Z",
          updated_at: "2026-10-12T00:00:00Z",
          closed_at: null,
          merged_at: null,
          labels: [],
        }),
      );
    const makeProvider = (
      api: (
        input: ForgejoApiInput,
      ) => Effect.Effect<ReturnType<typeof TestSourceControlHost.processOutput>>,
    ) => ForgejoPullRequestProvider.make.pipe(Effect.provide(Layer.mock(ForgejoCli)({ api })));

    let title = "Add the relay";
    let draft: boolean | undefined;
    const patches: Array<unknown> = [];
    const provider = yield* makeProvider((input) => {
      assert.strictEqual(input.path, "repos/maria/project/pulls/3");
      if (input.method === "PATCH") {
        patches.push(input.body);
        title = (input.body as { title: string }).title;
      }
      return Effect.succeed(pullResponse(title, draft));
    });
    assert.includeMembers([...provider.capabilities.actions], ["draft", "ready"]);
    const pr = {
      cwd: "/forgejo",
      repository: "maria/project",
      host: "forge.example:3000",
      number: 3,
    };

    const drafted = yield* provider.runAction({ ...pr, action: "draft" });
    assert.strictEqual(drafted?.title, "WIP: Add the relay");
    assert.strictEqual(drafted?.isDraft, true);
    yield* provider.runAction({ ...pr, action: "draft" });

    const readied = yield* provider.runAction({ ...pr, action: "ready" });
    assert.strictEqual(readied?.title, "Add the relay");
    assert.strictEqual(readied?.isDraft, false);

    title = "WIP: [WIP] Add the relay";
    const stripped = yield* provider.runAction({ ...pr, action: "ready" });
    assert.strictEqual(stripped?.title, "Add the relay");
    assert.strictEqual(stripped?.isDraft, false);
    yield* provider.runAction({ ...pr, action: "ready" });

    assert.deepStrictEqual(patches, [
      { title: "WIP: Add the relay" },
      { title: "Add the relay" },
      { title: "[WIP] Add the relay" },
      { title: "Add the relay" },
    ]);

    // When a server recognizes only `[WIP]`, stripping stops once Forgejo marks it ready.
    title = "[WIP] WIP: cleanup";
    draft = true;
    const onePrefixReady = yield* makeProvider((input) => {
      if (input.method === "PATCH") {
        title = (input.body as { title: string }).title;
        draft = /^\[WIP\]/i.test(title);
      }
      return Effect.succeed(pullResponse(title, draft));
    }).pipe(Effect.flatMap((custom) => custom.runAction({ ...pr, action: "ready" })));
    assert.strictEqual(onePrefixReady?.title, "WIP: cleanup");
    assert.strictEqual(onePrefixReady?.isDraft, false);

    title = "Draft: Add the relay";
    draft = true;
    assert.strictEqual(
      (yield* Effect.exit(provider.runAction({ ...pr, action: "ready" })))._tag,
      "Failure",
    );
    // A custom-prefix draft is already a draft, so drafting it again makes no edit.
    assert.strictEqual((yield* provider.runAction({ ...pr, action: "draft" }))?.isDraft, true);

    title = "WIP:";
    draft = true;
    assert.strictEqual(
      (yield* Effect.exit(provider.runAction({ ...pr, action: "ready" })))._tag,
      "Failure",
    );
    assert.strictEqual(patches.length, 4);

    title = "WIP: Draft: Add the relay";
    draft = true;
    assert.strictEqual(
      (yield* Effect.exit(provider.runAction({ ...pr, action: "ready" })))._tag,
      "Failure",
    );
    assert.deepStrictEqual(patches.at(-1), { title: "Draft: Add the relay" });

    title = "Add the relay";
    draft = false;
    const patchCountBeforeRejectedWip = patches.length;
    assert.strictEqual(
      (yield* Effect.exit(provider.runAction({ ...pr, action: "draft" })))._tag,
      "Failure",
    );
    // Does not issue an unconditional second PATCH to roll back.
    assert.strictEqual(patches.length, patchCountBeforeRejectedWip + 1);

    title = "é".repeat(126);
    draft = false;
    const patchCountBeforeLongTitle = patches.length;
    assert.strictEqual(
      (yield* Effect.exit(provider.runAction({ ...pr, action: "draft" })))._tag,
      "Failure",
    );
    assert.strictEqual(patches.length, patchCountBeforeLongTitle);

    // An undecodable PATCH response falls back to getPull so stacked prefixes finish stripping.
    let rereadTitle = "WIP: [WIP] Add the relay";
    let rereadPatches = 0;
    const rereadReady = yield* makeProvider((input) => {
      if (input.method === "PATCH") {
        rereadPatches++;
        rereadTitle = (input.body as { title: string }).title;
        return Effect.succeed(TestSourceControlHost.processOutput(""));
      }
      return Effect.succeed(pullResponse(rereadTitle));
    }).pipe(Effect.flatMap((reread) => reread.runAction({ ...pr, action: "ready" })));
    assert.strictEqual(rereadPatches, 2);
    assert.strictEqual(rereadReady?.title, "Add the relay");
    assert.strictEqual(rereadReady?.isDraft, false);

    // Drafting fails if a server omitting `draft` still returns an unprefixed title.
    const unchangedDraft = yield* makeProvider(() =>
      Effect.succeed(pullResponse("Add the relay")),
    ).pipe(Effect.flatMap((stale) => Effect.exit(stale.runAction({ ...pr, action: "draft" }))));
    assert.strictEqual(unchangedDraft._tag, "Failure");

    // A concurrent rename to another draft title stops the ready loop instead of stripping it.
    let concurrentPatches = 0;
    const concurrentReady = yield* makeProvider((input) => {
      if (input.method === "PATCH") concurrentPatches++;
      return Effect.succeed(
        pullResponse(input.method === "PATCH" ? "WIP: Revised" : "[WIP] Original", true),
      );
    }).pipe(
      Effect.flatMap((concurrent) => Effect.exit(concurrent.runAction({ ...pr, action: "ready" }))),
    );
    assert.strictEqual(concurrentReady._tag, "Failure");
    assert.strictEqual(concurrentPatches, 1);
  }),
);
