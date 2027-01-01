import * as ClientState from "@t3tools/client-runtime/state/client-state";
import { Connection, EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { ClientCapabilities } from "@t3tools/client-runtime/platform";
import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import { PullRequestDiffLoader } from "@t3tools/client-runtime/state/pull-requests";
import {
  BoundedThreadSnapshotLoader,
  ThreadHistoryController,
} from "@t3tools/client-runtime/state/threads";
import { Platform } from "react-native";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import type { FoundationHotModule } from "../lib/foundation-fast-refresh";
import { hotSwappableAtomRuntime } from "../lib/hot-swappable-atom-runtime";
import * as Runtime from "../lib/runtime";
import * as NativeWebSocket from "../native/nativeWebSocket";
import { appAtomRegistry } from "../state/atom-registry";
import { recordConnectionDiagnostic } from "./diagnostics";
import * as BackgroundActivity from "./background-activity";
import * as ConnectionPlatform from "./platform";

/** Mirrors every supervisor phase change into the device connection log. */
const connectionDiagnosticsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const tracked = new Set<EnvironmentId>();
    yield* Stream.concat(
      Stream.fromEffect(SubscriptionRef.get(registry.entries)),
      SubscriptionRef.changes(registry.entries),
    ).pipe(
      Stream.runForEach((entries) =>
        Effect.forEach(
          [...entries].filter(([environmentId]) => !tracked.has(environmentId)),
          ([environmentId, entry]) => {
            tracked.add(environmentId);
            return registry.stateChanges(environmentId).pipe(
              Stream.runForEach((state) =>
                Effect.sync(() =>
                  recordConnectionDiagnostic(
                    "connection",
                    `${entry.target.label}: ${state.phase}${state.stage ? `/${state.stage}` : ""} attempt=${state.attempt} gen=${state.generation} net=${state.network}${
                      state.lastFailure ? ` failure=${state.lastFailure.detail}` : ""
                    }`,
                  ),
                ),
              ),
              Effect.ignore,
              Effect.forkScoped,
            );
          },
          { discard: true },
        ),
      ),
      Effect.forkScoped,
    );
  }),
);

declare const module: { readonly hot?: FoundationHotModule } | undefined;

const layerProvidedConnectionPlatform = ConnectionPlatform.layer.pipe(Layer.provide(Runtime.layer));

const layerSnapshotLoader = Layer.mergeAll(
  PullRequestDiffLoader.layer,
  BoundedThreadSnapshotLoader.layer,
  ShellSnapshotLoader.layer,
  ThreadHistoryController.layer,
  Layer.succeed(ClientCapabilities.TimelineHistoryGaps, true),
);

// The sessions' config subscription options; the server config state reuses that subscription.
const serverConfigOptions = {
  omitKeybindings: true,
  sparseSettings: true,
  usageLimitSources: true,
  hostPressure: true,
  usageLimitsCommand: true,
  providerCatalogsOnDemand: true,
  providerCatalogDigests: true,
  providerStatusDeltas: true,
  modelCapabilityProfiles: true,
};

const layerClientState = ClientState.layer();

type ConnectionLayerSource =
  | typeof layerClientState
  | typeof Connection.layer
  | typeof layerSnapshotLoader
  | typeof Runtime.layer
  | typeof ConnectionPlatform.layer
  | typeof BackgroundActivity.layerObserver
  | typeof BackgroundActivity.layerReporter;

const layerProvidedClientConnection = layerClientState.pipe(
  Layer.provideMerge(layerSnapshotLoader),
  Layer.provideMerge(
    Connection.layerWithOptions({
      // Android stops the timers that a route race needs while the app is closed.
      routeOrder: Platform.OS === "android" ? "responsive-in-foreground" : "responsive",
      ...serverConfigOptions,
      skipConnectedStatusChecks: true,
      // Bearer pairings keep tickets: they connect today through proxies that drop upgrade headers.
      ...(NativeWebSocket.supportsHeaders ? { directWebSocketHeaders: "dpop" as const } : {}),
      // Halves idle pings.
      pingInterval: "10 seconds",
      // The default 15 s leaves a ping 5 s for its reply, too short on a weak mobile signal.
      pingTimeout: "20 seconds",
    }),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      Runtime.layer,
      layerProvidedConnectionPlatform,
      BackgroundActivity.layerObserver,
    ),
  ),
);

const layerConnection = Layer.merge(
  BackgroundActivity.layerReporter,
  connectionDiagnosticsLayer,
).pipe(Layer.provideMerge(layerProvidedClientConnection));

export const connectionAtomRuntime: Atom.AtomRuntime<
  Layer.Success<ConnectionLayerSource>,
  Layer.Error<ConnectionLayerSource>
> = hotSwappableAtomRuntime({
  id: "t3.mobile.connection-runtime",
  hotModule: typeof module === "undefined" ? undefined : module.hot,
  registry: appAtomRegistry,
  layer: layerConnection,
});
