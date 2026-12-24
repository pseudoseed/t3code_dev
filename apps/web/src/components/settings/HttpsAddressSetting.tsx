import { HTTPS_ADDRESS_MAX_LENGTH, httpsAddressBaseUrl } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { useState } from "react";

import { DraftInput } from "../ui/draft-input";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function HttpsAddressSetting(props: {
  readonly value: string;
  readonly canWrite: boolean;
  readonly managed: string | undefined;
  readonly onSave: (value: string) => void;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [rejected, setRejected] = useState<string | null>(null);
  return (
    <SettingsRow
      title={searchableSetting("https-address").title}
      description={gt`Where your own HTTPS proxy serves this machine. Links from other machines, pairing links and devices use it.`}
      status={
        rejected === null ? null : (
          <span className="block text-destructive">
            {gt`Could not use ${{ address: rejected }}. Enter an https address with no path, such as https://studio.example.com.`}
          </span>
        )
      }
      managed={props.managed}
      control={
        <DraftInput
          nativeInput
          size="sm"
          className="w-full sm:w-64"
          aria-label={gt`HTTPS address`}
          placeholder="https://studio.example.com"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={HTTPS_ADDRESS_MAX_LENGTH}
          disabled={!props.canWrite}
          value={props.value}
          normalizeDraft={(_previous, next) => {
            setRejected(null);
            return next;
          }}
          onCommit={(next) => {
            const trimmed = next.trim();
            const baseUrl = trimmed === "" ? "" : httpsAddressBaseUrl(trimmed);
            if (baseUrl === null) {
              setRejected(trimmed);
              return;
            }
            setRejected(null);
            props.onSave(baseUrl === "" ? "" : new URL(baseUrl).origin);
          }}
        />
      }
    />
  );
}
