import {
  type HandoffIgnoredRow,
  handoffIgnoredFilesView,
} from "@t3tools/client-runtime/handoff-ignored-files";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentQuery } from "../../state/query";
import { threadHandoffEnvironment, useHandlesIgnoredFiles } from "../../state/threadHandoff";
import { SettingsSection } from "../settings/components/SettingsSection";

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
  const locale = useFormattingLocale();
  const listed = useHandlesIgnoredFiles(threadRef.environmentId);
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
      picker: (
        <Text className="font-sans text-xs text-foreground-muted">
          {listing.error === null ? (
            <T>Finding ignored files…</T>
          ) : (
            gt`Ignored files stay on this machine. They could not be listed: ${{ reason: listing.error }}`
          )}
        </Text>
      ),
    };
  }

  const view = handoffIgnoredFilesView({
    listing: listing.data,
    choices,
    target,
    resolve: m,
    locale,
  });
  const rows = (entries: ReadonlyArray<HandoffIgnoredRow>, first: boolean) =>
    entries.map((row, index) => (
      <ListChoiceRow
        key={row.path}
        multiple
        label={row.label}
        description={row.detail}
        selected={row.picked}
        separated={!first || index > 0}
        disabled={disabled || row.disabled}
        onPress={() => setChoices((current) => new Map(current).set(row.path, !row.picked))}
      />
    ));

  return {
    ready: view.problem === null,
    bring: view.bring,
    picker: (
      <SettingsSection
        title={gt`Ignored files`}
        footer={view.summary === null ? view.note : `${view.summary}. ${view.note}`}
        problem={view.problem ?? undefined}
      >
        {rows(view.rows, true)}
        {view.generated.length === 0 ? null : generatedOpen ? (
          rows(view.generated, view.rows.length === 0)
        ) : (
          <View className={view.rows.length > 0 ? "border-t border-border-subtle" : undefined}>
            <ListActionRow label={view.generatedLabel} onPress={() => setGeneratedOpen(true)} />
          </View>
        )}
      </SettingsSection>
    ),
  };
}
