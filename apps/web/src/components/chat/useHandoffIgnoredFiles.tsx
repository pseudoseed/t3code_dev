import { useAtomValue } from "@effect/atom-react";
import {
  type HandoffIgnoredRow,
  handoffIgnoredFilesView,
} from "@t3tools/client-runtime/handoff-ignored-files";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { getFormattingLocale } from "~/i18n/runtime";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { handlesIgnoredFilesAtom, threadHandoffEnvironment } from "~/state/threadHandoff";
import { Checkbox } from "../ui/checkbox";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";

/**
 * The git-ignored files a move leaves behind, and the user's picks among them. `ready` turns true
 * once they were shown, or could not be, so nobody moves a thread before knowing what stays.
 */
export function useHandoffIgnoredFiles(
  threadRef: ScopedThreadRef,
  target: { readonly label: string; readonly takesIgnoredFiles: boolean } | undefined,
  disabled: boolean,
): {
  readonly ready: boolean;
  readonly bring: ReadonlyArray<string> | undefined;
  readonly picker: ReactNode;
} {
  const gt = useGT();
  const m = useMessages();
  const listed = useAtomValue(handlesIgnoredFilesAtom(threadRef.environmentId));
  const listing = useEnvironmentQuery(
    listed
      ? threadHandoffEnvironment.ignoredFiles({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : null,
  );
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [generatedOpen, setGeneratedOpen] = useState(false);

  if (!listed || listing.data?.files.length === 0) {
    return { ready: true, bring: undefined, picker: null };
  }
  if (listing.data === null) {
    return {
      ready: listing.error !== null,
      bring: undefined,
      picker:
        listing.error === null ? (
          <p className="flex items-center gap-2 text-muted-foreground text-xs">
            <Spinner size="sm" />
            <T>Finding ignored files…</T>
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            {gt`Ignored files stay on this machine. They could not be listed: ${{ reason: listing.error }}`}
          </p>
        ),
    };
  }

  const view = handoffIgnoredFilesView({
    listing: listing.data,
    choices,
    target,
    resolve: m,
    locale: getFormattingLocale(),
  });
  const rows = (entries: ReadonlyArray<HandoffIgnoredRow>) =>
    entries.map((row) => (
      <label
        key={row.path}
        className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 not-last:border-b has-disabled:cursor-not-allowed has-disabled:opacity-64"
      >
        <Checkbox
          checked={row.picked}
          disabled={disabled || row.disabled}
          onCheckedChange={(picked) =>
            setChoices((current) => new Map(current).set(row.path, picked))
          }
        />
        <SharedTooltipTrigger
          render={<span className="min-w-0 flex-1 truncate font-mono text-xs" dir="ltr" />}
          label={row.label}
        >
          {row.label}
        </SharedTooltipTrigger>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{row.detail}</span>
      </label>
    ));

  return {
    ready: view.problem === null,
    bring: view.bring,
    picker: (
      <section aria-label={gt`Ignored files`} className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <h4 className="flex-1 font-medium text-foreground text-sm">
            <T>Ignored files</T>
          </h4>
          {view.summary === null ? null : (
            <span className="text-muted-foreground text-xs tabular-nums">{view.summary}</span>
          )}
        </div>
        <p className="text-muted-foreground text-xs">{view.note}</p>
        <div className="max-h-52 overflow-y-auto rounded-md border">
          {rows(view.rows)}
          {view.generated.length === 0 ? null : (
            <>
              <button
                type="button"
                aria-expanded={generatedOpen}
                className={cn(
                  "flex w-full items-center gap-2 px-2.5 py-1.5 text-start text-muted-foreground text-xs hover:text-foreground",
                  view.rows.length > 0 && "border-t",
                  generatedOpen && "border-b",
                )}
                onClick={() => setGeneratedOpen((open) => !open)}
              >
                <ChevronRightIcon
                  aria-hidden
                  className={cn("size-3.5 rtl:rotate-180", generatedOpen && "rotate-90")}
                />
                {view.generatedLabel}
              </button>
              {generatedOpen ? rows(view.generated) : null}
            </>
          )}
        </div>
        {view.problem === null ? null : (
          <p role="alert" className="text-destructive text-xs">
            {view.problem}
          </p>
        )}
      </section>
    ),
  };
}
