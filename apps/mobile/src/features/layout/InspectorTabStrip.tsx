import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import type { InspectorTab } from "./inspector-panes";

export function InspectorTabStrip(props: { readonly tabs: ReadonlyArray<InspectorTab> }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="shrink-0 grow-0"
      contentContainerClassName="flex-row gap-1 px-3 py-2"
      accessibilityRole="tablist"
    >
      {props.tabs.map((tab) => (
        <Pressable
          key={tab.key}
          accessibilityRole="tab"
          accessibilityLabel={tab.title}
          accessibilityState={{ selected: tab.selected }}
          className={cn(
            "h-8 flex-row items-center gap-1.5 rounded-full px-3 active:opacity-70",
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
          {tab.attention ? <View className="size-1.5 rounded-full bg-warning-foreground" /> : null}
        </Pressable>
      ))}
    </ScrollView>
  );
}
