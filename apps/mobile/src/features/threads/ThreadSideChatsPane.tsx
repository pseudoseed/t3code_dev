import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { T, useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { SheetPane } from "../../components/ui/SheetPane";
import { useThreadListActions } from "../home/useThreadListActions";
import { SideChatNeedsDot, sideChatOpenLabel } from "./ThreadSideChatsRow";

/**
 * The thread's side chats as an inspector tab; one opens in the same column. `unavailableReason`
 * says why a new one can't start yet.
 */
export function ThreadSideChatsPane(props: {
  readonly sideChats: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpen: (sideChat: EnvironmentThreadShell) => void;
  readonly onNew: () => void;
  readonly starting: boolean;
  readonly unavailableReason: string | null;
}) {
  const gt = useGT();
  const { confirmDeleteThread } = useThreadListActions();
  return (
    <SheetPane surface="screen">
      <AppBar title={gt`Side chats`} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-1 px-3 py-2"
      >
        <View className="items-start gap-2 px-1 pb-2">
          <Button
            label={gt`New side chat`}
            icon="plus"
            tone="secondary"
            size="compact"
            loading={props.starting}
            disabled={props.starting || props.unavailableReason !== null}
            onPress={props.onNew}
          />
          {props.unavailableReason !== null ? (
            <Text className="text-sm text-foreground-muted">{props.unavailableReason}</Text>
          ) : null}
        </View>
        {props.sideChats.length === 0 ? (
          <Text className="pt-4 text-center text-sm text-foreground-muted">
            <T>No side chats</T>
          </Text>
        ) : null}
        {props.sideChats.map((sideChat) => {
          const needs = resolveThreadRequest(sideChat);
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sideChatOpenLabel(gt, sideChat.title, needs)}
                accessibilityActions={[{ name: "delete", label: gt`Delete side chat` }]}
                onAccessibilityAction={(event) => {
                  if (event.nativeEvent.actionName === "delete") confirmDeleteThread(sideChat);
                }}
                className="min-h-11 flex-row items-center gap-2.5 rounded-xl px-3 py-2 active:bg-subtle"
                onPress={() => props.onOpen(sideChat)}
              >
                <SymbolView
                  name="bubble.left.and.bubble.right"
                  size={14}
                  tintColorClassName="accent-foreground-muted"
                />
                <Text className="flex-1 text-sm text-foreground" numberOfLines={2}>
                  {sideChat.title}
                </Text>
                <SideChatNeedsDot needs={needs} />
              </Pressable>
            </Menu>
          );
        })}
      </ScrollView>
    </SheetPane>
  );
}
