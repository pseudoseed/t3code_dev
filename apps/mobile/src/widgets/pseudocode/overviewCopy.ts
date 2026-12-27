import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function overviewCopy(m: MessageResolver) {
  return {
    overview: m(msg("Overview")),
    active: m(msg("Active now")),
    recent: m(msg("Recent threads")),
    review: m(msg("Ready to review")),
    working: m(msg("Working")),
    waiting: m(msg("Need you")),
    approvals: m(msg("Approvals")),
    questions: m(msg("Questions")),
    projects: m(msg("Projects")),
    starting: m(msg("Starting")),
    approval: m(msg("Approval")),
    input: m(msg("Input")),
    finished: m(msg("Done")),
    failed: m(msg("Failed")),
    idle: m(msg("Idle")),
    lastKnown: m(msg("Last known")),
    noActive: m(msg("No active threads")),
    noRecent: m(msg("No recent threads")),
    noReview: m(msg("All caught up")),
    sync: m(msg("Open PseudoCode to refresh")),
    you: m(msg("You")),
    agent: m(msg("Agent")),
    today: m(msg("today")),
    prs: m(msg("PRs")),
    passing: m(msg("passing")),
    failing: m(msg("failing")),
    merged: m(msg("Merged")),
  };
}

export type OverviewCopy = ReturnType<typeof overviewCopy>;
