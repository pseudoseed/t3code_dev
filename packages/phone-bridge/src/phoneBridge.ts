// oxlint-disable effecttsgo/node-builtin-import -- the bridge pipes 60 pictures a second between child processes and viewers on Node streams, and runs without an Effect runtime so the package stays standalone
// oxlint-disable effecttsgo/global-timers -- same: no Effect runtime here, so readiness retries and the screenshot deadline are plain timers
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

import {
  decide,
  DENY_ALL,
  describeAction,
  describeDenial,
  makeActionLog,
  type ActionLogEntry,
  type GateDecision,
  type PhoneActor,
  type PhonePolicy,
} from "./gates.ts";
import { panelVideoFrame, takeFlvVideo } from "./panelVideo.ts";
import {
  PANEL_INPUT_ADMITTED,
  PANEL_SCREEN_CONFIG,
  panelMessage,
  panelOrientation,
  readPanelMessage,
  viewerRequests,
  type PhoneAction,
} from "./phoneInput.ts";
import { readViewerFrame, takeViewerFrames, viewerFrameToAnnexB } from "./viewerFrames.ts";

const LOOPBACK = "127.0.0.1";
const VIEWER_READY_TIMEOUT_MS = 45_000;
const VIEWER_READY_RETRY_MS = 400;
const SCREENSHOT_TIMEOUT_MS = 15_000;
const STREAM_PATH = /^\/vendor\/serve-sim\/helper\/([^/]+)\/stream\.avcc$/;
const INPUT_PATH = "/vendor/serve-sim/helper/ws";
// A viewer that cannot keep up is cut loose at this much unsent video and reconnects.
const CLIENT_BACKLOG_LIMIT_BYTES = 8 * 1024 * 1024;
const ENCODER_BACKLOG_LIMIT_BYTES = 16 * 1024 * 1024;
const STDERR_TAIL_BYTES = 4_096;

const LOW_DELAY_INPUT = [
  "-loglevel",
  "error",
  "-fflags",
  "nobuffer",
  "-flags",
  "low_delay",
  "-probesize",
  "32",
  "-analyzeduration",
  "0",
  // The phone's stream claims 1,200,000 pictures a second. Taken at its word, ffmpeg drops
  // nearly every picture as a duplicate, so the real rate is stated here.
  "-r",
  "60",
  "-f",
  "hevc",
  "-i",
  "pipe:0",
  "-an",
];

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The part of the phone's video that is screen. The phone pads its picture on the right and
 * bottom to a size its encoder likes, and H.264 needs even sides.
 */
export const pictureSize = (screen: PictureSize): PictureSize => ({
  width: screen.width - (screen.width % 2),
  height: screen.height - (screen.height % 2),
});

const crop = (size: PictureSize) => ["-vf", `crop=${size.width}:${size.height}:0:0`];

/** ffmpeg arguments that turn the phone's H.265 into the H.264 the Device panel plays. */
export const panelVideoArguments = (size: PictureSize): ReadonlyArray<string> => [
  ...LOW_DELAY_INPUT,
  ...crop(size),
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-tune",
  "zerolatency",
  "-bf",
  "0",
  // One keyframe a second: a viewer that joins or falls behind waits at most that long.
  "-g",
  "60",
  "-b:v",
  "6M",
  "-maxrate",
  "8M",
  "-bufsize",
  "4M",
  "-pix_fmt",
  "yuv420p",
  "-flush_packets",
  "1",
  "-f",
  "flv",
  "pipe:1",
];

const screenshotArguments = (size: PictureSize): ReadonlyArray<string> => [
  ...LOW_DELAY_INPUT,
  ...crop(size),
  "-frames:v",
  "1",
  "-c:v",
  "png",
  "-f",
  "image2pipe",
  "pipe:1",
];

/** Arguments for pymobiledevice3's long-running viewer, which holds the phone's video and input open. */
export const viewerArguments = (input: {
  readonly udid: string;
  readonly port: number;
  readonly password: string;
}): ReadonlyArray<string> => [
  "developer",
  "core-device",
  "display",
  "serve-web",
  "--bind",
  LOOPBACK,
  "--http-port",
  String(input.port),
  "--no-audio",
  "--password",
  input.password,
  "--udid",
  input.udid,
];

export interface PhoneScreen {
  readonly width: number;
  readonly height: number;
  /** Clockwise degrees that turn the streamed picture upright. */
  readonly rotation: number;
}

export interface PhoneBridgeOptions {
  /** pymobiledevice3's executable. It only ever runs as its own process. */
  readonly toolPath: string;
  readonly ffmpegPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly log: (message: string, detail?: Readonly<Record<string, unknown>>) => void;
  readonly now?: () => number;
  /** Called when a phone's viewer ends on its own, as it does when the phone is unplugged. */
  readonly onPhoneEnded?: (udid: string) => void;
}

export interface PhoneBridge {
  readonly origin: string;
  /** Required as a bearer token on every request and socket. */
  readonly token: string;
  readonly open: (udid: string) => Promise<PhoneOpenResult>;
  readonly isOpen: (udid: string) => boolean;
  readonly close: (udid: string) => Promise<void>;
  readonly screenshot: (udid: string) => Promise<PhoneScreenshotResult>;
  readonly screen: (udid: string) => PhoneScreen | null;
  readonly policy: (udid: string) => PhonePolicy;
  readonly setPolicy: (udid: string, policy: PhonePolicy) => void;
  readonly stopAgents: (udid: string, stopped: boolean) => void;
  readonly act: (udid: string, actor: PhoneActor, action: PhoneAction) => Promise<GateDecision>;
  readonly actionLog: (udid: string) => ReadonlyArray<ActionLogEntry>;
  readonly videoStats: (udid: string) => PhoneVideoStats | null;
  readonly stop: () => Promise<void>;
}

export type PhoneOpenResult =
  | { readonly ok: true; readonly screen: PhoneScreen }
  | { readonly ok: false; readonly reason: string };

export type PhoneScreenshotResult =
  | { readonly ok: true; readonly png: Uint8Array }
  | { readonly ok: false; readonly reason: string };

interface VideoClient {
  readonly response: NodeHttp.ServerResponse;
  waitingForKeyframe: boolean;
}

interface Transcoder {
  readonly encoder: NodeChildProcess.ChildProcessWithoutNullStreams;
  readonly source: NodeHttp.ClientRequest;
  readonly clients: Set<VideoClient>;
  description: Uint8Array | null;
  stopped: boolean;
  framesIn: number;
  framesOut: number;
}

export interface PhoneVideoStats {
  readonly viewers: number;
  /** Pictures received from the phone and pictures sent to viewers since the video started. */
  readonly framesIn: number;
  readonly framesOut: number;
}

interface Session {
  readonly udid: string;
  readonly viewer: NodeChildProcess.ChildProcess;
  readonly port: number;
  readonly authorization: string;
  readonly agent: NodeHttp.Agent;
  readonly inputSockets: Set<WebSocket>;
  readonly heldKeys: Set<number>;
  readonly log: ReturnType<typeof makeActionLog>;
  screen: PhoneScreen;
  transcoder: Transcoder | null;
  policy: PhonePolicy;
  agentsStopped: boolean;
  personActedAt: number | null;
  /** Requests reach the viewer in the order they were made. */
  inputTail: Promise<void>;
  ended: boolean;
}

const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  if (left.byteLength === 0) return right;
  const joined = new Uint8Array(left.byteLength + right.byteLength);
  joined.set(left, 0);
  joined.set(right, left.byteLength);
  return joined;
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const freeLoopbackPort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, LOOPBACK, () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() =>
        port > 0 ? resolve(port) : reject(new TypeError("No free loopback port.")),
      );
    });
  });

const field = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;

const readScreen = (codec: unknown): PhoneScreen | null => {
  const display = field(codec, "display");
  const width = field(display, "width");
  const height = field(display, "height");
  const rotation = field(display, "rotation");
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0)
    return null;
  return { width, height, rotation: typeof rotation === "number" ? rotation : 0 };
};

/**
 * Runs one pymobiledevice3 viewer per open phone and serves each phone the way the Device
 * panel expects a serve-sim helper: `stream.avcc` video and the tagged input socket.
 */
export const startPhoneBridge = async (options: PhoneBridgeOptions): Promise<PhoneBridge> => {
  const now = options.now ?? Date.now;
  const token = NodeCrypto.randomBytes(32).toString("base64url");
  const sessions = new Map<string, Session>();
  const opening = new Map<string, Promise<PhoneOpenResult>>();

  const viewerGet = (session: Session, path: string) =>
    new Promise<{ readonly status: number; readonly body: Buffer }>((resolve, reject) => {
      const request = NodeHttp.get(
        {
          host: LOOPBACK,
          port: session.port,
          path,
          headers: { authorization: session.authorization },
        },
        (response) => {
          const chunks: Array<Buffer> = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () =>
            resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }),
          );
          response.on("error", reject);
        },
      );
      request.on("error", reject);
    });

  const viewerPost = (session: Session, path: string, body: unknown) =>
    new Promise<number>((resolve, reject) => {
      const data = Buffer.from(JSON.stringify(body));
      const request = NodeHttp.request(
        {
          host: LOOPBACK,
          port: session.port,
          path,
          method: "POST",
          agent: session.agent,
          headers: {
            authorization: session.authorization,
            "content-type": "application/json",
            "content-length": data.byteLength,
          },
        },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode ?? 0));
          response.on("error", reject);
        },
      );
      request.on("error", reject);
      request.end(data);
    });

  /** Opens the viewer's video and hands each video frame over as Annex-B. */
  const openViewerVideo = (
    session: Session,
    onVideo: (annexB: Uint8Array) => void,
    onEnd: () => void,
  ) => {
    let buffered: Uint8Array = new Uint8Array();
    const request = NodeHttp.get(
      {
        host: LOOPBACK,
        port: session.port,
        path: "/stream.bin",
        headers: { authorization: session.authorization },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          onEnd();
          return;
        }
        response.on("data", (chunk: Buffer) => {
          const taken = takeViewerFrames(concat(buffered, chunk));
          buffered = taken.rest;
          for (const frame of taken.frames) {
            const message = readViewerFrame(frame);
            if (message.kind === "video") {
              const annexB = viewerFrameToAnnexB(frame);
              if (annexB) onVideo(annexB);
            } else if (message.kind === "rotation") {
              session.screen = { ...session.screen, rotation: message.degrees };
              sendScreenConfig(session);
            }
          }
        });
        response.on("end", onEnd);
        response.on("error", onEnd);
      },
    );
    request.on("error", onEnd);
    return request;
  };

  const screenConfig = (session: Session) =>
    panelMessage(PANEL_SCREEN_CONFIG, {
      ...pictureSize(session.screen),
      orientation: panelOrientation(session.screen.rotation),
      ...(session.policy.personInput ? {} : { inputUnavailable: true }),
    });

  const sendScreenConfig = (session: Session) => {
    const config = screenConfig(session);
    for (const socket of session.inputSockets) socket.send(config);
  };

  const stopTranscoder = (session: Session) => {
    const transcoder = session.transcoder;
    if (!transcoder) return;
    session.transcoder = null;
    transcoder.stopped = true;
    transcoder.source.destroy();
    transcoder.encoder.kill("SIGKILL");
    for (const client of transcoder.clients) client.response.end();
    transcoder.clients.clear();
  };

  const startTranscoder = (session: Session): Transcoder => {
    const size = pictureSize(session.screen);
    const encoder = NodeChildProcess.spawn(options.ffmpegPath, [...panelVideoArguments(size)], {
      env: options.environment,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let flv: Uint8Array = new Uint8Array();
    let atStart = true;
    const end = () => {
      if (session.transcoder === transcoder) stopTranscoder(session);
    };
    const source = openViewerVideo(
      session,
      (annexB) => {
        if (transcoder.stopped || !encoder.stdin.writable) return;
        if (encoder.stdin.writableLength > ENCODER_BACKLOG_LIMIT_BYTES) return end();
        transcoder.framesIn += 1;
        encoder.stdin.write(annexB);
      },
      end,
    );
    const transcoder: Transcoder = {
      encoder,
      source,
      clients: new Set(),
      description: null,
      stopped: false,
      framesIn: 0,
      framesOut: 0,
    };
    encoder.stdin.on("error", end);
    encoder.stderr.on("data", (chunk: Buffer) =>
      options.log("phone video encoder", { udid: session.udid, output: chunk.toString().trim() }),
    );
    encoder.on("error", end);
    encoder.on("exit", end);
    encoder.stdout.on("data", (chunk: Buffer) => {
      const taken = takeFlvVideo(concat(flv, chunk), atStart);
      flv = taken.rest;
      atStart = taken.atStart;
      for (const packet of taken.packets) {
        const frame = panelVideoFrame(packet.kind, packet.payload);
        if (packet.kind === "description") transcoder.description = frame;
        else transcoder.framesOut += 1;
        for (const client of transcoder.clients) {
          if (packet.kind === "delta" && client.waitingForKeyframe) continue;
          if (client.response.writableLength > CLIENT_BACKLOG_LIMIT_BYTES) {
            client.response.destroy();
            continue;
          }
          if (packet.kind === "keyframe") client.waitingForKeyframe = false;
          client.response.write(frame);
        }
      }
    });
    session.transcoder = transcoder;
    return transcoder;
  };

  const serveVideo = (session: Session, response: NodeHttp.ServerResponse) => {
    response.writeHead(200, {
      "content-type": "application/octet-stream",
      "cache-control": "no-store, no-transform",
    });
    const transcoder = session.transcoder ?? startTranscoder(session);
    const client: VideoClient = { response, waitingForKeyframe: true };
    if (transcoder.description) response.write(transcoder.description);
    transcoder.clients.add(client);
    response.on("close", () => {
      transcoder.clients.delete(client);
      if (transcoder.clients.size === 0 && session.transcoder === transcoder)
        stopTranscoder(session);
    });
  };

  const endSession = (session: Session) => {
    if (session.ended) return;
    session.ended = true;
    if (sessions.get(session.udid) === session) sessions.delete(session.udid);
    stopTranscoder(session);
    for (const socket of session.inputSockets) socket.close(4001, "ended");
    session.inputSockets.clear();
    session.agent.destroy();
    session.viewer.kill("SIGTERM");
  };

  const startSession = async (udid: string): Promise<PhoneOpenResult> => {
    const port = await freeLoopbackPort().catch(() => null);
    if (port === null) return { ok: false, reason: "No free port for the phone's viewer." };
    const password = NodeCrypto.randomBytes(24).toString("base64url");
    const viewer = NodeChildProcess.spawn(
      options.toolPath,
      [...viewerArguments({ udid, port, password })],
      { env: options.environment, stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderrTail = "";
    viewer.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-STDERR_TAIL_BYTES);
    });
    let exited = false;
    let spawnError: Error | null = null;
    viewer.on("error", (cause) => {
      spawnError = cause;
      exited = true;
    });
    const session: Session = {
      udid,
      viewer,
      port,
      authorization: `Basic ${Buffer.from(`viewer:${password}`).toString("base64")}`,
      agent: new NodeHttp.Agent({ keepAlive: true, maxSockets: 1 }),
      inputSockets: new Set(),
      heldKeys: new Set(),
      log: makeActionLog(),
      screen: { width: 1, height: 1, rotation: 0 },
      transcoder: null,
      policy: DENY_ALL,
      agentsStopped: false,
      personActedAt: null,
      inputTail: Promise.resolve(),
      ended: false,
    };
    viewer.on("exit", (code) => {
      exited = true;
      const wasOpen = sessions.get(udid) === session;
      endSession(session);
      if (wasOpen) {
        options.log("phone viewer ended", { udid, code });
        options.onPhoneEnded?.(udid);
      }
    });
    const deadline = now() + VIEWER_READY_TIMEOUT_MS;
    for (;;) {
      if (exited) {
        const reason = spawnError
          ? `Could not start pymobiledevice3: ${(spawnError as Error).message}`
          : `pymobiledevice3 stopped before the phone's screen was ready. ${stderrTail.trim().split("\n").at(-1) ?? ""}`;
        return { ok: false, reason: reason.trim() };
      }
      const codec = await viewerGet(session, "/codec").catch(() => null);
      if (codec?.status === 200) {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(codec.body.toString());
        } catch {}
        const screen = readScreen(parsed);
        if (screen) {
          session.screen = screen;
          break;
        }
      }
      if (now() >= deadline) {
        endSession(session);
        return {
          ok: false,
          reason:
            "The phone's screen did not start. Check that it is unlocked, trusted, and has Developer Mode on.",
        };
      }
      await delay(VIEWER_READY_RETRY_MS);
    }
    if (session.ended) return { ok: false, reason: "The phone was closed while it was opening." };
    sessions.set(udid, session);
    options.log("phone viewer started", { udid, pid: viewer.pid ?? null });
    return { ok: true, screen: session.screen };
  };

  const open = (udid: string) => {
    const existing = sessions.get(udid);
    if (existing) return Promise.resolve<PhoneOpenResult>({ ok: true, screen: existing.screen });
    const pending = opening.get(udid);
    if (pending) return pending;
    const started = startSession(udid).finally(() => opening.delete(udid));
    opening.set(udid, started);
    return started;
  };

  const act = async (udid: string, actor: PhoneActor, action: PhoneAction) => {
    const session = sessions.get(udid);
    if (!session) return { allowed: false, reason: "phone_closed" } as const;
    const at = now();
    const decision = decide(
      session.policy,
      { agentsStopped: session.agentsStopped, personActedAt: session.personActedAt },
      actor,
      at,
    );
    session.log.add({
      at,
      actor,
      action: describeAction(action),
      ...(decision.allowed ? {} : { denied: decision.reason }),
    });
    if (!decision.allowed) return decision;
    if (actor === "person") session.personActedAt = at;
    // A touch is placed on the picture a viewer sees; the phone wants it on its whole screen.
    const size = pictureSize(session.screen);
    const onScreen: PhoneAction =
      action.kind === "touch"
        ? {
            ...action,
            x: (action.x * size.width) / session.screen.width,
            y: (action.y * size.height) / session.screen.height,
          }
        : action;
    const requests = viewerRequests(onScreen, session.heldKeys);
    const sent = session.inputTail.then(async () => {
      for (const request of requests) {
        if (session.ended) return;
        await viewerPost(session, request.path, request.body).catch((cause: unknown) =>
          options.log("phone input failed", { udid, path: request.path, cause: String(cause) }),
        );
      }
    });
    session.inputTail = sent;
    await sent;
    return decision;
  };

  const screenshot = (udid: string) =>
    new Promise<PhoneScreenshotResult>((resolve) => {
      const session = sessions.get(udid);
      if (!session) return resolve({ ok: false, reason: "This phone is not open." });
      const size = pictureSize(session.screen);
      const decoder = NodeChildProcess.spawn(options.ffmpegPath, [...screenshotArguments(size)], {
        env: options.environment,
        stdio: ["pipe", "pipe", "ignore"],
      });
      const chunks: Array<Buffer> = [];
      let settled = false;
      const finish = (failure?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        source.destroy();
        decoder.kill("SIGKILL");
        const png = Buffer.concat(chunks);
        if (failure) resolve({ ok: false, reason: failure });
        else if (png.byteLength === 0)
          resolve({ ok: false, reason: "The phone sent no picture. Check that it is unlocked." });
        else resolve({ ok: true, png: new Uint8Array(png) });
      };
      const timer = setTimeout(
        () => finish("Timed out waiting for the phone's picture."),
        SCREENSHOT_TIMEOUT_MS,
      );
      const source = openViewerVideo(
        session,
        (annexB) => {
          if (!settled && decoder.stdin.writable) decoder.stdin.write(annexB);
        },
        () => decoder.stdin.end(),
      );
      decoder.stdin.on("error", () => undefined);
      decoder.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      decoder.on("error", () => finish("ffmpeg could not start."));
      decoder.on("exit", () => finish());
    });

  const authorized = (request: NodeHttp.IncomingMessage) => {
    const expected = Buffer.from(`Bearer ${token}`);
    const given = Buffer.from(request.headers.authorization ?? "");
    return given.byteLength === expected.byteLength && NodeCrypto.timingSafeEqual(given, expected);
  };

  const server = NodeHttp.createServer((request, response) => {
    if (!authorized(request)) {
      response.writeHead(401).end();
      return;
    }
    const url = new URL(request.url ?? "/", `http://${LOOPBACK}`);
    const stream = request.method === "GET" ? STREAM_PATH.exec(url.pathname) : null;
    const session = stream ? sessions.get(decodeURIComponent(stream[1]!)) : undefined;
    if (!session) {
      response.writeHead(404).end();
      return;
    }
    serveVideo(session, response);
  });

  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", `http://${LOOPBACK}`);
    const session =
      authorized(request) && url.pathname === INPUT_PATH
        ? sessions.get(url.searchParams.get("device") ?? "")
        : undefined;
    if (!session) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      session.inputSockets.add(client);
      client.send(screenConfig(session));
      client.send(panelMessage(PANEL_INPUT_ADMITTED));
      client.on("message", (data: Buffer) => {
        const action = readPanelMessage(new Uint8Array(data));
        if (action) void act(session.udid, "person", action);
      });
      client.on("close", () => session.inputSockets.delete(client));
      client.on("error", () => client.close());
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, LOOPBACK, resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  const requireSession = (udid: string) => sessions.get(udid) ?? null;

  return {
    origin: `http://${LOOPBACK}:${port}`,
    token,
    open,
    isOpen: (udid) => sessions.has(udid),
    close: async (udid) => {
      const session = sessions.get(udid);
      if (session) endSession(session);
    },
    screenshot,
    screen: (udid) => requireSession(udid)?.screen ?? null,
    policy: (udid) => requireSession(udid)?.policy ?? DENY_ALL,
    setPolicy: (udid, policy) => {
      const session = requireSession(udid);
      if (!session) return;
      session.policy = policy;
      sendScreenConfig(session);
    },
    stopAgents: (udid, stopped) => {
      const session = requireSession(udid);
      if (session) session.agentsStopped = stopped;
    },
    act,
    actionLog: (udid) => requireSession(udid)?.log.list() ?? [],
    videoStats: (udid) => {
      const transcoder = requireSession(udid)?.transcoder;
      return transcoder
        ? {
            viewers: transcoder.clients.size,
            framesIn: transcoder.framesIn,
            framesOut: transcoder.framesOut,
          }
        : null;
    },
    stop: async () => {
      for (const session of sessions.values()) endSession(session);
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
};

export { describeDenial };
