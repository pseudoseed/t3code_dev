import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

export const LEGACY_THREAD_MESSAGES_TABLE = "projection_thread_messages";

export const redactLegacyThreadTitle = Effect.fn("LegacyDeletedThreadContent.redactTitle")(
  function* (
    sql: SqlClient.SqlClient,
    threadId: string,
    title: string,
    stillDeleted?: Statement.Fragment,
  ) {
    yield* stillDeleted === undefined
      ? sql`UPDATE projection_threads SET title = ${title} WHERE thread_id = ${threadId}`
      : sql`UPDATE projection_threads SET title = ${title} WHERE thread_id = ${threadId} AND ${stillDeleted}`;
  },
);
