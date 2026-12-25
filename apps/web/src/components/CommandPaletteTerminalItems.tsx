import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { TerminalIcon } from "lucide-react";

import { useMachineTerminalTargets } from "../state/machineTerminals";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteProject,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

const SEARCH_TERMS = ["terminal", "shell", "console", "machine"];

/** "Open terminal": in the current project's folder, or in the home folder of any machine. */
export function useCommandPaletteTerminalItem(
  project: CommandPaletteProject | null,
): CommandPaletteActionItem | CommandPaletteSubmenuItem | null {
  const gt = useGT();
  const navigate = useNavigate();
  const targets = useMachineTerminalTargets();
  const title = gt`Open terminal`;
  const items = targets.flatMap((target) => {
    const item = (value: string, name: string, description: string, folder?: string) =>
      ({
        kind: "action",
        value: `open-terminal:${target.environmentId}:${value}`,
        title: name,
        description,
        searchTerms: [...SEARCH_TERMS, target.label],
        icon: <TerminalIcon className={ITEM_ICON_CLASS} />,
        run: () =>
          navigate({
            to: "/terminal/$machineEnvironmentId",
            params: { machineEnvironmentId: target.environmentId },
            search: { folder },
          }),
      }) satisfies CommandPaletteActionItem;
    return [
      ...(project?.environmentId === target.environmentId
        ? [item("project", project.title, target.label, project.workspaceRoot)]
        : []),
      item("home", target.label, target.homeDirectory),
    ];
  });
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
