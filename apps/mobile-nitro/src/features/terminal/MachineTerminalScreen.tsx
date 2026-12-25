import { useAtomValue } from "@effect/atom-react";
import {
  MACHINE_TERMINAL_THREAD_ID,
  machineTerminalIdForFolder,
} from "@t3tools/client-runtime/state/machine-terminals";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { useKnownTerminalSessions } from "../../state/terminal.ts";
import { useTheme } from "../../ui/theme.ts";
import {
  OwnedTerminal,
  TerminalMessage,
  TerminalSpinner,
  useTerminalAccess,
} from "./ThreadTerminalScreen.tsx";

/** A machine's terminals, with no thread: the shell already running in `folder`, or a new one. */
export function MachineTerminalScreen() {
  const { environmentId, folder } = useRoute().params as DetailRoutes["MachineTerminal"];
  const m = useMessages();
  const theme = useTheme();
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
  const [terminalId, setTerminalId] = useState<string | null>(null);
  if (terminalId === null && knownSessions.sessions !== null) {
    setTerminalId(machineTerminalIdForFolder(knownSessions.sessions, folder, uniqueSuffix));
  }

  if (terminalId === null) {
    return (
      <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
        {knownSessions.error === null ? (
          <TerminalSpinner />
        ) : (
          <TerminalMessage
            title={m(msg("Could not load terminals"))}
            detail={knownSessions.error}
          />
        )}
      </View>
    );
  }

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
      hasExplicitTerminalId
      access={access}
      knownSessions={knownSessions}
      host={{
        onSelectTerminalId: setTerminalId,
        onClose: () => {
          if (navigation.canGoBack()) navigation.goBack();
        },
      }}
    />
  );
}
