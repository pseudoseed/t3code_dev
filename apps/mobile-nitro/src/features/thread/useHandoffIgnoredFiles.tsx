import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type HandoffIgnoredRow,
  handoffIgnoredFilesView,
} from "@t3tools/client-runtime/handoff-ignored-files";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadHandoffIgnoredFiles } from "@t3tools/contracts/rpc";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { threadHandoffEnvironment, useHandlesIgnoredFiles } from "../../state/peerLinks.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { RequestNote } from "./RequestCards.tsx";

const NO_LISTING = Atom.make(AsyncResult.initial<ThreadHandoffIgnoredFiles>());

function IgnoredFileRow(props: {
  readonly label: string;
  readonly detail?: string;
  readonly picked?: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 52,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 10,
        paddingBottom: 10,
      }}
      style={{ opacity: props.disabled ? 0.5 : 1 }}
    >
      <View layout={{ flex: 1, gap: 2 }}>
        <Text
          fontSize={15}
          fontWeight="medium"
          color={theme.foreground}
          numberOfLines={1}
          iosRenderer="label"
        >
          {props.label}
        </Text>
        {props.detail === undefined ? null : (
          <Text fontSize={12} color={theme.muted} numberOfLines={1} iosRenderer="label">
            {props.detail}
          </Text>
        )}
      </View>
      {props.picked === true ? <Icon name="checkmark" size={16} color={theme.primaryText} /> : null}
    </Pressable>
  );
}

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
  const m = useMessages();
  const locale = useFormattingLocale();
  const listed = useHandlesIgnoredFiles(threadRef.environmentId);
  const result = useAtomValue(
    listed
      ? threadHandoffEnvironment.ignoredFiles({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : NO_LISTING,
  );
  const listing = AsyncResult.getOrElse(result, () => null);
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [generatedOpen, setGeneratedOpen] = useState(false);

  if (!listed || listing?.files.length === 0) {
    return { ready: true, bring: undefined, picker: null };
  }
  if (listing === null) {
    const failed = result._tag === "Failure";
    const reason = failed
      ? (errorDisplayMessage(Cause.squash(result.cause), m) ??
        m(msg("The environment request failed.")))
      : "";
    return {
      ready: failed,
      bring: undefined,
      picker: (
        <RequestNote>
          {failed
            ? m(msg`Ignored files stay on this machine. They could not be listed: ${{ reason }}`)
            : m(msg("Finding ignored files…"))}
        </RequestNote>
      ),
    };
  }

  const view = handoffIgnoredFilesView({
    listing,
    choices,
    target,
    resolve: m,
    locale,
  });
  const rows = (entries: ReadonlyArray<HandoffIgnoredRow>) =>
    entries.map((row) => (
      <IgnoredFileRow
        key={row.path}
        label={row.label}
        detail={row.detail}
        picked={row.picked}
        disabled={disabled || row.disabled}
        onPress={() => setChoices((current) => new Map(current).set(row.path, !row.picked))}
      />
    ));

  return {
    ready: view.problem === null,
    bring: view.bring,
    picker: (
      <GroupedSection
        title={m(msg("Ignored files"))}
        footer={view.summary === null ? view.note : `${view.summary}. ${view.note}`}
        problem={view.problem ?? undefined}
      >
        {[
          ...rows(view.rows),
          ...(view.generated.length === 0
            ? []
            : generatedOpen
              ? rows(view.generated)
              : [
                  <IgnoredFileRow
                    key="generated"
                    label={view.generatedLabel}
                    disabled={false}
                    onPress={() => setGeneratedOpen(true)}
                  />,
                ]),
        ]}
      </GroupedSection>
    ),
  };
}
