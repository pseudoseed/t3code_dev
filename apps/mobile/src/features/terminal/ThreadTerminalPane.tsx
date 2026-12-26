import { use, useEffect } from "react";
import { useNavigationState } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { useWorkspacePaneState } from "../layout/adaptive-workspace-context";
import { InspectorCloseContext } from "../layout/inspector-bar-store";
import { terminalUsesModal, ThreadTerminalScreen } from "./ThreadTerminalRouteScreen";
import { registerExpandedPane } from "./terminalUiState";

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
  const expanded = useNavigationState((state) => {
    if (!terminalUsesModal) return null;
    const route = state.routes.findLast((candidate) => candidate.name === "ThreadTerminal");
    const params = route?.params as ReactNavigation.RootParamList["ThreadTerminal"] | undefined;
    return params?.threadId === props.threadId && params.environmentId === props.environmentId
      ? (params.terminalId ?? null)
      : null;
  });
  const close = () => {
    closeInspector?.();
    props.onClosed();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow the full-screen shell, including its exit, without attaching a second surface
  useEffect(() => {
    if (expanded === null) return;
    if (expanded !== props.terminalId) props.onSelectTerminal(expanded);
    return registerExpandedPane(
      {
        environmentId: EnvironmentId.make(props.environmentId),
        threadId: ThreadId.make(props.threadId),
        terminalId: expanded,
      },
      close,
    );
  }, [expanded, props, close]);
  if (!panes.auxiliaryPaneVisible || expanded !== null) return null;
  return (
    <ThreadTerminalScreen
      params={{
        environmentId: props.environmentId,
        threadId: props.threadId,
        ...(props.terminalId === null ? {} : { terminalId: props.terminalId }),
      }}
      pane={{ selectTerminal: props.onSelectTerminal, close }}
    />
  );
}
