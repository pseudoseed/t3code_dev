/**
 * Alpha, PseudoCode only: iPhones and iPads plugged into this machine over USB. Closing one
 * stops its video; the phone itself is never shut down. pymobiledevice3 is GPL-3.0 and only
 * ever runs as its own process: never import, bundle or port it.
 */
import {
  DeviceHostUnavailableError,
  DeviceOperationError,
  type DeviceHostSummary,
  type DevicePlatform,
  type DevicePlatformAvailability,
  type PhoneDeviceHostConfig,
  type PhoneDevicePolicy,
} from "@t3tools/contracts/device";
import {
  DENY_ALL,
  parseConnectedPhones,
  readScreen,
  startPhoneBridge,
  type PhoneBridge,
  type PhoneLookResult,
  type PhonePolicy,
  type PhoneStep,
  type PhoneStepsResult,
} from "@t3tools/phone-bridge";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { NodeRuntimeUnavailableError } from "@t3tools/shared/nodeRuntime";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as DeviceHost from "./DeviceHost.ts";

/** The pymobiledevice3 release the bridge was written and measured against. */
const PHONE_TOOL_VERSION = "11.77.5";
const PHONE_TOOL = "pymobiledevice3";
const LIST_TIMEOUT = Duration.seconds(15);
const VERSION_TIMEOUT = Duration.seconds(15);
const TOOLS_TTL_MS = 60_000;
const RUNNER_OPEN_TIMEOUT = Duration.minutes(10);
const RUNNER_READ_TIMEOUT = Duration.seconds(15);
// Server shutdown waits on this, so it matches the local host's daemon stop.
const RUNNER_STOP_TIMEOUT = Duration.seconds(10);
const DEFAULT_RUNNER_BUNDLE_ID = "com.pseudoseed.agentdevice.runner";
const HELPER_PATH = /^\/vendor\/serve-sim\/helper\/([^/]+)\/(stream\.avcc|activity)$/;
const INPUT_PATH = "/vendor/serve-sim/helper/ws";

const INSTALL_HINT = `Install it with: uv tool install ${PHONE_TOOL}==${PHONE_TOOL_VERSION}`;

/** What agent tools can do with an open phone. Every call is held to the phone's gates. */
export interface PhoneControl {
  readonly look: (udid: string) => Effect.Effect<PhoneLookResult>;
  readonly steps: (
    udid: string,
    steps: ReadonlyArray<PhoneStep>,
  ) => Effect.Effect<PhoneStepsResult>;
}

/** The running phone host's controls. Null while USB phones are switched off. */
export const phoneControls: { current: PhoneControl | null } = { current: null };

interface Tools {
  readonly toolPath: string;
  readonly ffmpegPath: string;
}

type ToolCheck =
  | { readonly ok: true; readonly tools: Tools }
  | { readonly ok: false; readonly reason: string };

/**
 * The bridge's policy for a phone. Agents' time counts from when the owner turned them on;
 * a policy that never recorded that moment gives them none.
 */
export const bridgePolicy = (saved: PhoneDevicePolicy | undefined): PhonePolicy =>
  saved
    ? {
        personInput: saved.personInput,
        agentInput: saved.agentInput,
        agentUntil:
          saved.agentMinutes === 0 ? null : (saved.agentSince ?? 0) + saved.agentMinutes * 60_000,
        agentApps: saved.agentApps,
      }
    : DENY_ALL;

const PASSCODE_HINT =
  "If the phone is asking for its passcode to allow UI automation, its owner has to enter it on the phone, or turn on Settings > Developer > Enable UI Automation there so it stops asking. Then run the open step again.";

/** The Apple team id in `openssl x509 -subject -nameopt multiline` output for a certificate. */
export const certificateTeamId = (subject: string) =>
  /^\s*organizationalUnitName\s*=\s*([A-Z0-9]{10})\s*$/m.exec(subject)?.[1] ?? null;

const RunnerReply = Schema.Struct({
  success: Schema.Boolean,
  data: Schema.optional(Schema.Unknown),
  error: Schema.optional(
    Schema.Struct({
      message: Schema.optional(Schema.String),
      hint: Schema.optional(Schema.String),
    }),
  ),
});
const decodeRunnerReply = Schema.decodeUnknownOption(Schema.fromJsonString(RunnerReply));
const RunnerAppState = Schema.Struct({ state: Schema.String });
const decodeRunnerAppState = Schema.decodeUnknownOption(RunnerAppState);

type HelperReply =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly reason: string };

const refuse = (reason: string) => ({ ok: false as const, reason });

/**
 * The screen of the helper session's app, by name. A snapshot brings its app back to the
 * front, so it only runs while the helper reports that app there.
 */
export const readFrontScreen = Effect.fn("PhoneDeviceHost.readFrontScreen")(function* (
  run: (args: ReadonlyArray<string>) => Effect.Effect<HelperReply>,
  session: string,
) {
  const state = yield* run(["appstate", "--session", session]);
  if (!state.ok) return refuse("No app is open for reading. Start with an open step.");
  const front = decodeRunnerAppState(state.data);
  if (front._tag === "None" || front.value.state !== "runningForeground")
    return refuse("The app that was opened is no longer in front. Open it again to read it.");
  const snapshot = yield* run(["snapshot", "-i", "--session", session]);
  if (!snapshot.ok) return snapshot;
  const screen = readScreen(snapshot.data);
  return screen ? { ok: true as const, screen } : refuse("The screen could not be read as text.");
});

export interface PhoneRunnerSettings {
  readonly teamId: string;
  readonly bundleId: string;
}

export const make = Effect.fn("PhoneDeviceHost.make")(function* (
  config: PhoneDeviceHostConfig,
  /** The policies as settings save them now. */
  savedPolicies: Effect.Effect<ReadonlyArray<PhoneDevicePolicy>>,
  /** Runs after a phone's viewer ends on its own, so sessions on it stop being listed. */
  onPhoneEnded: Effect.Effect<void>,
  /** T3's own agent-device, whose helper app reads a phone's screen as text. */
  agentDeviceCli: Effect.Effect<
    { readonly nodePath: string; readonly entryPath: string },
    DeviceHost.DeviceHostError | NodeRuntimeUnavailableError
  >,
  runnerSettings: Effect.Effect<PhoneRunnerSettings>,
  /** Saves Agents as off for a phone, once the time its owner gave them is up. */
  turnAgentsOff: (udid: string) => Effect.Effect<void>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const hostScope = yield* Effect.scope;
  const platform = yield* HostProcess.Platform;
  const server = yield* ServerConfig.ServerConfig;
  const runnerStateDir = path.join(server.stateDir, "device", "phone-agent");
  const nodePath = yield* HostProcess.ExecutablePath;
  const services = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(services);
  const runPromise = Effect.runPromiseWith(services);
  const hostId = config.id;
  const startLock = yield* Semaphore.make(1);
  const helperLock = yield* Semaphore.make(1);
  const openedAt = new Map<string, number>();
  let bridge: PhoneBridge | null = null;
  let ready: DeviceHost.DeviceHostReady | null = null;
  let checked: { readonly at: number; readonly result: ToolCheck } | null = null;

  const unavailable = (reason: string, cause?: unknown) =>
    new DeviceHostUnavailableError({
      hostId,
      hostLabel: config.label,
      reason,
      ...(cause === undefined ? {} : { cause }),
    });

  const operationError = (operation: string) => (cause: unknown) =>
    new DeviceOperationError({ operation, reason: "request_failed", cause });

  const findProgram = Effect.fn("PhoneDeviceHost.findProgram")(function* (
    name: string,
    fallbacks: ReadonlyArray<string>,
  ) {
    const onPath = yield* resolveCommandPath(name, { env: environment }).pipe(
      Effect.provideService(Path.Path, path),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.orElseSucceed(() => null),
    );
    if (onPath) return onPath;
    for (const candidate of fallbacks) {
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) return candidate;
    }
    return null;
  });

  const checkTools = Effect.fn("PhoneDeviceHost.checkTools")(function* () {
    // uv installs tools here, and a server started from the desktop app may not have it on PATH.
    const toolPath = yield* findProgram(PHONE_TOOL, [path.join(home, ".local", "bin", PHONE_TOOL)]);
    if (!toolPath)
      return {
        ok: false,
        reason: `USB phones need ${PHONE_TOOL} ${PHONE_TOOL_VERSION}. ${INSTALL_HINT}`,
      } satisfies ToolCheck;
    const version = yield* runner
      .run({ command: toolPath, args: ["version"], env: environment, timeout: VERSION_TIMEOUT })
      .pipe(Effect.option);
    const found = version._tag === "Some" ? version.value.stdout.trim() : "";
    if (found !== PHONE_TOOL_VERSION)
      return {
        ok: false,
        reason: `USB phones need ${PHONE_TOOL} ${PHONE_TOOL_VERSION}, and ${found || "an unreadable version"} is installed. ${INSTALL_HINT}`,
      } satisfies ToolCheck;
    const ffmpegPath = yield* findProgram("ffmpeg", [
      "/opt/homebrew/bin/ffmpeg",
      "/usr/local/bin/ffmpeg",
    ]);
    if (!ffmpegPath)
      return {
        ok: false,
        reason: "USB phones need ffmpeg with the libx264 encoder on this machine.",
      } satisfies ToolCheck;
    return { ok: true, tools: { toolPath, ffmpegPath } } satisfies ToolCheck;
  });

  const tools = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (checked && (checked.result.ok || now - checked.at < TOOLS_TTL_MS)) return checked.result;
    const result = yield* checkTools();
    checked = { at: now, result };
    return result;
  });

  const requireTools = tools.pipe(
    Effect.flatMap((result) =>
      result.ok ? Effect.succeed(result.tools) : Effect.fail(unavailable(result.reason)),
    ),
  );

  const startBridge = startLock.withPermit(
    Effect.gen(function* () {
      if (bridge) return bridge;
      const found = yield* requireTools;
      const started = yield* Effect.tryPromise({
        try: () =>
          startPhoneBridge({
            toolPath: found.toolPath,
            ffmpegPath: found.ffmpegPath,
            environment,
            log: (message, detail) => void runFork(Effect.logDebug(message, detail ?? {})),
            onPhoneEnded: (udid) => {
              openedAt.delete(udid);
              runFork(closeHelperSession(udid));
              runFork(onPhoneEnded);
            },
            helper: {
              open: (udid, app, cancelled) =>
                runPromise(openApp(udid, app), cancelled ? { signal: cancelled } : undefined),
              read: (udid) => runPromise(readPhoneScreen(udid)),
            },
          }),
        catch: (cause) => unavailable("The phone bridge could not start.", cause),
      });
      bridge = started;
      return started;
    }),
  );

  // The helper app is T3's agent-device with its XCTest runner signed for a real phone.
  const runnerSession = (udid: string) => `phone-${udid}`;
  let detectedTeam: string | null = null;
  // Phones with an app opened through the helper. Reads for any other phone skip it entirely.
  const helperPhones = new Set<string>();
  let helperStarted = false;

  const teamId = Effect.fn("PhoneDeviceHost.teamId")(function* (saved: string) {
    if (saved) return saved;
    if (detectedTeam) return detectedTeam;
    const certificate = yield* runner
      .run({
        command: "security",
        args: ["find-certificate", "-c", "Apple Development", "-p"],
        env: environment,
        timeout: VERSION_TIMEOUT,
      })
      .pipe(Effect.option);
    if (certificate._tag === "None" || certificate.value.code !== 0) return null;
    const subject = yield* runner
      .run({
        command: "openssl",
        args: ["x509", "-noout", "-subject", "-nameopt", "multiline"],
        stdin: certificate.value.stdout,
        env: environment,
        timeout: VERSION_TIMEOUT,
      })
      .pipe(Effect.option);
    detectedTeam = subject._tag === "Some" ? certificateTeamId(subject.value.stdout) : null;
    return detectedTeam;
  });

  /** Runs one agent-device command for a phone. Its JSON reply, or why there is none. */
  const runHelper = Effect.fn("PhoneDeviceHost.runHelper")(function* (
    args: ReadonlyArray<string>,
    timeout: Duration.Input,
  ) {
    if (platform !== "darwin")
      return refuse("Reading a phone's screen by name needs a Mac with Xcode.");
    const settings = yield* runnerSettings;
    const team = yield* teamId(settings.teamId);
    if (!team)
      return refuse(
        "The helper app needs an Apple developer team to sign it, and this Mac has no Apple Development certificate. Sign in with an Apple developer account in Xcode > Settings > Accounts, then try again.",
      );
    const cli = yield* agentDeviceCli.pipe(Effect.option);
    if (cli._tag === "None") return refuse("agent-device could not be installed on this machine.");
    const result = yield* runner
      .run({
        command: cli.value.nodePath,
        args: [cli.value.entryPath, ...args, "--json"],
        env: {
          ...Object.fromEntries(
            Object.entries(environment).filter(
              ([name]) =>
                !/^AGENT_DEVICE_(DAEMON_BASE_URL|DAEMON_AUTH_TOKEN|CONFIG|STATE_DIR|SESSION)$/.test(
                  name,
                ),
            ),
          ),
          ELECTRON_RUN_AS_NODE: "1",
          AGENT_DEVICE_STATE_DIR: runnerStateDir,
          AGENT_DEVICE_IOS_TEAM_ID: team,
          AGENT_DEVICE_IOS_BUNDLE_ID: settings.bundleId || DEFAULT_RUNNER_BUNDLE_ID,
          AGENT_DEVICE_NO_UPDATE_NOTIFIER: "1",
          NO_COLOR: "1",
          FORCE_COLOR: "0",
        },
        timeout,
      })
      .pipe(Effect.option);
    if (result._tag === "None") return refuse("The helper app did not answer in time.");
    const reply = decodeRunnerReply(result.value.stdout);
    if (reply._tag === "None")
      return refuse("The helper app gave an answer that could not be read.");
    if (!reply.value.success) {
      const message = [reply.value.error?.message, reply.value.error?.hint]
        .filter(Boolean)
        .join(" ");
      return refuse(message || "The helper app refused the request.");
    }
    return { ok: true as const, data: reply.value.data };
  });

  const openAppNow = Effect.fn("PhoneDeviceHost.openApp")(function* (udid: string, app: string) {
    // This may have waited behind another phone's open while its own phone was closed.
    if (!bridge?.isOpen(udid)) return refuse("This phone is not open.");
    yield* fs.makeDirectory(runnerStateDir, { recursive: true }).pipe(Effect.ignore);
    helperStarted = true;
    const opened = yield* runHelper(
      ["open", app, "--platform", "ios", "--udid", udid, "--session", runnerSession(udid)],
      RUNNER_OPEN_TIMEOUT,
    );
    // The helper starts on the phone here, which is when the phone can ask for its passcode.
    if (!opened.ok)
      return /timed out|runner|passcode|automation/i.test(opened.reason)
        ? refuse(`${opened.reason} ${PASSCODE_HINT}`)
        : opened;
    // The phone was closed while its app was opening: nothing may keep running for it.
    if (!bridge?.isOpen(udid)) {
      if (helperPhones.size > 0)
        yield* runHelper(["close", "--session", runnerSession(udid)], RUNNER_READ_TIMEOUT);
      else {
        helperStarted = true;
        yield* stopHelper;
      }
      return refuse("This phone is not open.");
    }
    helperPhones.add(udid);
    return { ok: true as const };
  });

  const openApp = (udid: string, app: string) => helperLock.withPermit(openAppNow(udid, app));

  const readPhoneScreen = Effect.fn("PhoneDeviceHost.readScreen")(function* (udid: string) {
    if (!helperPhones.has(udid))
      return refuse("No app is open for reading. Start with an open step.");
    return yield* readFrontScreen(
      (args) => runHelper(args, RUNNER_READ_TIMEOUT),
      runnerSession(udid),
    );
  });

  // Without --clean the daemon leaves its Xcode test runner running, holding the phone.
  const stopHelperDaemon = runHelper(
    ["daemon", "stop", "--clean", "--state-dir", runnerStateDir],
    RUNNER_STOP_TIMEOUT,
  );

  const stopHelper = Effect.gen(function* () {
    if (!helperStarted) return;
    helperStarted = false;
    helperPhones.clear();
    yield* stopHelperDaemon;
  });

  const closeHelperSession = Effect.fn("PhoneDeviceHost.closeHelperSession")(function* (
    udid: string,
  ) {
    if (helperPhones.delete(udid))
      yield* runHelper(["close", "--session", runnerSession(udid)], RUNNER_READ_TIMEOUT);
    // Also after an open that failed: its daemon and test runner would still hold the phone.
    if (helperPhones.size === 0) yield* stopHelper;
  });

  // A server that was killed leaves its helper daemon and test runner behind.
  if (
    yield* fs
      .exists(path.join(runnerStateDir, "daemon.json"))
      .pipe(Effect.orElseSucceed(() => false))
  )
    yield* Effect.forkScoped(helperLock.withPermit(stopHelperDaemon));

  const expiries = new Map<string, Fiber.Fiber<void>>();

  /** Turns Agents off if the saved policy's time is up now, whatever it was when the timer began. */
  const expireAgents = Effect.fn("PhoneDeviceHost.expireAgents")(function* (udid: string) {
    const saved = (yield* savedPolicies).find((policy) => policy.udid === udid);
    const until = bridgePolicy(saved).agentUntil;
    if (saved?.agentInput && until !== null && (yield* Clock.currentTimeMillis) >= until)
      yield* turnAgentsOff(udid);
  });

  const applyPolicy = Effect.fn("PhoneDeviceHost.applyPolicy")(function* (udid: string) {
    const pending = expiries.get(udid);
    expiries.delete(udid);
    if (pending) yield* Fiber.interrupt(pending);
    if (!bridge?.isOpen(udid)) return;
    const saved = (yield* savedPolicies).find((policy) => policy.udid === udid);
    const policy = bridgePolicy(saved);
    bridge.setPolicy(udid, policy);
    if (!policy.agentInput || policy.agentUntil === null) return;
    // When the time is up the switch turns itself off, so the menu shows what is true and
    // the owner turning it on again is what gives agents more time.
    const left = policy.agentUntil - (yield* Clock.currentTimeMillis);
    expiries.set(
      udid,
      yield* Effect.sleep(Duration.millis(Math.max(0, left))).pipe(
        Effect.andThen(expireAgents(udid)),
        Effect.forkIn(hostScope),
      ),
    );
  });

  const openPhone = Effect.fn("PhoneDeviceHost.openPhone")(function* (udid: string) {
    const running = yield* startBridge;
    if (!running.isOpen(udid)) {
      const opened = yield* Effect.promise(() => running.open(udid));
      if (!opened.ok) return yield* unavailable(opened.reason);
      openedAt.set(udid, yield* Clock.currentTimeMillis);
    }
    yield* applyPolicy(udid);
  });

  const screenshotPhone = Effect.fn("PhoneDeviceHost.screenshot")(function* (udid: string) {
    const running = bridge;
    const shot = running
      ? yield* Effect.promise(() => running.screenshot(udid))
      : ({ ok: false, reason: "This phone is not open." } as const);
    if (!shot.ok) return yield* operationError("screenshot")(shot.reason);
    return shot.png;
  });

  const devices: DeviceHost.DeviceOperations = {
    list: Effect.gen(function* () {
      const found = yield* requireTools;
      const result = yield* runner.run({
        command: found.toolPath,
        args: ["usbmux", "list"],
        env: environment,
        timeout: LIST_TIMEOUT,
      });
      const phones = parseConnectedPhones(result.stdout);
      const tooOld = phones.filter((phone) => !phone.supported);
      return {
        devices: phones
          .filter((phone) => phone.supported)
          .map((phone): DeviceHost.HostDevice => ({
            id: phone.udid,
            platform: "ios",
            name: phone.name,
            version: `iOS ${phone.version}`,
            booted: bridge?.isOpen(phone.udid) ?? false,
            physical: true,
          })),
        detail:
          tooOld.length > 0
            ? `${tooOld.map((phone) => phone.name).join(", ")} needs iOS 27 or later to be shown here.`
            : undefined,
      };
    }).pipe(Effect.mapError(operationError("list"))),
    boot: (device) => openPhone(device.id).pipe(Effect.as(device.id)),
    attach: (device) => openPhone(device.id).pipe(Effect.mapError(operationError("open"))),
    shutdown: (device) =>
      Effect.promise(async () => {
        const wasOpen = openedAt.delete(device.id);
        await bridge?.close(device.id);
        return wasOpen;
      }).pipe(Effect.flatMap((wasOpen) => (wasOpen ? closeHelperSession(device.id) : Effect.void))),
    screenshot: (device) => screenshotPhone(device.id),
    agentEndpoint: () =>
      Effect.fail(
        unavailable(
          "USB phones have no agent-device command. Use device_steps and device_screenshot.",
        ),
      ),
    endsDevices: "stopped",
  };

  /** The client speaks serve-sim to every phone; both of its routes go to the phone's bridge. */
  const upstream: NonNullable<DeviceHost.DeviceHostReady["upstream"]> = (hubPath, search) =>
    Effect.sync(() => {
      const stream = HELPER_PATH.exec(hubPath);
      let udid: string | null;
      try {
        udid = stream
          ? decodeURIComponent(stream[1]!)
          : hubPath === INPUT_PATH
            ? search.get("device")
            : null;
      } catch {
        return null;
      }
      if (!bridge || udid === null || !bridge.isOpen(udid)) return null;
      const query = search.size > 0 ? `?${search.toString()}` : "";
      return {
        url: `${bridge.origin}${hubPath}${query}`,
        headers: { authorization: `Bearer ${bridge.token}` },
        protocols: [],
      };
    });

  const ensureReady: DeviceHost.DeviceHost["Service"]["ensureReady"] = Effect.fn(
    "PhoneDeviceHost.ensureReady",
  )(function* (onPhase) {
    if (ready) return ready;
    yield* onPhase("starting");
    // Missing tools do not stop readiness: listing and opening a phone say what is wrong instead.
    const running = yield* startBridge.pipe(Effect.option);
    ready = {
      nodePath,
      hub: { origin: running._tag === "Some" ? running.value.origin : "http://127.0.0.1:0" },
      devices,
      upstream,
      run: () =>
        Effect.succeed({ stdout: "", stderr: "USB phones cannot run host commands.", code: 127 }),
      helpers: { serveSimAxSettings: null, serveSimCli: null },
    };
    return ready;
  });

  const closed = "This phone is not open.";
  const control: PhoneControl = {
    look: (udid) =>
      Effect.promise(async () => {
        const running = bridge;
        return running ? running.look(udid, "agent") : { ok: false as const, reason: closed };
      }),
    steps: (udid, steps) =>
      Effect.promise(async (cancelled) => {
        const running = bridge;
        return running
          ? running.runSteps(udid, steps, cancelled)
          : {
              outcomes: [],
              stopped: { step: 0, reason: closed },
              look: { ok: false as const, reason: closed },
            };
      }),
  };
  phoneControls.current = control;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (phoneControls.current === control) phoneControls.current = null;
    }),
  );

  const stopBridge = Effect.promise(async () => {
    openedAt.clear();
    const running = bridge;
    bridge = null;
    ready = null;
    await running?.stop();
  });
  // Turning devices off stops the host without closing its scope, so the helper goes here too.
  const stopAll = stopBridge.pipe(Effect.andThen(stopHelper));
  yield* Effect.addFinalizer(() => stopAll);

  const platformAvailability = (platform: DevicePlatform) =>
    platform === "android"
      ? Effect.succeed<DevicePlatformAvailability>({
          platform,
          available: false,
          reason: "Android phones on USB are listed under This machine.",
        })
      : tools.pipe(
          Effect.map((result): DevicePlatformAvailability =>
            result.ok
              ? { platform, available: true }
              : { platform, available: false, reason: result.reason },
          ),
        );

  const summary: Effect.Effect<DeviceHostSummary> = Effect.gen(function* () {
    return {
      id: hostId,
      label: config.label,
      kind: "phone" as const,
      platforms: [yield* platformAvailability("ios"), yield* platformAvailability("android")],
      hubInstalled: true,
      agentDeviceInstalled: true,
    };
  });

  return {
    host: DeviceHost.DeviceHost.of({
      id: hostId,
      label: config.label,
      summary,
      platformAvailability,
      ensureReady,
      ensureAgentReady: Effect.fn("PhoneDeviceHost.ensureAgentReady")(function* (onPhase) {
        return { ...(yield* ensureReady(onPhase)), agentDevice: null };
      }),
      current: Effect.sync(() => ready),
      stopAgent: Effect.void,
      stop: stopAll,
    }),
    /** Applies saved policies to the phones that are open, after settings change. */
    applyPolicies: Effect.suspend(() =>
      Effect.forEach([...openedAt.keys()], applyPolicy, { discard: true }),
    ),
  };
});
