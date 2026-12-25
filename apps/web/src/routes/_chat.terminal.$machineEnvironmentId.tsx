import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute, notFound } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { MachineTerminalPage } from "../components/terminal/MachineTerminalPage";

const isEnvironmentId = Schema.is(EnvironmentId);

const readParam = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : undefined;

// The param is not named `environmentId`: beside a `threadId`, that means a thread to show.
export const Route = createFileRoute("/_chat/terminal/$machineEnvironmentId")({
  // `folder` is where a new shell starts, the machine's home folder without one.
  validateSearch: (
    search: Record<string, unknown>,
  ): { readonly folder?: string | undefined; readonly terminal?: string | undefined } => ({
    folder: readParam(search.folder),
    terminal: readParam(search.terminal),
  }),
  beforeLoad: ({ params }) => {
    if (!isEnvironmentId(params.machineEnvironmentId)) throw notFound();
  },
  component: function MachineTerminalRoute() {
    const environmentId = EnvironmentId.make(Route.useParams().machineEnvironmentId);
    const { folder, terminal } = Route.useSearch();
    return (
      <MachineTerminalPage
        key={JSON.stringify([environmentId, folder ?? null])}
        environmentId={environmentId}
        folder={folder ?? null}
        terminalId={terminal ?? null}
      />
    );
  },
});
