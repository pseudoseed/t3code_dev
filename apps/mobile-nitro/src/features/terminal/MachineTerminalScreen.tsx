import { useAtomValue } from "@effect/atom-react";
import {
  MACHINE_TERMINAL_THREAD_ID,
  machineTerminalIdForFolder,
} from "@t3tools/client-runtime/state/machine-terminals";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { useState } from "react";

import { randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { useKnownTerminalSessions } from "../../state/terminal.ts";
import { OwnedTerminal, useTerminalAccess } from "./ThreadTerminalScreen.tsx";

/** A machine's terminals, with no thread: the shell already running in `folder`, or a new one. */
export function MachineTerminalScreen() {
  const { environmentId, folder } = useRoute().params as DetailRoutes["MachineTerminal"];
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const access = useTerminalAccess(environmentId);
  const label = useAtomValue(
    environmentPresentations.presentationAtom(environmentId),
    (presentation) => presentation?.entry.target.label ?? null,
  );
  const knownSessions = useKnownTerminalSessions({
    environmentId,
    threadId: MACHINE_TERMINAL_THREAD_ID,
  });
  const [uniqueSuffix] = useState(randomUUID);
  // Chosen once, from the first session list, so the terminal shown stays put as others come and go.
  const [chosenId, setChosenId] = useState<string | null>(null);
  if (chosenId === null && knownSessions.sessions !== null) {
    setChosenId(machineTerminalIdForFolder(knownSessions.sessions, folder, uniqueSuffix));
  }
  // Until the list loads, the terminal shows why it is waiting and attaches to nothing. Without
  // read access the list never comes, so this new one opens.
  const terminalId = chosenId ?? machineTerminalIdForFolder([], folder, uniqueSuffix);

  return (
    <OwnedTerminal
      key={`${environmentId}:${terminalId}`}
      owner={{
        environmentId,
        threadId: MACHINE_TERMINAL_THREAD_ID,
        hasChat: false,
        title: label,
        workspaceRoot: folder,
        shellWorktreePath: null,
        detailWorktreePath: null,
      }}
      terminalId={terminalId}
      hasExplicitTerminalId={access.canOperate}
      access={access}
      knownSessions={knownSessions}
      host={{
        onSelectTerminalId: setChosenId,
        onClose: () => {
          if (navigation.canGoBack()) navigation.goBack();
        },
      }}
    />
  );
}
