import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TerminalSummary } from "@t3tools/contracts/terminal";
import { expect, it } from "vite-plus/test";

import { MACHINE_TERMINAL_THREAD_ID, machineTerminalIdForFolder } from "./machineTerminals.ts";
import { combineTerminalSessionState, EMPTY_TERMINAL_BUFFER_STATE } from "./terminalSession.ts";

const SUFFIX = "0b8f3c5e-1111-4222-8333-444455556666";

function session(terminalId: string, overrides: Partial<TerminalSummary> = {}) {
  const summary: TerminalSummary = {
    threadId: MACHINE_TERMINAL_THREAD_ID,
    terminalId,
    cwd: "/home/me",
    worktreePath: null,
    status: "running",
    pid: 1,
    exitCode: null,
    exitSignal: null,
    hasRunningSubprocess: false,
    label: "zsh",
    updatedAt: "2026-04-01T00:00:00.000Z",
    ...overrides,
  };
  return {
    target: {
      environmentId: EnvironmentId.make("env-1"),
      threadId: MACHINE_TERMINAL_THREAD_ID,
      terminalId,
    },
    state: combineTerminalSessionState(summary, EMPTY_TERMINAL_BUFFER_STATE),
  };
}

it("returns to the newest shell running in the folder, else starts one no app has used", () => {
  const sessions = [
    session("term-1"),
    session("term-2", { updatedAt: "2026-04-02T00:00:00.000Z" }),
    session("term-3", { status: "exited", updatedAt: "2026-04-03T00:00:00.000Z" }),
    session("term-4", { cwd: "/repo" }),
  ];
  expect(machineTerminalIdForFolder(sessions, "/home/me", SUFFIX)).toBe("term-2");
  expect(machineTerminalIdForFolder(sessions, "/repo", SUFFIX)).toBe("term-4");
  expect(machineTerminalIdForFolder(sessions, "/other", SUFFIX)).toBe(`term-5-${SUFFIX}`);
});
