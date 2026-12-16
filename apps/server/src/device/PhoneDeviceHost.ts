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
} from "@t3tools/contracts";
import {
  DENY_ALL,
  parseConnectedPhones,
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
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import * as DeviceHost from "./DeviceHost.ts";

/** The pymobiledevice3 release the bridge was written and measured against. */
const PHONE_TOOL_VERSION = "11.77.5";
const PHONE_TOOL = "pymobiledevice3";
const LIST_TIMEOUT = Duration.seconds(15);
const VERSION_TIMEOUT = Duration.seconds(15);
const TOOLS_TTL_MS = 60_000;
const STREAM_PATH = /^\/vendor\/serve-sim\/helper\/([^/]+)\/stream\.avcc$/;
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

/** The bridge's policy for a phone: what its saved policy allows, from when it was opened. */
export const bridgePolicy = (
  saved: PhoneDevicePolicy | undefined,
  openedAtMillis: number,
): PhonePolicy =>
  saved
    ? {
        personInput: saved.personInput,
        agentInput: saved.agentInput,
        agentUntil: saved.agentMinutes === 0 ? null : openedAtMillis + saved.agentMinutes * 60_000,
      }
    : DENY_ALL;

export const make = Effect.fn("PhoneDeviceHost.make")(function* (
  config: PhoneDeviceHostConfig,
  /** The policies as settings save them now. */
  savedPolicies: Effect.Effect<ReadonlyArray<PhoneDevicePolicy>>,
  /** Runs after a phone's viewer ends on its own, so sessions on it stop being listed. */
  onPhoneEnded: Effect.Effect<void>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const nodePath = yield* HostProcess.ExecutablePath;
  const services = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(services);
  const hostId = config.id;
  const startLock = yield* Semaphore.make(1);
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
              runFork(onPhoneEnded);
            },
          }),
        catch: (cause) => unavailable("The phone bridge could not start.", cause),
      });
      bridge = started;
      return started;
    }),
  );

  const applyPolicy = Effect.fn("PhoneDeviceHost.applyPolicy")(function* (udid: string) {
    if (!bridge?.isOpen(udid)) return;
    const saved = (yield* savedPolicies).find((policy) => policy.udid === udid);
    bridge.setPolicy(udid, bridgePolicy(saved, openedAt.get(udid) ?? 0));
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
        openedAt.delete(device.id);
        await bridge?.close(device.id);
      }),
    screenshot: (device) => screenshotPhone(device.id),
    agentEndpoint: () =>
      Effect.fail(
        unavailable(
          "USB phones have no agent-device command. Use device_steps and device_screenshot.",
        ),
      ),
    endsDevices: true,
  };

  /** The client speaks serve-sim to every phone; both of its routes go to the phone's bridge. */
  const upstream: NonNullable<DeviceHost.DeviceHostReady["upstream"]> = (hubPath, search) =>
    Effect.sync(() => {
      const stream = STREAM_PATH.exec(hubPath);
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
      Effect.promise(async () => {
        const running = bridge;
        return running
          ? running.runSteps(udid, steps)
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

  const stopAll = Effect.promise(async () => {
    openedAt.clear();
    const running = bridge;
    bridge = null;
    ready = null;
    await running?.stop();
  });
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
    applyPolicies: Effect.gen(function* () {
      for (const udid of openedAt.keys()) yield* applyPolicy(udid);
    }),
  };
});
