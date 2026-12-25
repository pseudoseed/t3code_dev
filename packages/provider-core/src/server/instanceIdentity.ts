import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";

export const withInstanceIdentity =
  (input: {
    readonly instanceId: ProviderInstance["instanceId"];
    readonly driverKind: ProviderDriverKind;
    readonly displayName: string | undefined;
    readonly accentColor: string | undefined;
    readonly continuationGroupKey: string;
    /**
     * Setup affordances the client may offer for this instance. Stamped here
     * rather than in each snapshot builder so that pending, ready, and error
     * snapshots all advertise the same capabilities — a client must not lose
     * the sign-in button because a probe happened to fail.
     */
    readonly setup?: ServerProvider["setup"] | undefined;
  }) =>
  (snapshot: ServerProviderDraft): ServerProvider => ({
    ...snapshot,
    instanceId: input.instanceId,
    driver: input.driverKind,
    ...(input.displayName ? { displayName: input.displayName } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    ...(input.setup ? { setup: input.setup } : {}),
    continuation: { groupKey: input.continuationGroupKey },
  });
