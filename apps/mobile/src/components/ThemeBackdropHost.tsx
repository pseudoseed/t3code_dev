import { createContext, use } from "react";

/** True when a native column container already paints ThemeBackdrop behind this screen. */
export const ThemeBackdropHostContext = createContext(false);

export function useHasHostThemeBackdrop(): boolean {
  return use(ThemeBackdropHostContext);
}
