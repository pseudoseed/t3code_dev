import type { ThreadInspectorMode, ThreadInspectorTarget } from "./thread-inspector-navigation";

export type ThreadInspectorTabKey =
  | "files"
  | "git"
  | "agents"
  | "side-chats"
  | "devices"
  | "terminal";

/**
 * The column's tabs, like desktop's right panel: each one the thread can use shows even while
 * empty, so it can be started from there. Also returns the one on screen.
 */
export function threadInspectorTabs(input: {
  readonly mode: ThreadInspectorMode | null;
  readonly previewTarget: ThreadInspectorTarget | undefined;
  readonly hasCwd: boolean;
  readonly agentsOffered: boolean;
  readonly sideChatsOffered: boolean;
  readonly sideChatIds: ReadonlyArray<string>;
  readonly devicesOffered: boolean;
  readonly terminalOffered: boolean;
}): {
  readonly keys: ReadonlyArray<ThreadInspectorTabKey>;
  readonly active: ThreadInspectorTabKey | null;
} {
  const keys: ThreadInspectorTabKey[] = [];
  if (input.hasCwd) keys.push("files", "git");
  if (input.agentsOffered) keys.push("agents");
  if (input.sideChatsOffered || input.sideChatIds.length > 0) keys.push("side-chats");
  if (input.devicesOffered) keys.push("devices");
  if (input.terminalOffered) keys.push("terminal");
  const active = activeTab(input);
  return { keys, active: active !== null && keys.includes(active) ? active : null };
}

function activeTab(input: Parameters<typeof threadInspectorTabs>[0]): ThreadInspectorTabKey | null {
  const target = input.previewTarget;
  if (target) {
    if (target.type === "device") return "devices";
    if (target.fromAgents) return "agents";
    if (target.type === "thread" && input.sideChatIds.includes(target.threadId)) {
      return "side-chats";
    }
    return null;
  }
  switch (input.mode) {
    case "route":
    case "files":
      return "files";
    case "git":
    case "agents":
    case "side-chats":
    case "devices":
    case "terminal":
      return input.mode;
    default:
      return null;
  }
}
