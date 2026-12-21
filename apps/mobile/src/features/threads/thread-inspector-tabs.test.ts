import { describe, expect, it } from "vite-plus/test";

import { threadInspectorTabs } from "./thread-inspector-tabs";

const base = {
  mode: null,
  previewTarget: undefined,
  hasCwd: true,
  hasSubagents: false,
  sideChatIds: [],
  hasDevices: false,
  hasTerminal: false,
} as const;
const thread = (threadId: string) => ({ type: "thread", environmentId: "env", threadId }) as const;

describe("threadInspectorTabs", () => {
  it("shows only the tabs the thread has content for", () => {
    expect(threadInspectorTabs(base).keys).toEqual(["files", "git"]);
    expect(
      threadInspectorTabs({
        ...base,
        hasSubagents: true,
        sideChatIds: ["side"],
        hasDevices: true,
        hasTerminal: true,
      }).keys,
    ).toEqual(["files", "git", "agents", "side-chats", "devices", "terminal"]);
    expect(threadInspectorTabs({ ...base, hasCwd: false }).keys).toEqual([]);
  });

  it("selects the tab of the pane on screen", () => {
    expect(threadInspectorTabs({ ...base, mode: "route" }).active).toBe("files");
    expect(threadInspectorTabs({ ...base, mode: "git" }).active).toBe("git");
    expect(threadInspectorTabs({ ...base, mode: "agents" }).active).toBeNull();
  });

  it("maps a preview back to the tab it was opened from", () => {
    const tabs = { ...base, hasSubagents: true, sideChatIds: ["side"], hasDevices: true };
    const device = { type: "device", environmentId: "env", threadId: "parent" } as const;
    expect(threadInspectorTabs({ ...tabs, previewTarget: device }).active).toBe("devices");
    expect(threadInspectorTabs({ ...tabs, previewTarget: thread("side") }).active).toBe(
      "side-chats",
    );
    expect(
      threadInspectorTabs({ ...tabs, previewTarget: { ...thread("child"), fromAgents: true } })
        .active,
    ).toBe("agents");
    expect(threadInspectorTabs({ ...tabs, previewTarget: thread("other") }).active).toBeNull();
  });
});
