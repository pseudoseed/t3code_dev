import { useNavigation, StackActions } from "@react-navigation/native";
import { presentPendingBackgroundWork } from "@t3tools/client-runtime/state/thread-execution";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  resolveThreadListStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { isPullRequestWatchTask } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { threadIssueKeyOf, type ThreadIssueLink } from "@t3tools/contracts/issue";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { part, plural, select, useGT, useMessages } from "gt-react-native";
import { use, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View, type PressableProps } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { SheetPane } from "../../components/ui/SheetPane";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { cn } from "../../lib/cn";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { deviceEnvironment } from "../../state/device";
import { useLinkedIssueDetail } from "../../state/issues";
import { useEnvironmentQuery } from "../../state/query";
import type { EnvironmentRuntimeState } from "../../state/remote-runtime-types";
import { threadDevicePreviews } from "../devices/threadDevicePreviews";
import { useThreadListActions } from "../home/useThreadListActions";
import { issueStatus } from "../issues/issuePresentation";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import {
  LinkedPullRequestRow,
  linkedPullRequestKey,
  useLinkedPullRequestLines,
} from "./LinkedPullRequestList";
import { ThreadAgentsPreview } from "./ThreadAgentsSheet";
import { sideChatOpenLabel } from "./ThreadSideChatsRow";
import { STATUS_LABEL_BY_STATUS } from "./thread-list-items";
import { useLinkedPullRequestActions } from "./useLinkedPullRequestActions";

/**
 * Everything attached to the thread, like desktop's thread details: agents, side chats, issues,
 * pull requests, background work and devices. Empty sections stay, so each can be started here.
 */
export function ThreadDetailsPane(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject | null;
  readonly runtime: EnvironmentRuntimeState | null;
  readonly sideChats: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenSideChat: (sideChat: EnvironmentThreadShell) => void;
  /** Absent where the thread can't have side chats, such as one itself. */
  readonly onNewSideChat: (() => void) | undefined;
  readonly startingSideChat: boolean;
  /** Why a new side chat can't start yet. */
  readonly sideChatUnavailableReason: string | null;
  readonly onOpenAgents: () => void;
  readonly onOpenDevices: () => void;
  readonly onOpenDevicePreview: (deviceKey: string) => void;
}) {
  const gt = useGT();
  const { thread } = props;
  return (
    <SheetPane surface="screen">
      <AppBar title={gt`Thread details`} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-5 px-4 pt-2 pb-8"
      >
        <AgentsSection thread={thread} onOpenAll={props.onOpenAgents} />
        {props.onNewSideChat || props.sideChats.length > 0 ? <SideChatsSection {...props} /> : null}
        <IssuesSection thread={thread} runtime={props.runtime} />
        <PullRequestsSection thread={thread} project={props.project} runtime={props.runtime} />
        <BackgroundWorkSection thread={thread} />
        <DevicesSection
          thread={thread}
          enabled={props.runtime?.serverConfig?.settings.enableDeviceSupport === true}
          onOpenPicker={props.onOpenDevices}
          onOpenPreview={props.onOpenDevicePreview}
        />
      </ScrollView>
    </SheetPane>
  );
}

function AgentsSection(props: {
  readonly thread: EnvironmentThreadShell;
  readonly onOpenAll: () => void;
}) {
  const gt = useGT();
  const target = { environmentId: props.thread.environmentId, threadId: props.thread.id };
  return (
    <ThreadAgentsPreview target={target}>
      {({ rows, count, liveCount, hidden }) => (
        <ListSection
          title={
            liveCount > 0
              ? gt`Agents · ${plural({ liveCount }, { one: part`${{ liveCount }} running`, other: part`${{ liveCount }} running` })}`
              : gt`Agents`
          }
        >
          {count === 0 ? <EmptyRow>{gt`No agents yet`}</EmptyRow> : rows}
          {hidden ? (
            <DetailRow
              divider
              title={gt`Show all ${{ count }} agents`}
              accessory="chevron.right"
              onPress={props.onOpenAll}
            />
          ) : null}
        </ListSection>
      )}
    </ThreadAgentsPreview>
  );
}

function SideChatsSection(props: Parameters<typeof ThreadDetailsPane>[0]) {
  const gt = useGT();
  const m = useMessages();
  const { confirmDeleteThread } = useThreadListActions();
  const { onNewSideChat, sideChatUnavailableReason: unavailable } = props;
  const sideChats = [
    ...props.sideChats.filter((sideChat) => resolveThreadRequest(sideChat) !== null),
    ...props.sideChats.filter((sideChat) => resolveThreadRequest(sideChat) === null),
  ];
  return (
    <ListSection
      title={gt`Side chats`}
      trailing={
        onNewSideChat ? (
          <SectionAction
            label={gt`New`}
            accessibilityLabel={gt`New side chat`}
            loading={props.startingSideChat}
            disabled={unavailable !== null}
            onPress={onNewSideChat}
          />
        ) : undefined
      }
      footer={onNewSideChat && unavailable !== null ? unavailable : undefined}
    >
      {sideChats.length === 0 ? <EmptyRow>{gt`No side chats`}</EmptyRow> : null}
      {sideChats.map((sideChat, index) => {
        const status = STATUS_LABEL_BY_STATUS[resolveThreadListStatus(sideChat)];
        return (
          <Menu
            key={sideChat.id}
            shouldOpenOnLongPress
            title={sideChat.title}
            actions={[
              {
                id: "delete",
                title: gt`Delete side chat`,
                image: "trash",
                attributes: { destructive: true },
              },
            ]}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event === "delete") confirmDeleteThread(sideChat);
            }}
          >
            <DetailRow
              divider={index > 0}
              icon={status?.icon ?? "bubble.left"}
              iconTint={status?.iconTintClassName}
              title={sideChat.title}
              detail={status ? m(status.label) : undefined}
              detailClassName={status?.className}
              accessibilityLabel={sideChatOpenLabel(
                gt,
                sideChat.title,
                resolveThreadRequest(sideChat),
              )}
              trailing={
                <Text className="text-xs tabular-nums text-foreground-muted">
                  <RelativeTime timestamp={sideChat.latestUserMessageAt ?? sideChat.createdAt} />
                </Text>
              }
              accessory="chevron.right"
              accessibilityActions={[{ name: "delete", label: gt`Delete side chat` }]}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === "delete") confirmDeleteThread(sideChat);
              }}
              onPress={() => props.onOpenSideChat(sideChat)}
            />
          </Menu>
        );
      })}
    </ListSection>
  );
}

function IssuesSection(props: {
  readonly thread: EnvironmentThreadShell;
  readonly runtime: EnvironmentRuntimeState | null;
}) {
  const gt = useGT();
  const links = props.thread.issues ?? [];
  const offered = props.runtime?.serverConfig?.environment.capabilities.issues === true;
  if (!offered && links.length === 0) return null;
  return (
    <ListSection title={gt`Issues`}>
      {links.length === 0 ? <EmptyRow>{gt`No linked issues`}</EmptyRow> : null}
      {links.map((link, index) => (
        <IssueRow
          key={threadIssueKeyOf(link)}
          environmentId={props.thread.environmentId}
          link={link}
          offered={offered}
          divider={index > 0}
        />
      ))}
    </ListSection>
  );
}

function IssueRow(props: {
  readonly environmentId: EnvironmentId;
  readonly link: ThreadIssueLink;
  readonly offered: boolean;
  readonly divider: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const present = usePresentFromPane();
  const { link } = props;
  const detail = useLinkedIssueDetail(props.environmentId, link);
  const status = detail === null ? null : issueStatus(detail.state);
  const title = detail?.title ?? link.title;
  return (
    <DetailRow
      divider={props.divider}
      icon={status?.icon ?? "git.issue"}
      iconTint={status?.tint}
      title={title}
      detail={[link.displayKey, status?.label].filter(Boolean).join(" · ")}
      accessibilityLabel={[gt`Issue ${{ key: link.displayKey }}`, title, status?.label]
        .filter(Boolean)
        .join(", ")}
      accessory="chevron.right"
      onPress={() => {
        if (!props.offered) {
          void tryOpenWebLink(link.url, "external-link");
          return;
        }
        present(() =>
          navigation.dispatch(
            StackActions.push("Issue", {
              environmentId: props.environmentId,
              projectId: link.projectId,
              tracker: link.tracker,
              host: link.host,
              scope: link.scope,
              issueKey: link.key,
              url: link.url,
            }),
          ),
        );
      }}
    />
  );
}

function PullRequestsSection(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject | null;
  readonly runtime: EnvironmentRuntimeState | null;
}) {
  const gt = useGT();
  const present = usePresentFromPane();
  const lines = useLinkedPullRequestLines(props.thread, props.runtime);
  const actions = useLinkedPullRequestActions(props);
  const openPullRequest = useOpenPullRequest({ context: props.thread });
  const term = changeRequestTermKind(actions.terminology);
  return (
    <ListSection
      title={gt`${select({ term }, { mr: "Merge requests", cr: "Change requests", other: "Pull requests" })}`}
      trailing={
        actions.canLink ? (
          <SectionAction
            label={gt({ context: "verb, link a pull request to the thread" })`Link`}
            accessibilityLabel={gt`${select(
              { term },
              {
                mr: "Link merge request",
                cr: "Link change request",
                other: "Link pull request",
              },
            )}`}
            onPress={actions.promptLink}
          />
        ) : undefined
      }
    >
      {lines.length === 0 ? (
        <EmptyRow>
          {gt`${select(
            { term },
            {
              mr: "No linked merge requests",
              cr: "No linked change requests",
              other: "No linked pull requests",
            },
          )}`}
        </EmptyRow>
      ) : null}
      {lines.map((line, index) => (
        <LinkedPullRequestRow
          key={linkedPullRequestKey(line)}
          line={line}
          separator={index < lines.length - 1}
          surfaceClassName="text-grouped-card"
          openPullRequest={(url) =>
            new Promise((resolve) => present(() => void openPullRequest(url).then(resolve)))
          }
          actions={actions}
        />
      ))}
    </ListSection>
  );
}

/** Commands and monitors still running. Agents and watched pull requests have their own sections. */
function BackgroundWorkSection(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const present = usePresentFromPane();
  const { thread } = props;
  const items = (
    presentPendingBackgroundWork(thread.pendingBackgroundTasks, m)?.items ?? []
  ).filter((item) => item.kind !== "subagent" && !isPullRequestWatchTask(item));
  if (items.length === 0) return null;
  return (
    <ListSection title={gt`Background work`}>
      {items.map((item, index) => (
        <DetailRow
          key={item.taskId}
          divider={index > 0}
          icon={item.needsUserAction ? "user.exclamation" : "terminal"}
          title={item.label}
          accessory="chevron.right"
          onPress={() =>
            present(() =>
              navigation.navigate("ThreadBackgroundWork", {
                environmentId: thread.environmentId,
                threadId: thread.id,
              }),
            )
          }
        />
      ))}
    </ListSection>
  );
}

function DevicesSection(props: {
  readonly thread: EnvironmentThreadShell;
  readonly enabled: boolean;
  readonly onOpenPicker: () => void;
  readonly onOpenPreview: (deviceKey: string) => void;
}) {
  const gt = useGT();
  const state = useEnvironmentQuery(
    props.enabled
      ? deviceEnvironment.state({ environmentId: props.thread.environmentId, input: {} })
      : null,
  );
  const previews = threadDevicePreviews(state.data, props.thread.id);
  return (
    <ListSection
      title={gt`Devices`}
      trailing={
        <SectionAction
          label={gt({ context: "verb, open a simulator or emulator" })`Open`}
          accessibilityLabel={gt`Open device`}
          onPress={props.onOpenPicker}
        />
      }
    >
      {previews.length === 0 ? <EmptyRow>{gt`No device open`}</EmptyRow> : null}
      {previews.map((preview, index) => (
        <DetailRow
          key={preview.key}
          divider={index > 0}
          icon="iphone"
          title={preview.name}
          detail={preview.description}
          accessibilityLabel={gt`Show ${{ device: preview.name }}`}
          accessory="chevron.right"
          onPress={() => props.onOpenPreview(preview.key)}
        />
      ))}
    </ListSection>
  );
}

/** A route opened from the inspector sheet has to wait for the sheet to close. */
function usePresentFromPane() {
  const closeInspectorSheet = use(InspectorSheetContext);
  return (open: () => void) => (closeInspectorSheet ? closeInspectorSheet(open) : open());
}

function EmptyRow(props: { readonly children: ReactNode }) {
  return <Text className="px-4 py-3 text-sm text-foreground-muted">{props.children}</Text>;
}

function SectionAction(props: {
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const disabled = props.disabled === true || props.loading === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled, busy: props.loading === true }}
      disabled={disabled}
      hitSlop={12}
      className={cn("flex-row items-center gap-1 px-2 active:opacity-60", disabled && "opacity-50")}
      onPress={props.onPress}
    >
      {props.loading ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView name="plus" size={12} tintColorClassName="accent-primary-text" />
      )}
      <Text className="font-t3-medium text-sm text-primary-text">{props.label}</Text>
    </Pressable>
  );
}

function DetailRow(props: {
  readonly icon?: AppSymbolName;
  readonly iconTint?: string | undefined;
  readonly title: string;
  readonly detail?: string | null | undefined;
  readonly detailClassName?: string | undefined;
  readonly accessibilityLabel?: string;
  readonly trailing?: ReactNode;
  readonly accessory: AppSymbolName;
  readonly divider?: boolean;
  readonly onPress: PressableProps["onPress"];
  /** Set by `Menu`, which tells a tap from its long press here. */
  readonly onTouchStart?: PressableProps["onTouchStart"];
  readonly accessibilityActions?: PressableProps["accessibilityActions"];
  readonly onAccessibilityAction?: PressableProps["onAccessibilityAction"];
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityActions={props.accessibilityActions}
      onAccessibilityAction={props.onAccessibilityAction}
      onTouchStart={props.onTouchStart}
      className="min-h-12 flex-row items-center gap-3 border-border px-4 py-2 active:bg-row-hover"
      style={{ borderTopWidth: props.divider ? StyleSheet.hairlineWidth : 0 }}
      onPress={props.onPress}
    >
      {props.icon ? (
        <SymbolView
          name={props.icon}
          size={16}
          tintColorClassName={props.iconTint ?? "accent-icon-muted"}
        />
      ) : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm text-foreground" numberOfLines={2}>
          {props.title}
        </Text>
        {props.detail ? (
          <Text
            className={cn("text-xs text-foreground-muted", props.detailClassName)}
            numberOfLines={1}
          >
            {props.detail}
          </Text>
        ) : null}
      </View>
      {props.trailing}
      <SymbolView name={props.accessory} size={11} tintColorClassName="accent-icon-subtle" />
    </Pressable>
  );
}
