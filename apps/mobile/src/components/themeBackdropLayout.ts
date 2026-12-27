import { isGibsonThemeId } from "@t3tools/shared/gibsonTheme";

export const SCENE_ASPECT = 3 / 2;

export interface ThemeSceneFrame {
  readonly width: number;
  readonly height: number;
  readonly left?: number;
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
}

export function resolveThemeSceneFrame(options: {
  readonly themeId: string;
  readonly window: { readonly width: number; readonly height: number };
  readonly pane: { readonly width: number; readonly height: number } | null;
  readonly origin: { readonly x: number; readonly y: number };
  readonly inspector: boolean;
  readonly horizontalInsets?: { readonly left: number; readonly right: number };
}): ThemeSceneFrame {
  if (isGibsonThemeId(options.themeId)) {
    const bounds =
      options.pane && options.pane.width > 0 && options.pane.height > 0
        ? options.pane
        : options.window;
    const insetLeft = Math.max(0, options.horizontalInsets?.left ?? 0);
    const insetRight = Math.max(0, options.horizontalInsets?.right ?? 0);
    const visibleWidth = Math.max(0, bounds.width - insetLeft - insetRight);
    const contentWidth = visibleWidth > 0 ? visibleWidth : bounds.width;
    const contentLeft = visibleWidth > 0 ? insetLeft : 0;
    const width = Math.max(bounds.width, bounds.height * SCENE_ASPECT);
    const height = width / SCENE_ASPECT;
    return {
      width,
      height,
      left: contentLeft + (contentWidth - width) / 2,
      top: bounds.height - height,
    };
  }

  const width = Math.max(options.window.width, options.window.height * 0.8);
  const height = width / SCENE_ASPECT;
  if (options.inspector) {
    return { width, height, right: 0, bottom: 0 };
  }
  return {
    width,
    height,
    left: options.window.width - width - options.origin.x,
    top: options.window.height - height - options.origin.y,
  };
}
