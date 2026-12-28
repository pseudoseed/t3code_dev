import "~/index.css";
import { T3_CODE_DARK_THEME_COLORS } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { refreshTheme } from "../../hooks/useTheme";
import { applyThemeColorPreview, applyThemePalette } from "../../themePalette";
import { HiddenThreadContext } from "./backgroundThread";
import { GibsonBackdrop } from "./GibsonBackdrop";

function selectTheme(themeId: string) {
  window.localStorage.setItem("t3code:theme", themeId);
  window.localStorage.setItem("t3code:theme-appearance-mode", "dark");
  window.localStorage.setItem("t3code:theme-follow-system", "false");
  refreshTheme();
}

function useThemeCleanup() {
  return {
    [Symbol.dispose]() {
      applyThemePalette("dark", "dark");
      window.localStorage.removeItem("t3code:theme");
      window.localStorage.removeItem("t3code:theme-halves");
      window.localStorage.removeItem("t3code:theme-appearance-mode");
      window.localStorage.removeItem("t3code:theme-follow-system");
      refreshTheme();
    },
  };
}

describe("GibsonBackdrop", () => {
  it("renders tower lights and PCB pulses for bundled Glass V4, and nothing for non-Gibson themes", async () => {
    using _cleanup = useThemeCleanup();
    selectTheme("pc-gibson-95-v4");

    await using screen = await render(<GibsonBackdrop />);
    const root = screen.container.querySelector('[data-gibson-backdrop="pc-gibson-95-v4"]');
    expect(root).not.toBeNull();
    expect(screen.container.querySelectorAll("[data-gibson-tower-light]")).toHaveLength(4);
    expect(screen.container.querySelector('[data-gibson-pcb-pulses="true"]')).not.toBeNull();

    applyThemeColorPreview(T3_CODE_DARK_THEME_COLORS, "dark", undefined);
    await expect.poll(() => screen.container.querySelector("[data-gibson-backdrop]")).toBeNull();

    applyThemePalette("pc-gibson-95-v4", "dark");
    await expect
      .poll(() => screen.container.querySelector('[data-gibson-backdrop="pc-gibson-95-v4"]'))
      .not.toBeNull();

    selectTheme("group-b");
    await expect.poll(() => screen.container.querySelector("[data-gibson-backdrop]")).toBeNull();
  });

  it("matches each Gibson theme variant to its tower and PCB layers", async () => {
    using _cleanup = useThemeCleanup();
    selectTheme("pc-gibson-95-v3");

    await using screen = await render(<GibsonBackdrop />);
    expect(screen.container.querySelectorAll("[data-gibson-tower-light]")).toHaveLength(4);
    expect(screen.container.querySelector('[data-gibson-pcb-pulses="true"]')).toBeNull();

    selectTheme("pc-gibson-95-pcb");
    await expect
      .poll(() => screen.container.querySelector('[data-gibson-backdrop="pc-gibson-95-pcb"]'))
      .not.toBeNull();
    expect(screen.container.querySelectorAll("[data-gibson-tower-light]")).toHaveLength(0);
    expect(screen.container.querySelector('[data-gibson-pcb-pulses="true"]')).not.toBeNull();
  });

  it("unmounts animated backdrop layers when the thread is hidden or the window leaves view", async () => {
    using _cleanup = useThemeCleanup();
    selectTheme("pc-gibson-95-v4");

    await using screen = await render(
      <HiddenThreadContext value={true}>
        <GibsonBackdrop />
      </HiddenThreadContext>,
    );
    expect(screen.container.querySelector("[data-gibson-backdrop]")).toBeNull();

    await screen.rerender(
      <HiddenThreadContext value={false}>
        <GibsonBackdrop />
      </HiddenThreadContext>,
    );
    await expect
      .poll(() => screen.container.querySelector('[data-gibson-backdrop="pc-gibson-95-v4"]'))
      .not.toBeNull();

    const originalVisibilityState = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "visibilityState",
    );
    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      await expect.poll(() => screen.container.querySelector("[data-gibson-backdrop]")).toBeNull();

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      await expect
        .poll(() => screen.container.querySelector('[data-gibson-backdrop="pc-gibson-95-v4"]'))
        .not.toBeNull();
    } finally {
      if (originalVisibilityState) {
        Object.defineProperty(document, "visibilityState", originalVisibilityState);
      } else {
        Reflect.deleteProperty(document, "visibilityState");
      }
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });

  it("pauses composer mascot and disk CSS animations inside inert hidden threads", async () => {
    using _cleanup = useThemeCleanup();
    selectTheme("pc-gibson-95-v4");

    await using screen = await render(
      <div inert>
        <div data-workspace-area="composer">
          <div data-slot="composer-host">
            <div>
              <form data-chat-composer-form />
            </div>
          </div>
        </div>
      </div>,
    );
    const form = screen.container.querySelector("form[data-chat-composer-form]");
    expect(form).not.toBeNull();
    expect(window.getComputedStyle(form!, "::before").animationPlayState).toContain("paused");
    expect(window.getComputedStyle(form!, "::after").animationPlayState).toContain("paused");
  });
});
