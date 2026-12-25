import { useAtomValue } from "@effect/atom-react";
import {
  createMachineTerminalTargetsAtom,
  type MachineTerminalTarget,
} from "@t3tools/client-runtime/state/machine-terminals";

import { environmentPresentations } from "./presentation";
import { environmentSession } from "./session";

const machineTerminalTargetsAtom = createMachineTerminalTargetsAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
});

/** The machines this app may open a terminal on; "Open terminal" is hidden for the rest. */
export function useMachineTerminalTargets(): ReadonlyArray<MachineTerminalTarget> {
  return useAtomValue(machineTerminalTargetsAtom);
}
