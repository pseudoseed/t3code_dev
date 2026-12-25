import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { TerminalIcon } from "lucide-react";

import { useMachineTerminalTargets } from "../../state/machineTerminals";
import { MenuItem } from "../ui/menu";

/** A machine's "Open terminal", absent where this app may not open one. */
export function OpenTerminalMenuItem({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const targets = useMachineTerminalTargets();
  if (!targets.some((target) => target.environmentId === environmentId)) return null;
  return (
    <MenuItem
      render={
        <Link
          to="/terminal/$machineEnvironmentId"
          params={{ machineEnvironmentId: environmentId }}
          search={{}}
        />
      }
    >
      <TerminalIcon />
      {gt`Open terminal`}
    </MenuItem>
  );
}
