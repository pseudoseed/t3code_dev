import { useAtomValue } from "@effect/atom-react";
import {
  createMachineTerminalTargetsAtom,
  type MachineTerminalTarget,
} from "@t3tools/client-runtime/state/machine-terminals";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";

const machineTerminalTargetsAtom = createMachineTerminalTargetsAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
});

/** The machines this app may open a terminal on. */
export function useMachineTerminalTargets(): ReadonlyArray<MachineTerminalTarget> {
  return useAtomValue(machineTerminalTargetsAtom);
}

/** The machine as a terminal target, or null where "Open terminal" is hidden. */
export function useMachineTerminalTarget(
  environmentId: EnvironmentId | null,
): MachineTerminalTarget | null {
  return (
    useMachineTerminalTargets().find((target) => target.environmentId === environmentId) ?? null
  );
}
