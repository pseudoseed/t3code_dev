import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { loadRepoEnv } from "./lib/public-config.ts";
import {
  main,
  NativeClientError,
  nativeBuildMode,
  resolveArtifact,
} from "./mobile-native-client.ts";

const fingerprint = "b".repeat(40);
// No PATH and no shared cache: a build or Blacksmith dispatch that slips through fails fast.
const isolatedHome = (environment: Record<string, string> = {}, marker = false) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "native-client-home-" });
    if (marker) {
      yield* fs.makeDirectory(path.join(home, ".config/t3-task-cache"), { recursive: true });
      yield* fs.writeFileString(path.join(home, ".config/t3-task-cache/remote-only"), "");
    }
    const env = { HOME: home, PATH: "", T3_NATIVE_CLIENT_CACHE: "off", ...environment };
    return { fs, path, home, env };
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer))(
  "remote-only builds",
  (it) => {
    it.effect("the marker wins over T3_NATIVE_CLIENT_BUILD=local", () =>
      Effect.gen(function* () {
        const mode = (environment: Record<string, string>, marker: boolean) =>
          isolatedHome(environment, marker).pipe(
            Effect.flatMap(({ home, env }) =>
              nativeBuildMode(home).pipe(Effect.provideService(HostProcess.Environment, env)),
            ),
            Effect.map((result) => result.mode),
          );
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "local" }, true), "remote");
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "remote" }, false), "remote");
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "local" }, false), "local");
        assert.strictEqual(yield* mode({}, false), "default");
      }),
    );

    it.effect("keeps local builds off if the marker cannot be checked", () =>
      Effect.gen(function* () {
        const { home, env, fs, path } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "local" });
        yield* fs.writeFileString(path.join(home, ".config"), "not a directory");
        const result = yield* nativeBuildMode(home).pipe(
          Effect.provideService(HostProcess.Environment, env),
        );
        assert.strictEqual(result.mode, "remote");
      }),
    );

    it.effect("fails with next steps instead of building after a miss", () =>
      Effect.gen(function* () {
        const { env, home } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "local" }, true);
        const error = yield* resolveArtifact(home, "android", "arm64-v8a", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
          Effect.flip,
        );
        assert.instanceOf(error, NativeClientError);
        assert.include(error.message, "never builds one (~/.config/t3-task-cache/remote-only");
        assert.include(error.message, "bash infra/task-cache/install.sh");
        assert.include(error.message, "vp run mobile:install android --prepare --abi arm64-v8a");
      }),
    );

    it.layer(NodeServices.layer)("isolated development identity", (it) => {
      it.effect.each([
        { source: "process", key: "T3CODE_IOS_BUNDLE_ID" },
        { source: "process", key: "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID" },
        { source: ".env", key: "T3CODE_IOS_BUNDLE_ID" },
        { source: ".env", key: "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID" },
        { source: ".env.local", key: "T3CODE_IOS_BUNDLE_ID" },
        { source: ".env.local", key: "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID" },
      ])("ensures the canonical app with $key configured in $source", ({ source, key }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const repo = yield* fs.makeTempDirectoryScoped({ prefix: "native-client-identity-" });
          const canonicalId = "com.t3tools.t3code.dev";
          const productionId = "com.example.production";
          const environment = {
            HOME: repo,
            ...(source === "process" ? { [key]: productionId } : {}),
          };
          if (source !== "process") {
            yield* fs.writeFileString(path.join(repo, source), `${key}=${productionId}\n`);
          }
          assert.strictEqual(
            loadRepoEnv({ baseEnv: environment, repoRoot: repo })[key],
            productionId,
          );
          const bundle = path.join(repo, "Development.app");
          yield* fs.makeDirectory(bundle);
          yield* fs.writeFileString(path.join(bundle, "binary"), "development client");
          const generatedIos = yield* path.fromFileUrl(
            new URL("../apps/mobile/ios", import.meta.url),
          );
          const identities: Array<{ step: string; bundleId: string | undefined }> = [];
          let builtId: string | undefined;
          let installedId: string | undefined;
          const spawner = ChildProcessSpawner.make((command) =>
            Effect.sync(() => {
              assert.strictEqual(command._tag, "StandardCommand");
              if (command._tag !== "StandardCommand") return assert.fail("Unexpected pipeline");
              const args = command.args;
              let output = "";
              if (args.includes("--eval") || args.includes("prebuild")) {
                // Expo config loads the repo env files again in each subprocess.
                const baseEnv = Object.fromEntries(
                  Object.entries(command.options.env ?? {}).map(([name, value]) => [
                    name,
                    Redacted.isRedacted(value) ? Redacted.value(value) : value,
                  ]),
                );
                const config = loadRepoEnv({ baseEnv, repoRoot: repo });
                const bundleId =
                  config.T3CODE_IOS_BUNDLE_ID ?? config.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID;
                assert.strictEqual(config.APP_VARIANT, "development");
                assert.strictEqual(config.MOBILE_VERSION_POLICY, "appVersion");
                assert.strictEqual(config.T3CODE_IOS_PERSONAL_TEAM, "0");
                identities.push({
                  step: args.includes("--eval") ? "fingerprint" : "prebuild",
                  bundleId,
                });
                if (args.includes("--eval")) {
                  output = `T3_NATIVE_FINGERPRINT=${(bundleId === canonicalId ? "a" : "b").repeat(64)}`;
                } else {
                  builtId = bundleId;
                }
              } else if (args.includes("list") && args.includes("devices")) {
                output = JSON.stringify({
                  devices: { iOS: [{ udid: "simulator", name: "iPhone", state: "Booted" }] },
                });
              } else if (args.includes("install") && args.includes("simctl")) {
                installedId = builtId;
              } else if (args.includes("listapps")) {
                output = installedId ? `"${installedId}"` : "";
              } else if (args.includes("get_app_container")) {
                assert.strictEqual(args[3], installedId);
                output = bundle;
              } else {
                assert.include(["git", "bash", "pod", "xcrun", "ditto"], command.command);
              }
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(1),
                exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
                exitStatus: Effect.succeed({
                  _tag: "Exited",
                  code: ChildProcessSpawner.ExitCode(0),
                }),
                isRunning: Effect.succeed(false),
                kill: () => Effect.void,
                unref: Effect.succeed(Effect.void),
                stdin: Sink.drain,
                stdout: Stream.make(new TextEncoder().encode(output)),
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          );

          yield* Command.runWith(main, { version: "0.0.0" })(["ensure", "ios", "simulator"]).pipe(
            Effect.provideService(HostProcess.Platform, "darwin"),
            Effect.provideService(HostProcess.Architecture, "arm64"),
            Effect.provideService(HostProcess.Environment, environment),
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Effect.provideService(FileSystem.FileSystem, {
              ...fs,
              readDirectory: (directory, options) =>
                directory === generatedIos
                  ? Effect.succeed(["Development.xcworkspace"])
                  : fs.readDirectory(directory, options),
            }),
            Effect.provide([FetchHttpClient.layer, NodeCrypto.layer]),
          );

          assert.strictEqual(installedId, canonicalId);
          assert.deepStrictEqual(
            new Set(identities.map(({ step }) => step)),
            new Set(["fingerprint", "prebuild"]),
          );
          assert.deepStrictEqual(
            new Set(identities.map(({ bundleId }) => bundleId)),
            new Set([canonicalId]),
          );
          const records = path.join(repo, ".cache/t3code/native-clients/ios");
          const [record] = yield* fs.readDirectory(records);
          assert.isDefined(record);
          assert.strictEqual(
            JSON.parse(yield* fs.readFileString(path.join(records, record!))).fingerprint,
            "a".repeat(64),
          );
          assert.strictEqual(
            loadRepoEnv({ baseEnv: environment, repoRoot: repo })[key],
            productionId,
          );
        }),
      );
    });

    it.effect("still uses a client that is already cached here", () =>
      Effect.gen(function* () {
        const { fs, path, env, home } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "remote" });
        const directory = path.join(
          home,
          ".cache/t3code/native-clients/artifacts/android/development-x86_64",
          fingerprint,
        );
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(path.join(directory, "app-debug.apk"), "apk");
        const artifact = yield* resolveArtifact(home, "android", "x86_64", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
        );
        assert.strictEqual(artifact.source, "local");
      }),
    );
  },
);
