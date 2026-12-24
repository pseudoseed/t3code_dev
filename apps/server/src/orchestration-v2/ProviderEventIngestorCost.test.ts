import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { NodeId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";

const layerTestDatabase = SqlitePersistence.layerMemory;
const layerIdAllocator = IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer));
const layerTestStores = Layer.merge(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
).pipe(Layer.provide(layerTestDatabase));
const layerTestEventSink = EventSink.layer.pipe(
  Layer.provide(Layer.mergeAll(layerTestStores, layerTestDatabase)),
);
const layerGit = GitVcsDriver.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "ingestor-cost-git-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const layerTest = Layer.mergeAll(
  ProviderInstanceRegistry.layerEmpty,
  layerTestDatabase,
  layerTestStores,
  layerTestEventSink,
  layerIdAllocator,
  ThreadCommandExecutor.layer,
  layerGit,
  ProviderEventIngestor.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ProviderInstanceRegistry.layerEmpty,
        layerTestStores,
        layerTestEventSink,
        layerIdAllocator,
        ThreadCommandExecutor.layer,
        layerGit,
      ),
    ),
  ),
);

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function threadCreatedEvent(
  now: DateTime.Utc,
): Effect.Effect<
  OrchestrationV2DomainEvent,
  IdAllocator.IdAllocatorV2Error,
  IdAllocator.IdAllocatorV2
> {
  return Effect.gen(function* () {
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const projectId = yield* idAllocator.allocate.project({
      fixtureName: "provider-event-ingestor",
    });
    const threadId = yield* idAllocator.allocate.thread({
      fixtureName: "provider-event-ingestor",
      projectId,
    });
    const providerThreadId = idAllocator.derive.providerThread({
      driver: CODEX_DRIVER,
      nativeThreadId: "native-thread",
    });
    const thread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId,
      title: "Provider event ingestor",
      providerInstanceId: modelSelection.instanceId,
      modelSelection: modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      branchPullRequest: null,
      activeOrderKey: null,
      activeProviderThreadId: providerThreadId,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    };

    return {
      id: yield* idAllocator.allocate.event({ threadId }),
      type: "thread.created",
      threadId,
      occurredAt: now,
      payload: thread,
    };
  });
}

it.effect(
  "persists cost baselines across replay, stale snapshots, model changes and session resets",
  () => {
    let ratesLoaded = false;
    const prices = Layer.succeed(ProviderEventIngestor.ProviderUsagePricing, ({ model, totals }) =>
      Effect.succeed({
        ratesLoaded,
        costUsd: ratesLoaded ? totals.uncachedInputTokens * (model === "model-b" ? 0.02 : 0.01) : 0,
        costSource: "modelPriced" as const,
        categoryCostUsd: null,
        speedPremiumUsd: 0,
      }),
    );
    return Effect.gen(function* () {
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
      });
      const providerThread: OrchestrationV2ProviderThread = {
        id: idAllocator.derive.providerThread({
          driver: CODEX_DRIVER,
          nativeThreadId: "native-thread",
        }),
        driver: CODEX_DRIVER,
        providerInstanceId: modelSelection.instanceId,
        providerSessionId,
        appThreadId: threadEvent.threadId,
        ownerNodeId: null,
        nativeThreadRef: {
          driver: CODEX_DRIVER,
          nativeId: "native-thread",
          strength: "strong",
        },
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: null,
        lastRunOrdinal: null,
        handoffIds: [],
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
      };
      yield* eventSink.write({ events: [threadEvent] });
      const identity = {
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
      };
      const stale = {
        ...identity,
        event: { type: "provider_thread.updated" as const, driver: CODEX_DRIVER, providerThread },
      };
      yield* ingestor.ingestNormalized(stale);
      const report = (
        service: ProviderEventIngestor.ProviderEventIngestorV2["Service"],
        usage: NonNullable<OrchestrationV2ProviderTurn["tokenUsage"]> | undefined,
        model = modelSelection.model,
        sessionCost?: { readonly amountUsd: number; readonly sessionId: string },
      ) =>
        service.ingestNormalized({
          ...identity,
          modelSelection: { ...modelSelection, model },
          event: {
            type: "provider_turn.updated",
            driver: CODEX_DRIVER,
            ...(sessionCost === undefined ? {} : { sessionCost }),
            providerTurn: {
              id: idAllocator.derive.providerTurn({
                driver: CODEX_DRIVER,
                nativeTurnId: "cost-turn",
              }),
              providerThreadId: providerThread.id,
              nodeId: NodeId.make("cost-node"),
              runAttemptId: null,
              nativeTurnRef: null,
              ordinal: 1,
              status: "running",
              startedAt: now,
              completedAt: null,
              tokenUsage: usage,
            },
          },
        });
      const usage = (input: number) => ({
        usedTokens: 5,
        sessionInputTokens: input,
        updatedAt: DateTime.formatIso(now),
      });
      const saved = Effect.gen(function* () {
        const records = yield* projectionStore.getThreadRecords(threadEvent.threadId, [
          "providerThreads",
        ]);
        return records.providerThreads[0]!.contextUsage!;
      });
      yield* report(ingestor, usage(100));
      assert.equal((yield* saved).costUsd, undefined);
      // Pending tokens retain their original model even if rates become ready after a switch.
      ratesLoaded = true;
      yield* report(ingestor, usage(150), "model-b");
      assert.equal((yield* saved).costUsd, 2);
      yield* ingestor.ingestNormalized(stale);
      assert.equal((yield* saved).costUsd, 2);
      const restarted = yield* ProviderEventIngestor.ProviderEventIngestorV2.pipe(
        Effect.provide(Layer.fresh(ProviderEventIngestor.layer)),
      );
      yield* report(restarted, usage(150), "model-b");
      assert.equal((yield* saved).costUsd, 2);
      yield* report(restarted, usage(20), "model-b");
      assert.equal((yield* saved).costUsd, 2.4);
      const dollars = (session: string, amount: number) => ({
        usedTokens: 5,
        sessionCostUsd: amount,
        costSessionId: session,
        updatedAt: DateTime.formatIso(now),
      });
      yield* report(restarted, dollars("query-a", 1));
      yield* report(restarted, dollars("query-a", 1));
      yield* report(restarted, dollars("query-a", 2));
      yield* report(restarted, dollars("query-b", 3));
      assert.equal((yield* saved).costUsd, 7.4);
      yield* report(restarted, undefined, modelSelection.model, {
        amountUsd: 4,
        sessionId: "query-c",
      });
      yield* report(restarted, undefined, modelSelection.model, {
        amountUsd: 5,
        sessionId: "query-c",
      });
      assert.equal((yield* saved).costUsd, 12.4);
      assert.equal((yield* saved).usedTokens, 5);
      assert.equal((yield* saved).costSessionId, "query-c");
    }).pipe(Effect.provide(layerTest.pipe(Layer.provideMerge(prices))));
  },
);
