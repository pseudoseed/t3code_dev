// oxlint-disable effecttsgo/node-builtin-import -- Runs the embedded integration in a real synchronous zsh process.
import * as NodeFS from "node:fs";
import * as NodeChildProcess from "node:child_process";
import { describe, expect, it } from "vite-plus/test";
import { ZSH_SCRIPTS } from "./scripts.ts";

function prompt(initial: string, render = false) {
  const result = NodeChildProcess.spawnSync("/bin/zsh", ["-f"], {
    input: `PS1=$T3CODE_TEST_PROMPT\n${ZSH_SCRIPTS[".zshrc"]}\nrepeat 100 __t3code_mark_prompt\n${render ? 'print -Pn -- "$PS1"' : 'print -rn -- "$PS1"'}`,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: "/nonexistent-t3-prompt-test",
      TERM: "xterm-256color",
      T3CODE_TEST_PROMPT: initial,
    },
    timeout: 5_000,
    encoding: "utf8",
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.replaceAll("\x1b]133;C\x07", "");
}

describe.skipIf(!NodeFS.existsSync("/bin/zsh"))("zsh prompt integration", () => {
  it("separates the stock prompt's directory and input with width-aware colors", () => {
    const value = prompt("%n@%m %1~ %# ");
    expect(value).toBe("\n%F{cyan}%n@%m%f %F{blue}%B%~%b%f\n%F{blue}%#%f %{\x1b]133;B\x07%}");
    const rendered = prompt("%m%# ", true);
    expect(rendered).toContain("\x1b[34m");
    expect(rendered).toContain("\x1b[36m");
    expect(rendered).not.toContain("%F{");
  });

  it("preserves custom prompts and adds exactly one invisible input marker", () => {
    expect(prompt("CUSTOM %~ > ")).toBe("CUSTOM %~ > %{\x1b]133;B\x07%}");
  });

  // Ghostty clears from the prompt start to the bottom on resize by default, which blanks output
  // that arrived while the shell sat at its prompt (a reopened mobile terminal lost its history).
  it("asks the terminal to redraw only the prompt's last line on resize", () => {
    const result = NodeChildProcess.spawnSync("/bin/zsh", ["-f"], {
      input: `${ZSH_SCRIPTS[".zshrc"]}\n__t3code_precmd`,
      env: { PATH: "/usr/bin:/bin", HOME: "/nonexistent-t3-prompt-test", TERM: "xterm-256color" },
      timeout: 5_000,
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("\x1b]133;A;redraw=last\x07");
  });
});
