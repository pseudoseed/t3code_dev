import { View } from "react-native";

import { cn } from "../../lib/cn";
import { useHasThemeBackdrop } from "../ThemeBackdrop";
import { usePaneRole } from "./Pane";
import type { SheetPaneProps } from "./SheetPane.types";
export type { SheetPaneProps } from "./SheetPane.types";

/** The root of a pane or sheet that draws an AppBar above its ScreenContent. */
export function SheetPane(props: SheetPaneProps) {
  // The inspector column already draws the theme's backdrop; a second canvas would cover it.
  const clear = useHasThemeBackdrop();
  const inspector = usePaneRole() === "inspector";
  return (
    <View
      collapsable={false}
      className={cn(
        "flex-1",
        inspector && clear ? "" : props.surface === "screen" ? "bg-screen" : "bg-sheet",
      )}
    >
      {props.children}
    </View>
  );
}
