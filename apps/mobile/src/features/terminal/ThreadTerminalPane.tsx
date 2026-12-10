import { use } from "react";

import { useWorkspacePaneState } from "../layout/adaptive-workspace-context";
import { InspectorCloseContext } from "../layout/inspector-bar-store";
import { ThreadTerminalScreen } from "./ThreadTerminalRouteScreen";

/**
 * A thread's terminal in the inspector column, beside the chat. It mounts only while the column
 * shows, so a closed column neither streams output nor keeps the keyboard.
 */
export function ThreadTerminalPane(props: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly terminalId: string | null;
  readonly onSelectTerminal: (terminalId: string) => void;
  readonly onClosed: () => void;
}) {
  const closeInspector = use(InspectorCloseContext);
  const { panes } = useWorkspacePaneState();
  if (!panes.auxiliaryPaneVisible) return null;
  return (
    <ThreadTerminalScreen
      params={{
        environmentId: props.environmentId,
        threadId: props.threadId,
        ...(props.terminalId === null ? {} : { terminalId: props.terminalId }),
      }}
      pane={{
        selectTerminal: props.onSelectTerminal,
        close: () => {
          closeInspector?.();
          props.onClosed();
        },
      }}
    />
  );
}
