import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  MACHINE_TERMINAL_THREAD_ID,
  machineTerminalIdForFolder,
} from "@t3tools/client-runtime/state/machine-terminals";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";

import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useKnownTerminalSessions } from "../../state/use-terminal-session";
import { OwnedTerminal, useTerminalAccess } from "./ThreadTerminalRouteScreen";

type MachineTerminalRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  /** Where the shell starts, such as a project's folder. */
  readonly folder: string;
}>;

export function MachineTerminalRouteScreen({ route }: MachineTerminalRouteScreenProps) {
  const { environmentId, folder } = route.params;
  return (
    <MachineTerminal
      key={`${environmentId}:${folder}`}
      environmentId={EnvironmentId.make(environmentId)}
      folder={folder}
    />
  );
}

/** A machine's terminals, with no thread: the shell already running in `folder`, or a new one. */
function MachineTerminal(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: string;
}) {
  const { environmentId, folder } = props;
  const navigation = useNavigation();
  const access = useTerminalAccess(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const knownSessions = useKnownTerminalSessions({
    environmentId,
    threadId: MACHINE_TERMINAL_THREAD_ID,
  });
  const [uniqueSuffix] = useState(uuidv4);
  // Chosen once, from the first session list, so the terminal shown stays put as others come and go.
  const [chosenId, setChosenId] = useState<string | null>(null);
  if (chosenId === null && knownSessions.sessions !== null) {
    setChosenId(machineTerminalIdForFolder(knownSessions.sessions, folder, uniqueSuffix));
  }
  // Until the list loads, the terminal shows why it is waiting and attaches to nothing. Without
  // read access the list never comes, so this new one opens.
  const terminalId = chosenId ?? machineTerminalIdForFolder([], folder, uniqueSuffix);
  const label = presentation?.entry.target.label ?? null;
  const leave = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.dispatch(StackActions.replace("Home"));
  };

  return (
    <OwnedTerminal
      key={`${environmentId}:${terminalId}`}
      owner={{
        environmentId,
        threadId: MACHINE_TERMINAL_THREAD_ID,
        hasChat: false,
        subtitle: label ?? "",
        environmentLabel: label,
        workspaceRoot: folder,
        shellWorktreePath: null,
        detailWorktreePath: null,
      }}
      terminalId={terminalId}
      hasExplicitTerminalId={access.canOperate}
      access={access}
      knownSessions={knownSessions}
      pane={{ selectTerminal: setChosenId, close: leave }}
      onBack={leave}
    />
  );
}
