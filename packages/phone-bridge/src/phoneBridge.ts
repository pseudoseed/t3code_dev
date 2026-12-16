// oxlint-disable effecttsgo/node-builtin-import -- the bridge pipes 60 pictures a second between child processes and viewers on Node streams, and runs without an Effect runtime so the package stays standalone
// oxlint-disable effecttsgo/global-timers -- same: no Effect runtime here, so readiness retries and the screenshot deadline are plain timers
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

import {
  appAllowed,
  decide,
  DENY_ALL,
  describeAction,
  describeDenial,
  isRelease,
  leavesAllowedApps,
  makeActionLog,
  type ActionLogEntry,
  type InputResult,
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
  type PhoneButton,
} from "./phoneInput.ts";
import { keyStrokes, strokeKeySets } from "./phoneKeys.ts";
import { findElement, listElements, type ScreenRead } from "./screenElements.ts";
import { makeStepWatch, takePngs, takeThumbs } from "./screenWatch.ts";
import { readViewerFrame, takeViewerFrames, viewerFrameToAnnexB } from "./viewerFrames.ts";

const LOOPBACK = "127.0.0.1";
const VIEWER_READY_TIMEOUT_MS = 45_000;
const VIEWER_READY_RETRY_MS = 400;
// A viewer that takes a request and never answers must not hold opening or input forever.
const VIEWER_REQUEST_TIMEOUT_MS = 5_000;
const SCREENSHOT_TIMEOUT_MS = 15_000;
// The watcher decodes the phone's video for agents; it stops this long after they last used it.
const WATCH_IDLE_MS = 60_000;
const LOOK_TIMEOUT_MS = 8_000;
const CHANGE_TIMEOUT_MS = 2_000;
const STILL_TIMEOUT_MS = 4_000;
// A step that expects no change still gets this long for the screen to start reacting. What
// is read next is then the screen after the step: read sooner, an app the step just left
// still counts as in front, and reading it brings it back.
const SETTLE_GRACE_MS = 600;
const TAP_HOLD_MS = 60;
const SWIPE_SAMPLE_MS = 16;
const SWIPE_DEFAULT_MS = 250;
const KEY_GAP_MS = 25;
const THUMB_DIVISOR = 20;
const LOOK_PICTURES_PER_SECOND = 8;
const MAX_STEPS = 20;
const HELPER_PATH = /^\/vendor\/serve-sim\/helper\/([^/]+)\/(stream\.avcc|activity)$/;
/** How many of the latest log entries the owner is shown. */
const ACTIVITY_SHOWN = 200;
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
const pictureSize = (screen: PictureSize): PictureSize => ({
  width: screen.width - (screen.width % 2),
  height: screen.height - (screen.height % 2),
});

const crop = (size: PictureSize) => ["-vf", `crop=${size.width}:${size.height}:0:0`];

/** ffmpeg arguments that turn the phone's H.265 into the H.264 the Device panel plays. */
const panelVideoArguments = (size: PictureSize): ReadonlyArray<string> => [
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

/** The picture an agent gets: half the screen's size, which costs it a quarter of the tokens. */
const lookSize = (screen: PictureSize): PictureSize => {
  const size = pictureSize(screen);
  const half = (side: number) => Math.max(2, Math.round(side / 4) * 2);
  return { width: half(size.width), height: half(size.height) };
};

const thumbSize = (screen: PictureSize): PictureSize => {
  const size = pictureSize(screen);
  return {
    width: Math.max(8, Math.floor(size.width / THUMB_DIVISOR)),
    height: Math.max(8, Math.floor(size.height / THUMB_DIVISOR)),
  };
};

/** ffmpeg arguments for the watcher: raw grayscale thumbs on stdout and half-size PNGs on fd 3. */
const watcherArguments = (screen: PictureSize): ReadonlyArray<string> => {
  const size = pictureSize(screen);
  const thumb = thumbSize(screen);
  const look = lookSize(screen);
  return [
    ...LOW_DELAY_INPUT,
    "-filter_complex",
    `[0:v]crop=${size.width}:${size.height}:0:0,split=2[a][b];` +
      `[a]scale=${thumb.width}:${thumb.height}:flags=fast_bilinear,format=gray[thumb];` +
      `[b]fps=${LOOK_PICTURES_PER_SECOND},scale=${look.width}:${look.height}:flags=bilinear[look]`,
    "-map",
    "[thumb]",
    "-flush_packets",
    "1",
    "-f",
    "rawvideo",
    "pipe:1",
    "-map",
    "[look]",
    "-c:v",
    "png",
    "-compression_level",
    "1",
    "-flush_packets",
    "1",
    "-f",
    "image2pipe",
    "pipe:3",
  ];
};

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
const viewerArguments = (input: {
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

type Refusal = { readonly ok: false; readonly reason: string };

/**
 * The helper app on the phone, when the machine has one set up. It opens apps and reads the
 * front app's screen as text. Without it agents work from pictures alone.
 */
export interface PhoneHelper {
  /** Brings an app to the front and binds screen reads to it. */
  readonly open: (
    udid: string,
    app: string,
    cancelled?: AbortSignal,
  ) => Promise<{ readonly ok: true } | Refusal>;
  /** The screen of the app in front, when that is the app last opened here. */
  readonly read: (udid: string) => Promise<PhoneScreenRead>;
}

export type PhoneScreenRead = { readonly ok: true; readonly screen: ScreenRead } | Refusal;

export interface PhoneBridgeOptions {
  /** pymobiledevice3's executable. It only ever runs as its own process. */
  readonly toolPath: string;
  readonly ffmpegPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly log: (message: string, detail?: Readonly<Record<string, unknown>>) => void;
  readonly now?: () => number;
  /** Called when a phone's viewer ends on its own, as it does when the phone is unplugged. */
  readonly onPhoneEnded?: (udid: string) => void;
  readonly helper?: PhoneHelper;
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
  readonly act: (udid: string, actor: PhoneActor, action: PhoneAction) => Promise<InputResult>;
  readonly actionLog: (udid: string) => ReadonlyArray<ActionLogEntry>;
  readonly videoStats: (udid: string) => PhoneVideoStats | null;
  /** A half-size PNG of the screen as it is now. Agents are held to the phone's gates. */
  readonly look: (udid: string, actor: PhoneActor) => Promise<PhoneLookResult>;
  /** Runs steps for an agent at the phone's speed and stops at the first surprise. */
  readonly runSteps: (
    udid: string,
    steps: ReadonlyArray<PhoneStep>,
    cancelled?: AbortSignal,
  ) => Promise<PhoneStepsResult>;
  readonly stop: () => Promise<void>;
}

export type PhoneOpenResult =
  | { readonly ok: true; readonly screen: PhoneScreen }
  | { readonly ok: false; readonly reason: string };

export type PhoneScreenshotResult =
  | { readonly ok: true; readonly png: Uint8Array }
  | { readonly ok: false; readonly reason: string };

export type PhoneLookResult =
  | {
      readonly ok: true;
      readonly png: Uint8Array;
      readonly width: number;
      readonly height: number;
    }
  | { readonly ok: false; readonly reason: string };

type Expectation = "change" | "none";

/** One thing to do on the phone. Positions are pixels of the picture `look` returns. */
export type PhoneStep =
  | {
      readonly do: "tap";
      /** The name of the thing to tap, read from the screen. Used in place of x and y. */
      readonly on?: string;
      readonly x?: number;
      readonly y?: number;
      readonly expect?: Expectation;
    }
  /** Brings an app to the front by bundle id. */
  | { readonly do: "open"; readonly app: string }
  | {
      readonly do: "swipe";
      readonly x: number;
      readonly y: number;
      readonly toX: number;
      readonly toY: number;
      readonly ms?: number;
      readonly expect?: Expectation;
    }
  | { readonly do: "press"; readonly button: PhoneButton; readonly expect?: Expectation }
  | { readonly do: "type"; readonly text: string; readonly expect?: Expectation }
  | { readonly do: "wait"; readonly ms?: number };

export interface PhoneStepOutcome {
  readonly step: number;
  /** `changed`: the screen reacted. `unchanged`: it did not. `sent`: nothing was expected. */
  readonly outcome: "changed" | "unchanged" | "sent" | "waited";
  readonly ms: number;
  /** The screen was still moving when the wait for it ended. */
  readonly stillMoving?: boolean;
}

export interface PhoneStepsResult {
  readonly outcomes: ReadonlyArray<PhoneStepOutcome>;
  /** Set when the run ended before its last step. */
  readonly stopped?: { readonly step: number; readonly reason: string };
  readonly look: PhoneLookResult;
  /** What is on the final screen, by name, when the helper app could read it. */
  readonly elements?: ReadonlyArray<string>;
}

interface Watcher {
  readonly decoder: NodeChildProcess.ChildProcess;
  readonly source: NodeHttp.ClientRequest;
  readonly thumbListeners: Set<(thumb: Uint8Array) => void>;
  readonly lookWaiters: Set<(png: Uint8Array | null) => void>;
  thumb: Uint8Array | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
}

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

/** What one viewer of the Device panel holds down on the phone. */
interface Held {
  touch: { readonly x: number; readonly y: number } | null;
  readonly keys: Set<number>;
}

interface Session {
  readonly udid: string;
  readonly viewer: NodeChildProcess.ChildProcess;
  readonly port: number;
  readonly authorization: string;
  readonly agent: NodeHttp.Agent;
  /** Each viewer's input socket, with what that viewer holds down. */
  readonly inputSockets: Map<WebSocket, Held>;
  readonly heldKeys: Set<number>;
  readonly log: ReturnType<typeof makeActionLog>;
  screen: PhoneScreen;
  transcoder: Transcoder | null;
  watcher: Watcher | null;
  /** Agent runs on one phone happen one after another. */
  agentTail: Promise<unknown>;
  policy: PhonePolicy;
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

/** A bundle id, and nothing the helper's command line could read as an option or a link. */
const APP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
const CANCELLED = "The call was cancelled, so the rest of its steps were not run.";
/** One agent call may hold a phone this long. */
const RUN_LIMIT_MS = 120_000;
/** With an app list, a type step checks the app in front again this often, and after Enter. */
const RECHECK_APP_KEYS = 10;
const ENTER_KEY = 0x28;
const NOT_TAKEN = "The phone did not take this input. Look at the screen before going on.";
const NO_HELPER =
  "This needs the helper app, which is not set up on this machine. Tap by x and y from the picture.";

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
  // Sessions still waiting for the phone's screen, so a close or stop can end them too.
  const starting = new Map<string, Session>();
  // A phone's log outlives its sessions: closing and reopening must not erase it.
  const logs = new Map<string, ReturnType<typeof makeActionLog>>();
  let stopped = false;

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
      request.setTimeout(VIEWER_REQUEST_TIMEOUT_MS, () =>
        request.destroy(new Error("The viewer did not answer.")),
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
      request.setTimeout(VIEWER_REQUEST_TIMEOUT_MS, () =>
        request.destroy(new Error("The viewer did not answer.")),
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
    for (const socket of session.inputSockets.keys()) socket.send(config);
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
    stopWatcher(session);
    for (const socket of session.inputSockets.keys()) socket.close(4001, "ended");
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
    // If this process is killed, the shell's stdin closes and it ends the viewer with it.
    const guard =
      viewer.pid === undefined
        ? null
        : NodeChildProcess.spawn("/bin/sh", ["-c", 'read _; kill "$1"', "sh", String(viewer.pid)], {
            stdio: ["pipe", "ignore", "ignore"],
          });
    guard?.on("error", () => undefined);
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
      inputSockets: new Map(),
      heldKeys: new Set(),
      log: logs.get(udid) ?? makeActionLog(),
      screen: { width: 1, height: 1, rotation: 0 },
      transcoder: null,
      watcher: null,
      agentTail: Promise.resolve(),
      policy: DENY_ALL,
      personActedAt: null,
      inputTail: Promise.resolve(),
      ended: false,
    };
    viewer.on("exit", (code) => {
      exited = true;
      guard?.kill("SIGKILL");
      const wasOpen = sessions.get(udid) === session;
      endSession(session);
      if (wasOpen) {
        options.log("phone viewer ended", { udid, code });
        options.onPhoneEnded?.(udid);
      }
    });
    logs.set(udid, session.log);
    starting.set(udid, session);
    const closedEarly = {
      ok: false,
      reason: "The phone was closed while it was opening.",
    } as const;
    const deadline = now() + VIEWER_READY_TIMEOUT_MS;
    for (;;) {
      if (session.ended || stopped) {
        endSession(session);
        return closedEarly;
      }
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
    if (session.ended || stopped) {
      endSession(session);
      return closedEarly;
    }
    sessions.set(udid, session);
    options.log("phone viewer started", { udid, pid: viewer.pid ?? null });
    return { ok: true, screen: session.screen };
  };

  const open = (udid: string) => {
    const existing = sessions.get(udid);
    if (existing) return Promise.resolve<PhoneOpenResult>({ ok: true, screen: existing.screen });
    const pending = opening.get(udid);
    if (pending) return pending;
    const started = startSession(udid).finally(() => {
      opening.delete(udid);
      starting.delete(udid);
    });
    opening.set(udid, started);
    return started;
  };

  const gateFor = (session: Session, actor: PhoneActor) =>
    decide(
      session.policy,
      {
        personActedAt: session.personActedAt,
        personHolding: [...session.inputSockets.values()].some(
          (held) => held.touch !== null || held.keys.size > 0,
        ),
      },
      actor,
      now(),
    );

  const act = async (
    udid: string,
    actor: PhoneActor,
    action: PhoneAction,
    held?: Held,
    cancelled?: AbortSignal,
  ): Promise<InputResult> => {
    const session = sessions.get(udid);
    if (!session) return { allowed: false, reason: "phone_closed" };
    const at = now();
    const release = isRelease(action);
    const admitted = gateFor(session, actor);
    session.log.add({
      at,
      actor,
      action: describeAction(action, actor),
      ...(admitted.allowed || release ? {} : { denied: admitted.reason }),
    });
    if (!admitted.allowed && !release) return admitted;
    if (actor === "person") session.personActedAt = at;
    if (held) {
      if (action.kind === "touch")
        held.touch = action.phase === "end" ? null : { x: action.x, y: action.y };
      else if (action.kind === "key") {
        if (action.phase === "down") held.keys.add(action.usage);
        else held.keys.delete(action.usage);
      }
    }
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
    const sent = session.inputTail.then(async (): Promise<InputResult> => {
      if (session.ended) return { allowed: false, reason: "phone_closed" };
      // Its call may have been cancelled while this waited behind earlier input.
      if (cancelled?.aborted && !release) return { allowed: false, reason: "not_taken" };
      // The owner may have changed a switch since.
      const current = release ? admitted : gateFor(session, actor);
      if (!current.allowed && !release) {
        session.log.add({
          at: now(),
          actor,
          action: describeAction(action, actor),
          denied: current.reason,
        });
        return current;
      }
      let taken = true;
      for (const request of viewerRequests(onScreen, session.heldKeys)) {
        const status = await viewerPost(session, request.path, request.body).catch(
          (cause: unknown) => {
            options.log("phone input failed", { udid, path: request.path, cause: String(cause) });
            return 0;
          },
        );
        if (status < 200 || status >= 300) taken = false;
      }
      return taken ? { allowed: true } : { allowed: false, reason: "not_taken" };
    });
    session.inputTail = sent.then(
      () => undefined,
      () => undefined,
    );
    return sent;
  };

  /** Lifts what one viewer still holds, as when it disconnects or loses its input. */
  const letGo = (session: Session, held: Held) => {
    if (held.touch)
      void act(session.udid, "person", { kind: "touch", phase: "end", ...held.touch }, held);
    for (const usage of held.keys)
      void act(session.udid, "person", { kind: "key", phase: "up", usage }, held);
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

  const stopWatcher = (session: Session) => {
    const watcher = session.watcher;
    if (!watcher) return;
    session.watcher = null;
    watcher.stopped = true;
    if (watcher.idleTimer) clearTimeout(watcher.idleTimer);
    watcher.source.destroy();
    watcher.decoder.kill("SIGKILL");
    for (const waiter of watcher.lookWaiters) waiter(null);
    watcher.lookWaiters.clear();
    watcher.thumbListeners.clear();
  };

  /** Starts the watcher if it is not running, and keeps it for another idle period. */
  const useWatcher = (session: Session): Watcher => {
    const running = session.watcher;
    const watcher = running ?? startWatcher(session);
    if (watcher.idleTimer) clearTimeout(watcher.idleTimer);
    watcher.idleTimer = setTimeout(() => {
      if (session.watcher === watcher) stopWatcher(session);
    }, WATCH_IDLE_MS);
    return watcher;
  };

  const startWatcher = (session: Session): Watcher => {
    const decoder = NodeChildProcess.spawn(
      options.ffmpegPath,
      [...watcherArguments(session.screen)],
      { env: options.environment, stdio: ["pipe", "pipe", "ignore", "pipe"] },
    );
    const thumb = thumbSize(session.screen);
    const thumbBytes = thumb.width * thumb.height;
    let thumbs: Uint8Array = new Uint8Array();
    let pngs: Uint8Array = new Uint8Array();
    const end = () => {
      if (session.watcher === watcher) stopWatcher(session);
    };
    const source = openViewerVideo(
      session,
      (annexB) => {
        if (watcher.stopped || !decoder.stdin?.writable) return;
        if (decoder.stdin.writableLength > ENCODER_BACKLOG_LIMIT_BYTES) return end();
        decoder.stdin.write(annexB);
      },
      end,
    );
    const watcher: Watcher = {
      decoder,
      source,
      thumbListeners: new Set(),
      lookWaiters: new Set(),
      thumb: null,
      idleTimer: null,
      stopped: false,
    };
    decoder.stdin?.on("error", end);
    decoder.on("error", end);
    decoder.on("exit", end);
    decoder.stdout?.on("data", (chunk: Buffer) => {
      const taken = takeThumbs(concat(thumbs, chunk), thumbBytes);
      thumbs = taken.rest;
      for (const next of taken.thumbs) {
        watcher.thumb = next;
        for (const listener of watcher.thumbListeners) listener(next);
      }
    });
    decoder.stdio[3]?.on("data", (chunk: Buffer) => {
      const taken = takePngs(concat(pngs, chunk));
      pngs = taken.rest;
      const latest = taken.pngs.at(-1);
      if (!latest) return;
      const waiters = [...watcher.lookWaiters];
      watcher.lookWaiters.clear();
      for (const waiter of waiters) waiter(latest);
    });
    session.watcher = watcher;
    return watcher;
  };

  /** The next picture the watcher produces, so it is never older than the call. */
  const nextLook = (session: Session) =>
    new Promise<PhoneLookResult>((resolve) => {
      const watcher = useWatcher(session);
      const size = lookSize(session.screen);
      const waiter = (png: Uint8Array | null) => {
        clearTimeout(timer);
        resolve(
          png
            ? { ok: true, png, ...size }
            : { ok: false, reason: "The phone's video stopped. Check that it is unlocked." },
        );
      };
      const timer = setTimeout(() => {
        watcher.lookWaiters.delete(waiter);
        resolve({ ok: false, reason: "The phone sent no picture. Check that it is unlocked." });
      }, LOOK_TIMEOUT_MS);
      watcher.lookWaiters.add(waiter);
    });

  const currentThumb = (session: Session) =>
    new Promise<Uint8Array | null>((resolve) => {
      const watcher = useWatcher(session);
      if (watcher.thumb) return resolve(watcher.thumb);
      const listener = (thumb: Uint8Array) => {
        clearTimeout(timer);
        watcher.thumbListeners.delete(listener);
        resolve(thumb);
      };
      const timer = setTimeout(() => {
        watcher.thumbListeners.delete(listener);
        resolve(null);
      }, LOOK_TIMEOUT_MS);
      watcher.thumbListeners.add(listener);
    });

  /** Watches the screen after a step: did it change, and has it stopped moving. */
  const watchStep = (session: Session, baseline: Uint8Array, expectChange: boolean) =>
    new Promise<{ readonly changed: boolean; readonly still: boolean }>((resolve) => {
      const watcher = useWatcher(session);
      const watch = makeStepWatch(baseline);
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        clearTimeout(timer);
        watcher.thumbListeners.delete(listener);
        const state = watch.state();
        resolve({ changed: state !== "waiting", still: state !== "changed" });
      };
      const listener = (thumb: Uint8Array) => {
        const before = watch.state();
        const state = watch.feed(thumb);
        if (state === "still") return finish();
        if (before === "waiting" && state === "changed") {
          clearTimeout(timer);
          timer = setTimeout(finish, STILL_TIMEOUT_MS);
        }
      };
      timer = setTimeout(finish, expectChange ? CHANGE_TIMEOUT_MS : SETTLE_GRACE_MS);
      watcher.thumbListeners.add(listener);
    });

  /** With an app list set, agents may only see and act while one of those apps is in front. */
  const outsideAllowedApps = async (
    session: Session,
    known?: PhoneScreenRead,
  ): Promise<string | null> => {
    if (session.policy.agentApps.length === 0) return null;
    if (!options.helper) return NO_HELPER;
    const read = known ?? (await options.helper.read(session.udid));
    if (read.ok && appAllowed(session.policy, read.screen.app)) return null;
    return `The phone's owner limits agents to these apps: ${session.policy.agentApps.join(", ")}. Start with an open step for one of them.`;
  };

  const lookNow = async (
    udid: string,
    actor: PhoneActor,
    read?: PhoneScreenRead,
  ): Promise<PhoneLookResult> => {
    const session = sessions.get(udid);
    if (!session) return { ok: false, reason: describeDenial("phone_closed") };
    const decision = gateFor(session, actor);
    session.log.add({
      at: now(),
      actor,
      action: "look",
      ...(decision.allowed ? {} : { denied: decision.reason }),
    });
    if (!decision.allowed) return { ok: false, reason: describeDenial(decision.reason) };
    if (actor !== "agent") return nextLook(session);
    const refuse = (reason: string): PhoneLookResult => {
      session.log.add({ at: now(), actor, action: "look", denied: "outside_allowed_apps" });
      return { ok: false, reason };
    };
    const outside = await outsideAllowedApps(session, read);
    if (outside) return refuse(outside);
    const picture = await nextLook(session);
    if (!picture.ok) return picture;
    // The app in front can change while the picture is taken. It is handed over only if an
    // allowed app was in front both before and after.
    const left = session.policy.agentApps.length > 0 ? await outsideAllowedApps(session) : null;
    if (left) return refuse(left);
    // The owner may also have turned agents off, or taken the phone, while it was taken.
    const still = gateFor(session, actor);
    if (still.allowed) return picture;
    session.log.add({ at: now(), actor, action: "look", denied: still.reason });
    return { ok: false, reason: describeDenial(still.reason) };
  };

  const refuseOutside = (session: Session, action: string, reason: string) => {
    session.log.add({ at: now(), actor: "agent", action, denied: "outside_allowed_apps" });
    return reason;
  };

  /** Carries out one step's input. Returns why it could not, or null when it was sent. */
  const sendStep = async (
    session: Session,
    step: PhoneStep,
    cancelled?: AbortSignal,
  ): Promise<string | null> => {
    const size = lookSize(session.screen);
    const at = (x: number, y: number) => ({ x: x / size.width, y: y / size.height });
    const send = async (action: PhoneAction) => {
      if (cancelled?.aborted && !isRelease(action)) return CANCELLED;
      const result = await act(session.udid, "agent", action, undefined, cancelled);
      if (result.allowed) return null;
      if (result.reason !== "not_taken") return describeDenial(result.reason);
      return cancelled?.aborted ? CANCELLED : NOT_TAKEN;
    };
    // A touch the phone may have taken without saying so is lifted before giving up.
    const begin = async (point: { readonly x: number; readonly y: number }) => {
      const refused = await send({ kind: "touch", phase: "begin", ...point });
      if (refused === NOT_TAKEN) await send({ kind: "touch", phase: "end", ...point });
      return refused;
    };
    // The gate comes first, so a refused agent causes no reads on the phone.
    const gate = gateFor(session, "agent");
    if (!gate.allowed) {
      session.log.add({ at: now(), actor: "agent", action: step.do, denied: gate.reason });
      return describeDenial(gate.reason);
    }
    if (step.do === "open") {
      if (!APP_ID.test(step.app)) return "An app ID looks like com.example.app.";
      if (!appAllowed(session.policy, step.app))
        return refuseOutside(
          session,
          `open ${step.app}`,
          `The phone's owner has not allowed agents to use ${step.app}.`,
        );
      session.log.add({ at: now(), actor: "agent", action: `open ${step.app}` });
      if (!options.helper) return NO_HELPER;
      const opened = await options.helper
        .open(session.udid, step.app, cancelled)
        .catch(() => ({ ok: false as const, reason: CANCELLED }));
      return opened.ok ? null : opened.reason;
    }
    // One read serves both the app check and a tap by name.
    const byName = step.do === "tap" && step.on !== undefined;
    const read =
      options.helper && (byName || session.policy.agentApps.length > 0)
        ? await options.helper.read(session.udid)
        : undefined;
    const outside = await outsideAllowedApps(session, read);
    if (outside) return refuseOutside(session, step.do, outside);
    const atEdge = (point: { readonly x: number; readonly y: number }) =>
      leavesAllowedApps(session.policy, { ...point, turned: session.screen.rotation !== 0 })
        ? refuseOutside(
            session,
            step.do,
            "With an app list, a touch cannot start at the screen's edge, where system screens open.",
          )
        : null;
    if (step.do === "tap") {
      let point: { readonly x: number; readonly y: number };
      if (step.on !== undefined) {
        if (!read) return NO_HELPER;
        if (!read.ok) return read.reason;
        const place = findElement(read.screen, step.on);
        if (!place.ok) return place.reason;
        point = place;
      } else if (step.x !== undefined && step.y !== undefined) point = at(step.x, step.y);
      else return "A tap needs the name of a thing on screen, or x and y.";
      const edge = atEdge(point);
      if (edge) return edge;
      const refused = await begin(point);
      if (refused) return refused;
      await delay(TAP_HOLD_MS);
      return send({ kind: "touch", phase: "end", ...point });
    }
    if (step.do === "swipe") {
      const from = at(step.x, step.y);
      const to = at(step.toX, step.toY);
      const edge = atEdge(from);
      if (edge) return edge;
      const samples = Math.max(2, Math.round((step.ms ?? SWIPE_DEFAULT_MS) / SWIPE_SAMPLE_MS));
      const refused = await begin(from);
      if (refused) return refused;
      for (let sample = 1; sample <= samples; sample++) {
        await delay(SWIPE_SAMPLE_MS);
        const share = sample / samples;
        const point = { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
        const moved = await send({ kind: "touch", phase: "move", ...point });
        if (moved) {
          // The finger is down: lift it where it is before giving up.
          await send({ kind: "touch", phase: "end", ...point });
          return moved;
        }
      }
      return send({ kind: "touch", phase: "end", ...to });
    }
    if (step.do === "press") {
      if (leavesAllowedApps(session.policy, { button: step.button }))
        return refuseOutside(
          session,
          `button ${step.button}`,
          "With an app list, agents cannot open the app switcher or Siri.",
        );
      return send({ kind: "button", name: step.button });
    }
    if (step.do === "type") {
      const typed = keyStrokes(step.text);
      if (!typed.ok)
        return `A hardware keyboard cannot type "${typed.character}". Use letters, digits and common punctuation.`;
      session.log.add({
        at: now(),
        actor: "agent",
        action: `type ${typed.strokes.length} keys`,
      });
      for (const [index, stroke] of typed.strokes.entries()) {
        // Enter can send the phone to another app, so the next key waits for a fresh check.
        const afterEnter = index > 0 && typed.strokes[index - 1]?.usage === ENTER_KEY;
        if (index > 0 && (afterEnter || index % RECHECK_APP_KEYS === 0)) {
          const left = await outsideAllowedApps(session);
          if (left) return refuseOutside(session, "type", left);
        }
        // Checked right before each key and never inside one, so no key is left held.
        if (session.ended) return describeDenial("phone_closed");
        if (cancelled?.aborted) return CANCELLED;
        const during = gateFor(session, "agent");
        if (!during.allowed) {
          session.log.add({ at: now(), actor: "agent", action: "type", denied: during.reason });
          return describeDenial(during.reason);
        }
        for (const usages of strokeKeySets(stroke)) {
          const status = await viewerPost(session, "/key", { usages }).catch(() => 0);
          if (status < 200 || status >= 300) {
            // Leave no key held on the phone before giving up.
            await viewerPost(session, "/key", { usages: [] }).catch(() => 0);
            return NOT_TAKEN;
          }
          await delay(KEY_GAP_MS);
        }
      }
      return null;
    }
    return null;
  };

  const runStepsNow = async (
    session: Session,
    steps: ReadonlyArray<PhoneStep>,
    cancelled?: AbortSignal,
  ): Promise<PhoneStepsResult> => {
    const outcomes: Array<PhoneStepOutcome> = [];
    const runStarted = now();
    const finish = async (stopped?: PhoneStepsResult["stopped"]): Promise<PhoneStepsResult> => {
      const read =
        options.helper && gateFor(session, "agent").allowed
          ? await options.helper.read(session.udid)
          : undefined;
      return {
        outcomes,
        ...(stopped ? { stopped } : {}),
        look: await lookNow(session.udid, "agent", read),
        ...(read?.ok ? { elements: listElements(read.screen) } : {}),
      };
    };
    const stop = (step: number, reason: string) => finish({ step, reason });
    for (const [index, step] of steps.slice(0, MAX_STEPS).entries()) {
      const number = index + 1;
      // Nobody is waiting for a cancelled run, so it ends without another look at the phone.
      if (cancelled?.aborted)
        return {
          outcomes,
          stopped: { step: number, reason: CANCELLED },
          look: { ok: false, reason: CANCELLED },
        };
      if (now() - runStarted > RUN_LIMIT_MS)
        return stop(number, "This run passed two minutes, so the rest of its steps were not run.");
      const startedAt = now();
      const baseline = await currentThumb(session);
      if (cancelled?.aborted)
        return {
          outcomes,
          stopped: { step: number, reason: CANCELLED },
          look: { ok: false, reason: CANCELLED },
        };
      if (!baseline) return stop(number, "The phone sent no picture. Check that it is unlocked.");
      if (step.do === "wait") {
        const settled = await watchStep(session, baseline, false);
        outcomes.push({
          step: number,
          outcome: "waited",
          ms: now() - startedAt,
          ...(settled.still ? {} : { stillMoving: true }),
        });
        continue;
      }
      const refused = await sendStep(session, step, cancelled);
      if (refused) return stop(number, refused);
      // Opening an app that is already in front changes nothing, and that is fine.
      const expectChange = step.do !== "open" && (step.expect ?? "change") === "change";
      const seen = await watchStep(session, baseline, expectChange);
      outcomes.push({
        step: number,
        outcome: expectChange ? (seen.changed ? "changed" : "unchanged") : "sent",
        ms: now() - startedAt,
        ...(seen.changed && !seen.still ? { stillMoving: true } : {}),
      });
      if (expectChange && !seen.changed)
        return stop(
          number,
          "The screen did not change after this step, so the rest were not run. Look at the picture before going on.",
        );
    }
    return finish();
  };

  const runSteps = (udid: string, steps: ReadonlyArray<PhoneStep>, cancelled?: AbortSignal) => {
    const session = sessions.get(udid);
    if (!session)
      return Promise.resolve<PhoneStepsResult>({
        outcomes: [],
        stopped: { step: 0, reason: describeDenial("phone_closed") },
        look: { ok: false, reason: describeDenial("phone_closed") },
      });
    const run = session.agentTail.then(() => runStepsNow(session, steps, cancelled));
    session.agentTail = run.catch(() => undefined);
    return run;
  };

  /** An agent's look waits its turn behind agent runs, so no run changes the app under it. */
  const look = (udid: string, actor: PhoneActor) => {
    const session = sessions.get(udid);
    if (!session || actor !== "agent") return lookNow(udid, actor);
    const taken = session.agentTail.then(() => lookNow(udid, actor));
    session.agentTail = taken.catch(() => undefined);
    return taken;
  };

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
    const route = request.method === "GET" ? HELPER_PATH.exec(url.pathname) : null;
    const session = route ? sessions.get(decodeURIComponent(route[1]!)) : undefined;
    if (!session) {
      response.writeHead(404).end();
      return;
    }
    if (route?.[2] === "activity") {
      response
        .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify({ entries: session.log.list().slice(-ACTIVITY_SHOWN).reverse() }));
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
      const held: Held = { touch: null, keys: new Set() };
      session.inputSockets.set(client, held);
      client.send(screenConfig(session));
      client.send(panelMessage(PANEL_INPUT_ADMITTED));
      client.on("message", (data: Buffer) => {
        const action = readPanelMessage(new Uint8Array(data));
        if (action) void act(session.udid, "person", action, held);
      });
      client.on("close", () => {
        letGo(session, held);
        session.inputSockets.delete(client);
      });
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
      for (const session of [sessions.get(udid), starting.get(udid)])
        if (session) endSession(session);
    },
    screenshot,
    screen: (udid) => requireSession(udid)?.screen ?? null,
    policy: (udid) => requireSession(udid)?.policy ?? DENY_ALL,
    setPolicy: (udid, policy) => {
      const session = requireSession(udid);
      if (!session) return;
      session.policy = policy;
      // The panel stops sending once its input is off, so what it held is lifted here.
      if (!policy.personInput)
        for (const held of session.inputSockets.values()) letGo(session, held);
      sendScreenConfig(session);
    },
    act,
    actionLog: (udid) => requireSession(udid)?.log.list() ?? [],
    look,
    runSteps,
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
      stopped = true;
      for (const session of [...sessions.values(), ...starting.values()]) endSession(session);
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
};
