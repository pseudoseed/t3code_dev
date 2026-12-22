import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import type { InspectorAddItem, InspectorTab } from "./inspector-panes";

/** Wraps instead of scrolling, so a narrow column still shows every tab, with the + pinned beside them. */
export function InspectorTabStrip(props: {
  readonly tabs: ReadonlyArray<InspectorTab>;
  readonly addItems?: ReadonlyArray<InspectorAddItem>;
}) {
  const gt = useGT();
  const addItems = props.addItems ?? [];
  return (
    <View className="flex-row items-start gap-1 px-3 py-2">
      <View className="flex-1 flex-row flex-wrap gap-0.5" accessibilityRole="tablist">
        {props.tabs.map((tab) => (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.title}
            accessibilityState={{ selected: tab.selected }}
            hitSlop={{ top: 6, bottom: 6 }}
            className={cn(
              "h-8 flex-row items-center gap-1.5 rounded-full px-2.5 active:opacity-70",
              tab.selected ? "border border-border-subtle bg-secondary" : "",
            )}
            onPress={tab.onPress}
          >
            <SymbolView
              name={tab.icon}
              size={13}
              tintColorClassName={tab.selected ? "accent-foreground" : "accent-foreground-muted"}
            />
            <Text
              className={cn(
                "text-xs",
                tab.selected ? "font-t3-medium text-foreground" : "text-foreground-muted",
              )}
              numberOfLines={1}
            >
              {tab.title}
            </Text>
            {tab.attention ? (
              <View className="size-1.5 rounded-full bg-warning-foreground" />
            ) : null}
          </Pressable>
        ))}
      </View>
      {addItems.length > 0 ? (
        <Menu
          actions={addItems.map((item) => ({
            id: item.key,
            title: item.title,
            image: item.icon,
            ...(item.disabledReason
              ? { subtitle: item.disabledReason, attributes: { disabled: true } }
              : {}),
          }))}
          onPressAction={({ nativeEvent }) =>
            addItems.find((item) => item.key === nativeEvent.event)?.onPress()
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Add to right sidebar`}
            hitSlop={6}
            className="size-8 items-center justify-center rounded-full bg-secondary active:opacity-70"
          >
            <SymbolView name="plus" size={15} tintColorClassName="accent-foreground" />
          </Pressable>
        </Menu>
      ) : null}
    </View>
  );
}
