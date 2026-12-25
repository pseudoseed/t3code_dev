import { useAtomValue } from "@effect/atom-react";
import { connectionStatusText } from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  MACHINE_TERMINAL_THREAD_ID,
  machineTerminalIdForFolder,
} from "@t3tools/client-runtime/state/machine-terminals";
import type { KnownTerminalSession } from "@t3tools/client-runtime/state/terminal";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PlusIcon, TerminalIcon, Trash2Icon } from "lucide-react";
import * as Schema from "effect/Schema";
import { type KeyboardEvent, useRef, useState } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useStableCallback } from "../../hooks/useStableCallback";
import { resolveShortcutCommand } from "../../keybindings";
import {
  confirmTerminalClose,
  isTerminalCloseConfirmPending,
} from "../../lib/terminalCloseConfirm";
import { randomUUID } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { environmentPresentations } from "../../state/presentation";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { textDirection } from "../../textDirection";
import { TerminalViewport } from "../ThreadTerminalDrawer";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader } from "../ui/empty";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { closingTerminalIds } from "./closingTerminals";
import { useThreadTerminalActions } from "./useThreadTerminalActions";

const NO_SESSIONS: ReadonlyArray<KnownTerminalSession> = [];

/** A machine's terminals, with no thread: `terminalId`, else the shell already running in `folder`. */
export function MachineTerminalPage(props: {
  readonly environmentId: EnvironmentId;
  /** Null for the machine's home folder. */
  readonly folder: string | null;
  readonly terminalId: string | null;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const denied = useEnvironmentScopeDenied(environmentId, AuthTerminalOperateScope);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const threadRef = scopeThreadRef(environmentId, MACHINE_TERMINAL_THREAD_ID);
  const { closeTerminalSession } = useThreadTerminalActions(threadRef);
  const canOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canRead = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const listed = useKnownTerminalSessions({
    environmentId,
    threadId: MACHINE_TERMINAL_THREAD_ID,
  });
  // Without read access the list never comes, so a new terminal opens without it.
  const sessions = listed ?? (canOperate && !canRead ? NO_SESSIONS : null);
  const folder = props.folder ?? presentation?.serverConfig?.homeDirectory ?? null;
  const [uniqueSuffix, setUniqueSuffix] = useState(randomUUID);
  // Chosen once, from the first session list, so the terminal shown stays put as others come and go.
  const [defaultTerminalId, setDefaultTerminalId] = useState<string | null>(null);
  if (props.terminalId !== null) {
    // Opening the page again without a terminal looks at what runs then.
    if (defaultTerminalId !== null) setDefaultTerminalId(null);
  } else if (defaultTerminalId === null && sessions !== null && folder !== null) {
    const closing = closingTerminalIds(threadRef);
    const open = sessions.filter(({ target }) => !closing.includes(target.terminalId));
    setDefaultTerminalId(machineTerminalIdForFolder(open, folder, uniqueSuffix));
  }
  const terminalId = props.terminalId ?? defaultTerminalId;
  const running = (sessions ?? []).filter(
    ({ state }) => state.status === "running" || state.status === "starting",
  );
  const summaryOf = (id: string) =>
    sessions?.find((session) => session.target.terminalId === id)?.state.summary ?? null;
  const labelOf = (id: string) => resolveTerminalSessionLabel(id, summaryOf(id), m);
  // Waits for the list: a terminal another app started keeps the folder it was started in.
  const launchFolder =
    terminalId === null || sessions === null ? null : (summaryOf(terminalId)?.cwd ?? folder);

  const select = (id: string) => {
    setUniqueSuffix(randomUUID());
    void navigate({
      to: "/terminal/$machineEnvironmentId",
      params: { machineEnvironmentId: environmentId },
      search: { folder: props.folder ?? undefined, terminal: id },
      replace: true,
    });
  };
  const openNew = () =>
    select(
      nextTerminalId(
        [
          ...(sessions ?? []).map((session) => session.target.terminalId),
          ...(terminalId === null ? [] : [terminalId]),
        ],
        randomUUID(),
      ),
    );
  const viewportRef = useRef<HTMLDivElement>(null);
  /** Ends the terminal and, if it is the one shown, shows another running one or leaves the page. */
  const end = useStableCallback((id: string) => {
    closeTerminalSession(id);
    if (viewportRef.current === null || id !== terminalId) return;
    const closing = closingTerminalIds(threadRef);
    const next = running.find(({ target }) => !closing.includes(target.terminalId));
    if (next && next.target.terminalId !== id) select(next.target.terminalId);
    else void navigate({ to: "/", replace: true });
  });
  const requestClose = async () => {
    if (terminalId === null || isTerminalCloseConfirmPending(window)) return;
    if (await confirmTerminalClose([labelOf(terminalId)], window)) end(terminalId);
  };
  const cycle = (step: 1 | -1) => {
    const index = running.findIndex((session) => session.target.terminalId === terminalId);
    const next = running.at((index + step) % running.length);
    if (next && next.target.terminalId !== terminalId) select(next.target.terminalId);
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    const command = resolveShortcutCommand(event.nativeEvent, keybindings, {
      context: { terminalFocus: true, terminalOpen: true },
    });
    // The viewport already prevents the close shortcut's default, which would close the window.
    if (event.defaultPrevented && command !== "terminal.close") return;
    if (event.repeat && command === "terminal.close") return;
    if (command === "terminal.new") openNew();
    else if (command === "terminal.close") void requestClose();
    else if (command === "terminal.next") cycle(1);
    else if (command === "terminal.previous") cycle(-1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const machine = presentation?.entry.target.label ?? environmentId;
  return (
    <SidebarInset
      {...workspaceAreaProps("terminal", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Terminal`} className="flex-1">
            <WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbText dir={textDirection(machine)}>
                {machine}
              </WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current className="min-w-10">
              <h1 className="min-w-0">
                <WorkspaceBreadcrumbText>
                  {terminalId === null ? gt`Terminal` : labelOf(terminalId)}
                </WorkspaceBreadcrumbText>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {launchFolder === null || denied ? null : (
            <Menu>
              <MenuTrigger
                render={<Button type="button" size="xs" variant="ghost-muted" />}
                aria-label={gt`Terminal`}
              >
                <TerminalIcon className="size-3.5" />
                <span className="tabular-nums">{Math.max(running.length, 1)}</span>
                <ChevronDownIcon className="size-3" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuRadioGroup value={terminalId} onValueChange={(id: string) => select(id)}>
                  {running.map(({ target, state }) => (
                    <MenuRadioItem key={target.terminalId} value={target.terminalId}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{labelOf(target.terminalId)}</span>
                        <span dir="ltr" className="truncate text-xs text-muted-foreground">
                          {state.summary?.cwd}
                        </span>
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
                <MenuSeparator />
                <MenuItem onClick={openNew}>
                  <PlusIcon />
                  {gt`New Terminal`}
                </MenuItem>
                <MenuItem variant="destructive" onClick={() => void requestClose()}>
                  <Trash2Icon />
                  {gt`Close Terminal`}
                </MenuItem>
              </MenuPopup>
            </Menu>
          )}
        </WorkspacePageHeader>
        {terminalId === null || launchFolder === null || denied ? (
          <Empty size="compact">
            <EmptyHeader>
              <EmptyDescription>
                {denied
                  ? gt`This connection cannot control terminals.`
                  : presentation !== null && presentation.connection.phase !== "connected"
                    ? connectionStatusText(presentation.connection, m)
                    : gt`Loading…`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div
            ref={viewportRef}
            data-terminal-owner="drawer"
            className="min-h-0 min-w-0 flex-1"
            onKeyDown={handleKeyDown}
          >
            <MachineTerminalViewport
              key={terminalId}
              threadRef={threadRef}
              terminalId={terminalId}
              terminalLabel={labelOf(terminalId)}
              folder={launchFolder}
              advancedTypography={advancedTypography}
              keybindings={keybindings}
              onExited={() => end(terminalId)}
            />
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

function MachineTerminalViewport({
  folder,
  onExited,
  ...props
}: Pick<
  Parameters<typeof TerminalViewport>[0],
  "threadRef" | "terminalId" | "terminalLabel" | "advancedTypography" | "keybindings"
> & {
  readonly folder: string;
  readonly onExited: () => void;
}) {
  // A new folder would mount another surface, so the one it opened with stays.
  const [cwd] = useState(folder);
  return (
    <TerminalViewport
      {...props}
      threadId={props.threadRef.threadId}
      cwd={cwd}
      onSessionExited={onExited}
      autoFocus
      visible
    />
  );
}
