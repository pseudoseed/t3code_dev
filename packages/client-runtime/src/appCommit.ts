import { FORK_REPOSITORY_URL } from "@t3tools/shared/cliRelease";

/** Taps on the version that show the commit. Fewer than the 5 that check for an update. */
export const COMMIT_TAP_COUNT = 3;

export const appCommitUrl = (commit: string): string => `${FORK_REPOSITORY_URL}/commit/${commit}`;
