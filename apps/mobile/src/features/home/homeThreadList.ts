import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, SidebarProjectGroupingMode } from "@t3tools/contracts";

import { m, type MessageResolver } from "../../i18n/messages";

export {
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.buildHomeProjectScopes(input, resolve);
}

export function hasHomeThreadListContent(input: {
  readonly threads: ReadonlyArray<Pick<EnvironmentThreadShell, "archivedAt">>;
  readonly pendingTaskCount: number;
  readonly settledCount: number;
  readonly items: ReadonlyArray<{ readonly type: string }>;
}): boolean {
  return (
    input.threads.some((thread) => thread.archivedAt === null) ||
    input.pendingTaskCount > 0 ||
    input.settledCount > 0 ||
    input.items.some((item) => item.type === "v2-project-folder")
  );
}
