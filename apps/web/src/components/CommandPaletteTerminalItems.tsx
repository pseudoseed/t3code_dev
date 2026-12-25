import { machineTerminalFolders } from "@t3tools/client-runtime/state/machine-terminals";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { TerminalIcon } from "lucide-react";

import { useMachineTerminalTargets } from "../state/machineTerminals";
import type { Project } from "../types";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

const SEARCH_TERMS = ["terminal", "shell", "console", "machine"];

/** "Open terminal": in the current project's folder, or in the home folder of any machine. */
export function useCommandPaletteTerminalItem(
  currentProject: Project | undefined,
): CommandPaletteActionItem | CommandPaletteSubmenuItem | null {
  const gt = useGT();
  const navigate = useNavigate();
  const targets = useMachineTerminalTargets();
  const title = gt`Open terminal`;
  const items = targets.flatMap((target) =>
    machineTerminalFolders(target, currentProject).map(
      ({ folder, project }): CommandPaletteActionItem => ({
        kind: "action",
        value: `open-terminal:${target.environmentId}:${folder}`,
        title: project?.title ?? target.label,
        description: project === null ? target.homeDirectory : target.label,
        searchTerms: [...SEARCH_TERMS, target.label],
        icon: <TerminalIcon className={ITEM_ICON_CLASS} />,
        run: () =>
          navigate({
            to: "/terminal/$machineEnvironmentId",
            params: { machineEnvironmentId: target.environmentId },
            search: project === null ? {} : { folder },
          }),
      }),
    ),
  );
  const [only] = items;
  if (only === undefined) return null;
  if (items.length === 1) return { ...only, value: "action:open-terminal", title };
  return {
    kind: "submenu",
    value: "action:open-terminal",
    title,
    searchTerms: SEARCH_TERMS,
    icon: <TerminalIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <TerminalIcon className={ADDON_ICON_CLASS} />,
    groups: [{ value: "open-terminal", label: title, items }],
  };
}
