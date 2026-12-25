import {
  type AuthSessionState,
  AuthTerminalOperateScope,
  sessionGrantsScope,
} from "@t3tools/contracts/auth";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MACHINE_TERMINAL_OWNER_ID } from "@t3tools/contracts/terminal";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type { KnownTerminalSession } from "./terminalSession.ts";

/** What a machine's terminals send where a thread's terminals send their thread. */
export const MACHINE_TERMINAL_THREAD_ID = ThreadId.make(MACHINE_TERMINAL_OWNER_ID);

/** A machine this app may open a terminal on. */
export interface MachineTerminalTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly homeDirectory: string;
}

/**
 * The machines that offer "Open terminal": connected, granting `terminal:operate`, and running a
 * server that owns machine terminals. Anything else leaves the action out.
 */
export function createMachineTerminalTargetsAtom(input: {
  readonly presentationsAtom: Atom.Atom<
    ReadonlyMap<
      EnvironmentId,
      Pick<EnvironmentPresentation, "entry" | "connection" | "serverConfig">
    >
  >;
  readonly sessionStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<AuthSessionState, unknown>>;
}): Atom.Atom<ReadonlyArray<MachineTerminalTarget>> {
  return Atom.make((get) => {
    const targets: MachineTerminalTarget[] = [];
    for (const [environmentId, { entry, connection, serverConfig }] of get(
      input.presentationsAtom,
    )) {
      const homeDirectory = serverConfig?.homeDirectory;
      if (
        connection.phase !== "connected" ||
        homeDirectory === undefined ||
        serverConfig?.environment.capabilities.machineTerminals !== true
      ) {
        continue;
      }
      const session = get(input.sessionStateAtom(environmentId));
      if (
        !AsyncResult.isSuccess(session) ||
        !sessionGrantsScope(session.value, AuthTerminalOperateScope)
      ) {
        continue;
      }
      targets.push({ environmentId, label: entry.target.label, homeDirectory });
    }
    return targets;
  }).pipe(
    // Presentations change with every config push; the menus reading this only care about these.
    Atom.withEquality<ReadonlyArray<MachineTerminalTarget>>(
      (left, right) => JSON.stringify(left) === JSON.stringify(right),
    ),
    Atom.withLabel("machine-terminals:targets"),
  );
}

/** The folders the palette offers on a machine: the current project's there, then home. */
export function machineTerminalFolders<
  Project extends { readonly environmentId: EnvironmentId; readonly workspaceRoot: string },
>(
  target: MachineTerminalTarget,
  currentProject: Project | null | undefined,
): ReadonlyArray<{ readonly folder: string; readonly project: Project | null }> {
  const home = { folder: target.homeDirectory, project: null };
  const folder = currentProject?.workspaceRoot;
  return currentProject?.environmentId === target.environmentId &&
    folder &&
    folder !== target.homeDirectory
    ? [{ folder, project: currentProject }, home]
    : [home];
}

/**
 * The terminal "Open terminal" shows for `folder`: the newest one running there, so any app comes
 * back to the same shell, else a new id. The UUID keeps two apps opening at once apart.
 */
export function machineTerminalIdForFolder(
  sessions: ReadonlyArray<KnownTerminalSession>,
  folder: string,
  uniqueSuffix: string,
): string {
  let running: KnownTerminalSession | null = null;
  for (const session of sessions) {
    const { status, summary } = session.state;
    if ((status !== "running" && status !== "starting") || summary?.cwd !== folder) continue;
    if (running === null || (session.state.updatedAt ?? "") > (running.state.updatedAt ?? "")) {
      running = session;
    }
  }
  return (
    running?.target.terminalId ??
    nextTerminalId(
      sessions.map((session) => session.target.terminalId),
      uniqueSuffix,
    )
  );
}
