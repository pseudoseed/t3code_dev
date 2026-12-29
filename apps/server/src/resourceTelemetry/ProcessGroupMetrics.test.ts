import type { ResourceTelemetryProcess } from "@t3tools/contracts/resourceTelemetry";
import { describe, expect, it } from "vite-plus/test";

import { groupProcesses } from "./ProcessGroupMetrics.ts";

const process = (
  pid: number,
  ppid: number,
  name: string,
  category: ResourceTelemetryProcess["category"] = "server-child",
) =>
  ({
    identity: { pid },
    ppid,
    name,
    command: name,
    category,
    residentBytes: 1,
    cpuPercent: 0,
  }) as ResourceTelemetryProcess;

const counts = (...args: Parameters<typeof groupProcesses>) =>
  Object.fromEntries([...groupProcesses(...args)].map(([group, total]) => [group, total.count]));

describe("groupProcesses", () => {
  it("names each tree after the process the server started, through the Linux launcher", () => {
    const processes = [
      process(1, 0, "t3", "server"),
      process(2, 1, "t3"),
      process(3, 2, "claude"),
      process(4, 3, "bash"),
      process(5, 2, "codex"),
      process(6, 1, "zsh"),
    ];
    expect(counts(processes, 2)).toEqual({ server: 1, other: 1, claude: 2, codex: 1, terminal: 1 });
  });

  it("recognizes providers whose process name is not the provider's", () => {
    const processes = [
      process(1, 0, "t3", "server"),
      // Claude Code's native install names its executable after its version.
      process(2, 1, "2.1.358"),
      process(3, 2, "zsh"),
      process(4, 1, "agy"),
    ];
    expect(counts(processes, undefined)).toEqual({ server: 1, claude: 2, antigravity: 1 });
  });
});
