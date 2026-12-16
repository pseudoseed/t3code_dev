// oxlint-disable effecttsgo/node-builtin-import -- the bridge under test runs a real child process, so its stand-in viewer is a real one too
// oxlint-disable effecttsgo/global-fetch -- the stand-in viewer is asked over plain HTTP, with no Effect runtime in this package
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { WebSocket } from "ws";

import { PERSON_PRIORITY_MS, type PhonePolicy } from "./gates.ts";
import { startPhoneBridge, type PhoneBridge } from "./phoneBridge.ts";
import { panelMessage } from "./phoneInput.ts";

// Stands in for pymobiledevice3's viewer: records the input it is sent, and can hold one
// request open or refuse one so a test can decide what happens around it.
const STAND_IN_VIEWER = `
import fs from "node:fs";
import http from "node:http";
const port = Number(process.argv[process.argv.indexOf("--http-port") + 1]);
const seen = [];
const waiting = [];
let holdNext = false, refuseNext = false, release = null, arrived = null;
const settle = () => {
  for (const wait of [...waiting])
    if (seen.length >= wait.count) { waiting.splice(waiting.indexOf(wait), 1); wait.done(); }
};
const read = (request) => new Promise((resolve) => {
  let text = "";
  request.on("data", (chunk) => (text += chunk));
  request.on("end", () => resolve(text));
});
http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://viewer");
  if (url.pathname === "/codec")
    return response.end(JSON.stringify({ display: { width: 1000, height: 2000, rotation: 0 } }));
  if (url.pathname === "/__hold") { holdNext = true; return response.end(); }
  if (url.pathname === "/__held") { if (!release) await new Promise((done) => (arrived = done)); return response.end(); }
  if (url.pathname === "/__release") { release?.(); release = null; return response.end(); }
  if (url.pathname === "/__refuse") { refuseNext = true; return response.end(); }
  if (url.pathname === "/__seen") {
    const count = Number(url.searchParams.get("count") ?? 0);
    if (seen.length < count) await new Promise((done) => waiting.push({ count, done }));
    return response.end(JSON.stringify(seen));
  }
  const body = JSON.parse(await read(request));
  if (holdNext) {
    holdNext = false;
    await new Promise((done) => { release = done; arrived?.(); arrived = null; });
  }
  seen.push({ path: url.pathname, ...body });
  response.statusCode = refuseNext ? 500 : 200;
  refuseNext = false;
  response.end();
  settle();
}).listen(port, "127.0.0.1", () => fs.writeFileSync(process.env.STAND_IN_PORT_FILE, String(port)));
`;

const UDID = "phone-under-test";
const OPEN: PhonePolicy = { personInput: true, agentInput: true, agentUntil: null, agentApps: [] };
const HOME = { kind: "button", name: "home" } as const;
const AXIS = 65_535;
const contact = (x: number, y: number) => ({
  path: "/touch",
  type: "contact",
  x: Math.round(x * AXIS),
  y: Math.round(y * AXIS),
});
const lifted = (x: number, y: number) => ({ ...contact(x, y), type: "release" });
const pressed = (name: string) => ({ path: "/button", name, state: "press" });

interface Rig {
  readonly bridge: PhoneBridge;
  readonly viewer: (path: string) => Promise<string>;
  readonly seen: (count: number) => Promise<ReadonlyArray<unknown>>;
  readonly advance: (ms: number) => void;
  /** A Device panel viewer's input socket. `send` returns once the bridge has taken the message. */
  readonly panel: () => Promise<{
    readonly send: (tag: number, payload: unknown) => Promise<void>;
    readonly leave: () => void;
  }>;
  readonly stop: () => Promise<void>;
}

const startRig = async (): Promise<Rig> => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "phone-bridge-"));
  const portFile = NodePath.join(dir, "port");
  NodeFS.writeFileSync(NodePath.join(dir, "viewer.mjs"), STAND_IN_VIEWER);
  NodeFS.writeFileSync(
    NodePath.join(dir, "viewer"),
    `#!/bin/sh\nexec "${process.execPath}" "${NodePath.join(dir, "viewer.mjs")}" "$@"\n`,
    { mode: 0o755 },
  );
  let clock = 1_000_000;
  const bridge = await startPhoneBridge({
    toolPath: NodePath.join(dir, "viewer"),
    ffmpegPath: "/usr/bin/false",
    environment: { ...process.env, STAND_IN_PORT_FILE: portFile },
    log: () => undefined,
    now: () => clock,
  });
  const opened = await bridge.open(UDID);
  if (!opened.ok) throw new Error(opened.reason);
  bridge.setPolicy(UDID, OPEN);
  const port = NodeFS.readFileSync(portFile, "utf8");
  const viewer = (path: string) =>
    fetch(`http://127.0.0.1:${port}${path}`).then((response) => response.text());
  const sockets: Array<WebSocket> = [];
  return {
    bridge,
    viewer,
    seen: async (count) => JSON.parse(await viewer(`/__seen?count=${count}`)),
    advance: (ms) => {
      clock += ms;
    },
    panel: async () => {
      const socket = new WebSocket(
        `${bridge.origin.replace("http", "ws")}/vendor/serve-sim/helper/ws?device=${UDID}`,
        { headers: { authorization: `Bearer ${bridge.token}` } },
      );
      sockets.push(socket);
      await new Promise((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
      });
      return {
        // The bridge answers the ping after it has taken the message before it.
        send: (tag, payload) =>
          new Promise<void>((resolve) => {
            socket.send(panelMessage(tag, payload));
            socket.once("pong", () => resolve());
            socket.ping();
          }),
        leave: () => socket.close(),
      };
    },
    stop: async () => {
      for (const socket of sockets) socket.terminate();
      await bridge.stop();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
};

const TOUCH = 0x03;
const KEY = 0x06;

describe("the owner's gates on a phone's input", () => {
  let rig: Rig | null = null;
  afterEach(async () => {
    await rig?.stop();
    rig = null;
  });

  it("keeps agents out while a person holds a touch, and for a moment after they let go", async () => {
    rig = await startRig();
    const panel = await rig.panel();
    await panel.send(TOUCH, { type: "begin", x: 0.5, y: 0.5 });
    rig.advance(PERSON_PRIORITY_MS * 5);
    expect(await rig.bridge.act(UDID, "agent", HOME)).toEqual({
      allowed: false,
      reason: "person_in_control",
    });

    await panel.send(TOUCH, { type: "end", x: 0.5, y: 0.5 });
    rig.advance(PERSON_PRIORITY_MS - 1);
    expect((await rig.bridge.act(UDID, "agent", HOME)).allowed).toBe(false);
    rig.advance(1);
    expect(await rig.bridge.act(UDID, "agent", HOME)).toEqual({ allowed: true });
  });

  it("lifts the touch and keys a viewer was holding when it disconnects", async () => {
    rig = await startRig();
    const panel = await rig.panel();
    await panel.send(TOUCH, { type: "begin", x: 0.25, y: 0.5 });
    await panel.send(KEY, { type: "down", usage: 4 });
    panel.leave();

    expect(await rig.seen(4)).toEqual([
      contact(0.25, 0.5),
      { path: "/key", usages: [4] },
      lifted(0.25, 0.5),
      { path: "/key", usages: [] },
    ]);
    // What the owner tapped is theirs: the log says that they touched, never where.
    expect(rig.bridge.actionLog(UDID).map((entry) => entry.action)).toEqual([
      "touch begin",
      "key down",
      "touch end",
      "key up",
    ]);
  });

  it("does not send input that was still waiting when the owner turned taps off", async () => {
    rig = await startRig();
    const panel = await rig.panel();
    await rig.viewer("/__hold");
    await panel.send(TOUCH, { type: "begin", x: 0.2, y: 0.2 });
    await rig.viewer("/__held");
    await panel.send(TOUCH, { type: "move", x: 0.6, y: 0.6 });

    rig.bridge.setPolicy(UDID, { ...OPEN, personInput: false });
    await rig.viewer("/__release");
    rig.advance(PERSON_PRIORITY_MS);
    await rig.bridge.act(UDID, "agent", HOME);

    // The finger that was already down is lifted; the move that waited is never sent.
    expect(await rig.seen(3)).toEqual([contact(0.2, 0.2), lifted(0.6, 0.6), pressed("home")]);
  });

  it("tells an agent when the phone did not take its input", async () => {
    rig = await startRig();
    await rig.viewer("/__refuse");
    expect(await rig.bridge.act(UDID, "agent", HOME)).toEqual({
      allowed: false,
      reason: "not_taken",
    });
  });
});
