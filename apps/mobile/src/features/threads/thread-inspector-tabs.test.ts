import { describe, expect, it } from "vite-plus/test";

import { threadInspectorTabs } from "./thread-inspector-tabs";

const base = {
  mode: null,
  previewTarget: undefined,
  hasCwd: true,
  agentsOffered: true,
  sideChatsOffered: true,
  sideChatIds: [],
  devicesOffered: true,
  terminalOffered: true,
} as const;
const thread = (threadId: string) => ({ type: "thread", environmentId: "env", threadId }) as const;

describe("threadInspectorTabs", () => {
  it("shows every tab the thread can use while it is still empty", () => {
    expect(threadInspectorTabs(base).keys).toEqual([
      "files",
      "git",
      "agents",
      "side-chats",
      "devices",
      "terminal",
    ]);
    expect(
      threadInspectorTabs({
        ...base,
        hasCwd: false,
        sideChatsOffered: false,
        devicesOffered: false,
        terminalOffered: false,
      }).keys,
    ).toEqual(["agents"]);
  });

  it("keeps side chats a thread already has when it can't start more", () => {
    expect(
      threadInspectorTabs({ ...base, sideChatsOffered: false, sideChatIds: ["side"] }).keys,
    ).toContain("side-chats");
  });

  it("selects the tab of the pane on screen", () => {
    expect(threadInspectorTabs({ ...base, mode: "route" }).active).toBe("files");
    expect(threadInspectorTabs({ ...base, mode: "devices" }).active).toBe("devices");
    expect(threadInspectorTabs({ ...base, mode: "side-chats" }).active).toBe("side-chats");
    expect(
      threadInspectorTabs({ ...base, mode: "agents", agentsOffered: false }).active,
    ).toBeNull();
  });

  it("maps a preview back to the tab it was opened from", () => {
    const tabs = { ...base, sideChatIds: ["side"] };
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
