import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  resetVoiceInputGlobalsForTests,
  resolveTranscriptCommit,
  resolveVoiceInputState,
  VoiceInputController,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceRecorder,
} from "./controller.ts";
import { msg, mSource } from "gt-i18n";
import { translatableMessage } from "../errors/translatable.ts";
import {
  VoiceTranscriptionError,
  type PreparedVoiceTranscription,
  type VoiceTranscriber,
} from "./transcription.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

class TestRecorder implements VoiceRecorder {
  uri: string | null = "file:///voice.m4a";
  readonly prepareToRecordAsync = vi.fn(async () => undefined);
  readonly record = vi.fn();
  readonly stop = vi.fn(async () => undefined);
}

function preparedTranscription(
  transcribe: PreparedVoiceTranscription["transcribe"] = async () => "new text",
): PreparedVoiceTranscription {
  return { locale: "en-US", transcribe };
}

function preparedStreamingTranscription(
  finish: (options: { readonly signal: AbortSignal }) => Promise<string>,
): PreparedVoiceTranscription {
  return { ...preparedTranscription(), streaming: { finish } };
}

function draft(overrides: Partial<VoiceDraftSnapshot> = {}): VoiceDraftSnapshot {
  return {
    ownerKey: "environment:thread",
    text: "hello world",
    selection: { start: 6, end: 11 },
    ...overrides,
  };
}

const KEPT_URI = "file:///last-dictation.m4a";

function createHarness(
  overrides: Partial<VoiceInputControllerDependencies> = {},
  initialDraft = draft(),
) {
  const recorder = new TestRecorder();
  let currentDraft: VoiceDraftSnapshot | null = initialDraft;
  const commits: Array<{ text: string; selection: { start: number; end: number } }> = [];
  const deleted: string[] = [];
  const kept: string[] = [];
  const dependencies: VoiceInputControllerDependencies = {
    recorder,
    getTranscriber: () => ({ prepare: async () => preparedTranscription() }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => undefined,
    releaseRecording: async () => undefined,
    deleteRecording: (uri) => deleted.push(uri),
    keepRecording: (uri) => {
      kept.push(uri);
      return KEPT_URI;
    },
    readDraft: () => currentDraft,
    commitDraft: (text, selection) => commits.push({ text, selection }),
    onStateChange: vi.fn(),
    ...overrides,
  };
  return {
    controller: new VoiceInputController(dependencies),
    recorder,
    commits,
    deleted,
    kept,
    setDraft: (next: VoiceDraftSnapshot | null) => {
      currentDraft = next;
    },
  };
}

describe("environment voice input", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it("attaches the stopped recording without sending audio to transcription or cleanup", async () => {
    const attach = vi.fn(async () => undefined);
    const getTranscriber = vi.fn(() => null);
    const postProcess = vi.fn(() => null);
    const harness = createHarness({
      getRecordingHandler: () => attach,
      recordingDurationMillis: () => 1234,
      getTranscriber,
      postProcess,
    });
    await harness.controller.start();
    expect(harness.controller.currentState.phase).toBe("recording");
    await harness.controller.stop();
    expect(attach).toHaveBeenCalledWith("file:///voice.m4a", {
      durationMillis: 1234,
      signal: expect.any(AbortSignal),
    });
    expect(getTranscriber).not.toHaveBeenCalled();
    expect(postProcess).not.toHaveBeenCalled();
    expect(harness.deleted).toEqual(["file:///voice.m4a"]);
    expect(harness.commits).toEqual([]);
    expect(harness.controller.currentState.phase).toBe("idle");

    attach.mockRejectedValueOnce(
      new VoiceTranscriptionError({
        code: "transcription-failed",
        message: "Attachment limit reached.",
      }),
    );
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.controller.currentState).toMatchObject({
      phase: "error",
      error: "Attachment limit reached.",
      errorAction: "retry",
    });
  });

  it("commits raw audio in the background while the microphone is still releasing", async () => {
    const releasing = deferred<void>();
    const committed = deferred<void>();
    const releaseRecording = vi.fn(() => releasing.promise);
    const { controller, deleted } = createHarness({
      releaseRecording,
      getRecordingHandler: () => async () => undefined,
      onDraftCommitted: () => committed.resolve(),
    });
    await controller.start();
    const stopped = controller.stop();
    controller.appMovedToBackground();
    await committed.promise;
    expect(releaseRecording).toHaveBeenCalledOnce();
    expect(deleted).toEqual([]);
    expect(controller.currentState.phase).toBe("idle");
    const next = createHarness();
    const restarting = next.controller.start();
    expect(next.controller.currentState.phase).toBe("preparing");
    releasing.resolve();
    await stopped;
    expect(deleted).toEqual(["file:///voice.m4a"]);
    await restarting;
    expect(next.controller.currentState.phase).toBe("recording");
    await next.controller.stop();
  });

  it.each([
    ["batch audio", {}],
    ["audio a live start left to the file", { start: async () => null }],
  ])("retries failed %s without recording again, then deletes it", async (_, live) => {
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(new Error("inference failed"))
      .mockResolvedValueOnce("recovered text");
    const harness = createHarness({
      keepRecording: undefined,
      retryFailedRecording: true,
      getTranscriber: () => ({
        prepare: async () => ({ ...preparedTranscription(transcribe), ...live }),
      }),
    });
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.controller.currentState.phase).toBe("error");
    expect(harness.deleted).toEqual([]);

    harness.setDraft(draft({ text: "updated ", selection: { start: 8, end: 8 } }));
    await harness.controller.start();
    expect(transcribe.mock.calls.map(([uri]) => uri)).toEqual([
      "file:///voice.m4a",
      "file:///voice.m4a",
    ]);
    expect(harness.recorder.record).toHaveBeenCalledOnce();
    expect(harness.commits[0]?.text).toBe("updated recovered text");
    expect(harness.deleted).toEqual(["file:///voice.m4a"]);
  });

  it("reports a saved recording's failed cloud transcription as retryable", async () => {
    const harness = createHarness({
      retryFailedRecording: true,
      getTranscriber: () => ({
        prepare: async () =>
          preparedTranscription(async () => {
            throw new VoiceTranscriptionError({
              code: "transcription-failed",
              message: "Google couldn’t transcribe this recording. Try again later.",
            });
          }),
      }),
    });
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.deleted).toEqual([]);
    expect(harness.controller.currentState).toMatchObject({
      phase: "error",
      error: "Google couldn’t transcribe this recording. Try again later.",
      errorAction: "transcribe",
      errorCode: "transcription-failed",
    });
  });

  it("deletes retained failed audio when the user cancels instead of retrying", async () => {
    const harness = createHarness({
      keepRecording: undefined,
      retryFailedRecording: true,
      getTranscriber: () => ({
        prepare: async () =>
          preparedTranscription(async () => {
            throw new Error("failed");
          }),
      }),
    });
    await harness.controller.start();
    await harness.controller.stop();
    harness.controller.cancel();
    expect(harness.deleted).toEqual(["file:///voice.m4a"]);
  });

  it("flushes capture before finishing a stream and commits once without a file", async () => {
    const events: string[] = [];
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: async () =>
          preparedStreamingTranscription(async () => {
            events.push("finish");
            return "new text";
          }),
      }),
    });
    harness.recorder.uri = null;
    harness.recorder.stop.mockImplementation(async () => {
      events.push("flush");
    });
    await harness.controller.start();
    await harness.controller.stop();
    expect(events).toEqual(["flush", "finish"]);
    expect(harness.commits).toEqual([
      { text: "hello new text", selection: { start: 14, end: 14 } },
    ]);
  });

  it("commits the raw transcript once when cleanup is skipped", async () => {
    const started = deferred<void>();
    const processed = deferred<string>();
    const harness = createHarness({
      postProcess: async () => {
        started.resolve();
        return processed.promise;
      },
    });
    await harness.controller.start();
    const stopping = harness.controller.stop();
    await started.promise;
    expect(harness.controller.currentState.phase).toBe("post-processing");
    harness.controller.skipPostProcessing();
    await stopping;
    processed.resolve("late text");
    await processed.promise;
    expect(harness.commits).toEqual([
      { text: "hello new text", selection: { start: 14, end: 14 } },
    ]);
  });

  it("falls back to the raw transcript and reports a cleanup failure", async () => {
    const onPostProcessingError = vi.fn();
    const harness = createHarness({
      postProcess: async () => {
        throw new Error("provider failed");
      },
      onPostProcessingError,
    });
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.commits).toEqual([
      { text: "hello new text", selection: { start: 14, end: 14 } },
    ]);
    expect(onPostProcessingError).toHaveBeenCalledOnce();
  });

  it("reuses a retained cleaned transcript when retrying a stale draft", async () => {
    const cleanupStarted = deferred<void>();
    const draftReady = deferred<void>();
    const postProcess = vi.fn(async () => {
      cleanupStarted.resolve();
      return "cleaned text";
    });
    const harness = createHarness({
      postProcess,
      waitForDraft: () => draftReady.promise,
    });

    await harness.controller.start();
    const stopping = harness.controller.stop();
    await cleanupStarted.promise;
    harness.setDraft(draft({ ownerKey: "environment:other" }));
    draftReady.resolve();
    await stopping;
    expect(harness.controller.currentState.errorCode).toBe("draft-changed");

    harness.setDraft(draft());
    await harness.controller.start();
    expect(postProcess).toHaveBeenCalledOnce();
    expect(harness.commits).toEqual([
      { text: "hello cleaned text", selection: { start: 18, end: 18 } },
    ]);
  });
});

describe("resolveTranscriptCommit", () => {
  it.each([
    ["Hello", "world", "Hello world"],
    ["Привет", "мир", "Привет мир"],
    ["Γεια", "σου", "Γεια σου"],
    ["שלום", "עולם", "שלום עולם"],
    ["코드를", "검토해 주세요", "코드를 검토해 주세요"],
    ["আগে", "কোড দেখো", "আগে কোড দেখো"],
    ["पहले", "कोड देखो", "पहले कोड देखो"],
    ["मैं ठीक हूँ।", "आप कैसे हैं", "मैं ठीक हूँ। आप कैसे हैं"],
    ["مرحبا", "كيف حالك", "مرحبا كيف حالك"],
    ["كيف حالك؟", "أنا بخير", "كيف حالك؟ أنا بخير"],
    ["你好", "世界", "你好世界"],
  ])(
    "preserves script boundaries with an autodetected language: %s + %s",
    (text, spoken, expected) => {
      const captured = draft({ text, selection: { start: text.length, end: text.length } });
      expect(resolveTranscriptCommit(captured, captured, spoken, "auto")).toMatchObject({
        kind: "commit",
        text: expected,
      });
    },
  );

  it.each([
    ["Korean", "코드를", 3, "검토해 주세요", "ko_KR", "코드를 검토해 주세요"],
    ["Cyrillic after the caret", "мир", 0, "Привет", "auto", "Привет мир"],
    ["Greek after the caret", "σου", 0, "Γεια", "auto", "Γεια σου"],
    ["Hebrew after the caret", "עולם", 0, "שלום", "auto", "שלום עולם"],
    ["Hebrew after a maqaf", "רב־", 3, "לשוני", "auto", "רב־לשוני"],
    ["Hebrew ending in a maqaf", "לשוני", 0, "רב־", "auto", "רב־לשוני"],
    ["Korean after the caret", "검토해 주세요", 0, "코드를", "auto", "코드를 검토해 주세요"],
    ["a non-ASCII word after the caret", "Änderungen", 0, "Weitere", "de_DE", "Weitere Änderungen"],
    ["Bangla after the caret", "কোডটা", 0, "আগে", "auto", "আগে কোডটা"],
    ["Hindi after the caret", "कोड देखो", 0, "पहले", "auto", "पहले कोड देखो"],
    ["Hindi after a double danda", "श्लोक॥", 6, "अगला", "hi-IN", "श्लोक॥ अगला"],
    ["Arabic after the caret", "كيف حالك", 0, "مرحبا", "auto", "مرحبا كيف حالك"],
    ["Urdu after a full stop", "ٹھیک ہے۔", 8, "آپ کیسے ہیں", "ur-PK", "ٹھیک ہے۔ آپ کیسے ہیں"],
    ["Urdu before a full stop", "ٹھیک ۔", 5, "تھا", "auto", "ٹھیک تھا۔"],
    ["Urdu full stop dictated alone", "ٹھیک ہے", 7, "۔", "auto", "ٹھیک ہے۔"],
    ["Urdu full stop before a word", "آپ کیسے ہیں", 0, "ٹھیک ہے۔", "auto", "ٹھیک ہے۔ آپ کیسے ہیں"],
    ["Arabic after a percent sign", "50٪", 3, "من الملفات", "auto", "50٪ من الملفات"],
    ["after a percent sign", "50%", 3, "of the files", "en-US", "50% of the files"],
    ["after a spaced currency symbol", "5 €", 3, "par mois", "fr-FR", "5 € par mois"],
    ["after an emoji", "👍", 2, "sounds good", "auto", "👍 sounds good"],
    ["after a shell dollar prefix", "echo 5 $", 8, "PATH", "en-US", "echo 5 $PATH"],
    ["after a closing curly quote", "He said “hi”", 12, "then", "en-US", "He said “hi” then"],
    ["period after a closing curly quote", "He said “hi”", 12, ".", "en-US", "He said “hi”."],
    ["after an opening Swedish quote", "Han sa: ”", 9, "hej", "sv-SE", "Han sa: ”hej"],
    ["after an ellipsis", "Wait…", 5, "then", "auto", "Wait… then"],
    ["before an opening curly quote", "“hi”", 0, "then", "auto", "then “hi”"],
    ["after a closing guillemet", "«bonjour»", 9, "puis", "fr-FR", "«bonjour» puis"],
    ["before an opening guillemet", "«bonjour»", 0, "puis", "auto", "puis «bonjour»"],
    ["after an opening French guillemet", "Il dit «", 8, "bonjour", "fr-FR", "Il dit « bonjour"],
    ["after an opening Danish guillemet", "Han sagde »", 11, "hej", "da-DK", "Han sagde »hej"],
    ["before a closing German quote", "„Hallo “", 7, "Welt", "de-DE", "„Hallo Welt“"],
    ["spaceless Japanese", "修正キャッシュ", 7, "テストも", "ja-JP", "修正キャッシュテストも"],
  ])(
    "inserts at a caret with the recorded language's word spacing: %s",
    (_case, text, caret, spoken, locale, expected) => {
      const captured = draft({ text, selection: { start: caret, end: caret } });
      expect(resolveTranscriptCommit(captured, captured, spoken, locale)).toMatchObject({
        kind: "commit",
        text: expected,
      });
    },
  );

  it.each([
    [
      "at the start of the selection",
      { start: 6, end: 11 },
      "hello [cite]world",
      "hello [cite]world new text",
    ],
    ["at the caret", { start: 6, end: 6 }, "hello [cite] world", "hello [cite] new text world"],
  ])("keeps text inserted %s while recording", (_, selection, current, expected) => {
    const captured = draft({ text: "hello world", selection });
    const result = resolveTranscriptCommit(
      captured,
      draft({ text: current, selection: { start: 0, end: 0 } }),
      "new text",
      "en-US",
    );
    expect(result).toMatchObject({
      kind: "commit",
      text: expected,
      selection: { start: 0, end: 0 },
    });
  });

  it("keeps every citation when several were inserted while recording", () => {
    const captured = draft({ text: "[todo", selection: { start: 0, end: 1 } });
    const current = "[A](t3-citation://v1/a)[todo[B](t3-citation://v1/b)";
    const result = resolveTranscriptCommit(
      captured,
      draft({ text: current, selection: { start: 0, end: 0 } }),
      "spoken",
      "en-US",
    );
    expect(result).toMatchObject({ kind: "commit", text: `${current} spoken` });
  });

  it("keeps surrogate pairs whole when an emoji changed while recording", () => {
    const captured = draft({ text: "🔔", selection: { start: 0, end: 0 } });
    const result = resolveTranscriptCommit(
      captured,
      draft({ text: "🤔", selection: { start: 0, end: 0 } }),
      "hello",
      "en-US",
    );
    expect(result).toMatchObject({ kind: "commit", text: "🤔 hello" });
  });

  it("does not insert into a missing draft or another owner's draft", () => {
    const captured = draft();
    expect(resolveTranscriptCommit(captured, null, "text", "en-US")).toEqual({ kind: "stale" });
    expect(
      resolveTranscriptCommit(captured, draft({ ownerKey: "other" }), "text", "en-US"),
    ).toEqual({ kind: "stale" });
    expect(resolveTranscriptCommit(captured, null, "text", "en-US")).toEqual({ kind: "stale" });
  });

  it("adds the words at the end of a draft that was edited during the recording", () => {
    const captured = draft();
    expect(
      resolveTranscriptCommit(captured, draft({ text: "newer draft" }), "text", "en-US"),
    ).toEqual({ kind: "commit", text: "newer draft text", selection: { start: 6, end: 11 } });
    expect(resolveTranscriptCommit(captured, draft({ revision: 2 }), "text", "en-US")).toEqual({
      kind: "commit",
      text: "hello world text",
      selection: { start: 6, end: 11 },
    });
  });

  it("keeps the draft when its whole text was selected as dictation started", () => {
    const text = "first dictation. second dictation.";
    const captured = draft({ text, selection: { start: 0, end: text.length } });
    const result = resolveTranscriptCommit(captured, captured, "third dictation", "en-US");
    expect(result).toMatchObject({ kind: "commit" });
    expect(result.kind === "commit" && result.text).toContain(text);
    expect(result.kind === "commit" && result.text).toContain("third dictation");
  });
});

describe("VoiceInputController", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it("checks support and permission before recording", async () => {
    const unsupported = createHarness({ getTranscriber: () => null });
    await unsupported.controller.start();
    expect(unsupported.controller.currentState.error).toContain("not available");
    expect(unsupported.recorder.record).not.toHaveBeenCalled();

    const reason = new VoiceTranscriptionError({
      code: "unavailable",
      ...translatableMessage(msg`This device requires ${{ platform: "iOS 26" }} or later.`),
    });
    const configureRecording = vi.fn(async () => undefined);
    const unavailable = createHarness({
      configureRecording,
      getTranscriber: () => ({
        prepare: async () => {
          throw reason;
        },
      }),
    });
    await unavailable.controller.start();
    expect(unavailable.controller.currentState.error).toBe(reason.message);
    const presented = resolveVoiceInputState(unavailable.controller.currentState, (message) =>
      mSource(message, { platform: "iOS 27" }),
    );
    expect(presented.error).toBe("This device requires iOS 27 or later.");
    // Environment and web transcribers gate capture on consent checked during preparation.
    expect(configureRecording).not.toHaveBeenCalled();
    expect(unavailable.recorder.record).not.toHaveBeenCalled();

    const denied = createHarness({
      requestPermission: async () => ({ granted: false, canAskAgain: false }),
    });
    await denied.controller.start();
    expect(denied.controller.currentState.errorAction).toBe("settings");
    expect(denied.recorder.record).not.toHaveBeenCalled();
  });

  it.each(["permission", "transcription"] as const)(
    "clears %s errors when switching to another draft",
    async (failure) => {
      const harness = createHarness(
        failure === "permission"
          ? { requestPermission: async () => ({ granted: false, canAskAgain: false }) }
          : {
              getTranscriber: () => ({
                prepare: async () =>
                  preparedTranscription(async () => {
                    throw new Error("Transcription failed");
                  }),
              }),
            },
      );
      await harness.controller.start();
      await harness.controller.stop();
      expect(harness.controller.currentState).toMatchObject({
        phase: "error",
        error: expect.any(String),
        errorAction: failure === "permission" ? "settings" : "transcribe",
      });

      harness.setDraft(draft({ ownerKey: "environment:other-thread" }));
      harness.controller.ownerChanged();

      expect(harness.controller.currentState).toEqual({
        phase: "idle",
        error: null,
        errorAction: null,
      });
      expect(harness.commits).toEqual([]);
    },
  );

  it.each(["permission", "preparation", "recording"] as const)(
    "keeps the selected transcriber when preferences change during %s",
    async (changeDuring) => {
      const permission = deferred<{ granted: boolean; canAskAgain: boolean }>();
      const permissionEntered = deferred<void>();
      const preparation = deferred<void>();
      const preparationEntered = deferred<void>();
      const preparationSignals: AbortSignal[] = [];
      const transcriptionSignals: AbortSignal[] = [];
      const transcriber = (text: string): VoiceTranscriber => ({
        prepare: async ({ signal }) => {
          preparationSignals.push(signal);
          preparationEntered.resolve(undefined);
          await preparation.promise;
          return preparedTranscription(async (_uri, { signal }) => {
            transcriptionSignals.push(signal);
            return text;
          });
        },
      });
      const first = transcriber("first choice");
      const second = transcriber("second choice");
      let selected = first;
      const harness = createHarness({
        getTranscriber: () => selected,
        requestPermission: () => {
          permissionEntered.resolve(undefined);
          return permission.promise;
        },
      });

      const starting = harness.controller.start();
      await permissionEntered.promise;
      if (changeDuring === "permission") selected = second;
      permission.resolve({ granted: true, canAskAgain: true });
      await preparationEntered.promise;
      if (changeDuring === "preparation") selected = second;
      preparation.resolve(undefined);
      await starting;
      if (changeDuring === "recording") selected = second;
      await harness.controller.stop();

      expect(harness.commits.map((commit) => commit.text)).toEqual(["hello first choice"]);

      await harness.controller.start();
      await harness.controller.stop();

      expect(harness.commits.map((commit) => commit.text)).toEqual([
        "hello first choice",
        "hello second choice",
      ]);
      expect(preparationSignals).toHaveLength(2);
      expect(transcriptionSignals).toHaveLength(2);
      expect(transcriptionSignals[0]).toBe(preparationSignals[0]);
      expect(transcriptionSignals[1]).toBe(preparationSignals[1]);
      expect(preparationSignals[1]).not.toBe(preparationSignals[0]);
    },
  );
  it("reports a missing microphone instead of a generic start failure", async () => {
    const missing = createHarness();
    missing.recorder.prepareToRecordAsync.mockRejectedValueOnce(
      new DOMException("No microphone found", "NotFoundError"),
    );
    await missing.controller.start();
    expect(missing.controller.currentState.phase).toBe("error");
    expect(missing.controller.currentState.error).toContain("No microphone found");
    expect(missing.controller.currentState.errorCode).toBe("microphone-missing");
    expect(missing.controller.currentState.errorAction).toBe("settings");
    expect(missing.recorder.record).not.toHaveBeenCalled();

    const generic = createHarness();
    generic.recorder.prepareToRecordAsync.mockRejectedValueOnce(new Error("device busy"));
    await generic.controller.start();
    expect(generic.controller.currentState.error).toContain("Could not start voice recording");
    expect(generic.controller.currentState.errorCode).toBe("start-failed");
    expect(generic.controller.currentState.errorAction).toBe("retry");
  });

  it("records without a duration limit and commits one final transcript", async () => {
    const harness = createHarness();
    await harness.controller.start();
    expect(harness.recorder.record).toHaveBeenCalledWith();
    await harness.controller.handleRecorderStatus({
      isFinished: true,
      hasError: false,
      error: null,
      url: "file:///previous-recording.m4a",
    });
    expect(harness.controller.currentState.phase).toBe("recording");

    const stopping = harness.controller.stop();
    harness.controller.handleRecorderStatus({
      isFinished: true,
      hasError: false,
      error: null,
      url: "file:///voice.m4a",
    });
    await stopping;

    expect(harness.commits).toEqual([
      { text: "hello new text", selection: { start: 14, end: 14 } },
    ]);
    expect(harness.kept).toEqual(["file:///voice.m4a"]);
    expect(harness.deleted).toEqual([]);
  });

  it.each<
    [
      string,
      {
        readonly transcribe?: PreparedVoiceTranscription["transcribe"];
        readonly act?: "lose the draft" | "fail to stop" | "cancel";
        readonly commits?: ReadonlyArray<string>;
      },
    ]
  >([
    ["transcription fails", { transcribe: () => Promise.reject(new Error("model failed")) }],
    ["nothing was heard", { transcribe: async () => " " }],
    ["the draft is gone", { act: "lose the draft" }],
    ["the recorder fails to stop", { act: "fail to stop", commits: ["hello new text"] }],
    ["the user cancels the recording", { act: "cancel" }],
  ])("keeps the recording when %s", async (_name, scenario) => {
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: async () => preparedTranscription(scenario.transcribe),
      }),
    });
    await harness.controller.start();
    if (scenario.act === "fail to stop") {
      harness.recorder.stop.mockRejectedValueOnce(new Error("recorder released"));
    }
    if (scenario.act === "lose the draft") harness.setDraft(null);
    if (scenario.act === "cancel") harness.controller.cancel();
    await harness.controller.stop();
    // The next recording starts only once this one has let go of the microphone.
    const next = createHarness();
    await next.controller.start();
    await next.controller.interruptRecording();

    expect(harness.kept).toEqual(["file:///voice.m4a"]);
    expect(harness.deleted).toEqual([]);
    expect(harness.commits.map((commit) => commit.text)).toEqual(scenario.commits ?? []);
  });

  it.each([
    ["at the caret the recording started at", null, "hello second try"],
    [
      "at the end of a draft edited since",
      draft({ text: "hello world, and more", revision: 2 }),
      "hello world, and more second try",
    ],
  ])("transcribes the kept recording again and adds it %s", async (_name, edited, expected) => {
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(new Error("model failed"))
      .mockResolvedValue("second try");
    const harness = createHarness({
      getTranscriber: () => ({ prepare: async () => preparedTranscription(transcribe) }),
    });
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.controller.currentState).toEqual({
      phase: "error",
      error: "Could not transcribe this recording.",
      i18nMessage: [msg("Could not transcribe this recording.")],
      errorAction: "transcribe",
      errorCode: "transcription-failed",
    });

    if (edited) harness.setDraft(edited);
    await harness.controller.retranscribe();

    expect(transcribe).toHaveBeenLastCalledWith(KEPT_URI, expect.anything());
    expect(harness.recorder.record).toHaveBeenCalledOnce();
    expect(harness.commits.map((commit) => commit.text)).toEqual([expected]);
    expect(harness.controller.currentState.phase).toBe("idle");
    expect(harness.deleted).toEqual([]);

    const next = createHarness();
    await next.controller.start();
    expect(next.controller.currentState.phase).toBe("recording");
    await next.controller.interruptRecording();
  });

  it.each(["cancel", "dispose", "ownerChanged"] as const)(
    "queues the next recording after %s until transcription and audio cleanup settle",
    async (action) => {
      const transcription = deferred<string>();
      const transcriptionEntered = deferred<AbortSignal>();
      const audioRelease = deferred<void>();
      const audioReleaseEntered = deferred<void>();
      const releaseRecording = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error("busy"))
        .mockImplementationOnce(() => {
          audioReleaseEntered.resolve(undefined);
          return audioRelease.promise;
        });
      const harness = createHarness({
        releaseRecording,
        getTranscriber: () => ({
          prepare: async () =>
            preparedTranscription((_uri, { signal }) => {
              transcriptionEntered.resolve(signal);
              return transcription.promise;
            }),
        }),
      });
      await harness.controller.start();
      const stopping = harness.controller.stop();
      const signal = await transcriptionEntered.promise;
      expect(signal.aborted).toBe(false);
      if (action === "ownerChanged") {
        harness.setDraft(draft({ ownerKey: "environment:other-thread" }));
      }
      harness.controller[action]();
      expect(signal.aborted).toBe(true);

      const prepare = vi.fn(async () => preparedTranscription());
      const next = createHarness({ getTranscriber: () => ({ prepare }) });
      const nextStart = next.controller.start();
      expect(next.controller.currentState).toEqual({
        phase: "preparing",
        error: null,
        errorAction: null,
      });
      expect(prepare).not.toHaveBeenCalled();
      expect(next.recorder.record).not.toHaveBeenCalled();

      transcription.resolve("late text");
      await audioReleaseEntered.promise;
      expect(prepare).not.toHaveBeenCalled();
      expect(next.recorder.prepareToRecordAsync).not.toHaveBeenCalled();
      audioRelease.resolve(undefined);
      await stopping;
      await nextStart;

      expect(harness.commits).toEqual([]);
      expect(harness.kept).toEqual(["file:///voice.m4a"]);
      expect(harness.deleted).toEqual([]);
      expect(harness.controller.currentState.phase).toBe("idle");

      expect(next.controller.currentState.phase).toBe("recording");
      expect(prepare).toHaveBeenCalledTimes(1);
      await next.controller.interruptRecording();
    },
  );

  it("starts streaming transcription during recording and commits only after stopping", async () => {
    const transcript = deferred<string>();
    const start = vi.fn(() => transcript.promise);
    const transcribe = vi.fn(async () => "replayed audio");
    const harness = createHarness({
      keepRecording: undefined,
      getTranscriber: () => ({
        prepare: async () => ({ locale: "en-US", start, transcribe }),
      }),
    });
    await harness.controller.start();
    expect(start).toHaveBeenCalledWith("file:///voice.m4a", {
      signal: expect.any(AbortSignal),
    });
    expect(harness.controller.currentState.phase).toBe("recording");
    expect(harness.commits).toEqual([]);

    const stopping = harness.controller.stop();
    transcript.resolve("opening middle and final words");
    await stopping;
    expect(harness.commits[0]?.text).toBe("hello opening middle and final words");
    expect(transcribe).not.toHaveBeenCalled();
    expect(harness.deleted).toEqual(["file:///voice.m4a"]);
  });

  it("waits for canceled live inference before deleting its recording or starting again", async () => {
    const transcript = deferred<string>();
    const released = deferred<void>();
    let signal: AbortSignal | undefined;
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: async () => ({
          ...preparedTranscription(),
          start: (_uri: string, options: { signal: AbortSignal }) => {
            signal = options.signal;
            return transcript.promise;
          },
        }),
      }),
      keepRecording: undefined,
      deleteRecording: () => released.resolve(undefined),
    });
    await harness.controller.start();
    expect(signal).toBeDefined();
    harness.controller.cancel();
    expect(signal?.aborted).toBe(true);
    const next = createHarness();
    const nextStart = next.controller.start();
    expect(next.recorder.record).not.toHaveBeenCalled();

    transcript.resolve("discard this");
    await released.promise;
    await nextStart;
    expect(harness.commits).toEqual([]);
    expect(next.controller.currentState.phase).toBe("recording");
    await next.controller.interruptRecording();
  });

  it("stops recording after a live inference failure and preserves the draft for retry", async () => {
    const transcript = deferred<string>();
    const released = deferred<void>();
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: async () => ({ ...preparedTranscription(), start: () => transcript.promise }),
      }),
      keepRecording: undefined,
      deleteRecording: () => released.resolve(undefined),
    });
    await harness.controller.start();
    transcript.reject(
      new VoiceTranscriptionError({
        code: "transcription-failed",
        message: "Speech quota reached.",
      }),
    );
    await released.promise;
    expect(harness.controller.currentState).toMatchObject({
      phase: "error",
      error: "Speech quota reached.",
      errorAction: "retry",
    });
    expect(harness.recorder.stop).toHaveBeenCalled();
    expect(harness.commits).toEqual([]);
    const next = createHarness();
    await next.controller.start();
    expect(next.controller.currentState.phase).toBe("recording");
    await next.controller.interruptRecording();
  });

  it("keeps the recording after a live inference failure so it can be transcribed again", async () => {
    const transcript = deferred<string>();
    const kept = deferred<void>();
    const transcribe = vi.fn(async () => "recovered words");
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: async () => ({
          ...preparedTranscription(transcribe),
          start: () => transcript.promise,
        }),
      }),
      keepRecording: (uri) => {
        kept.resolve(undefined);
        return uri === "file:///voice.m4a" ? KEPT_URI : uri;
      },
    });
    await harness.controller.start();
    transcript.reject(
      new VoiceTranscriptionError({
        code: "transcription-failed",
        message: "Speech quota reached.",
      }),
    );
    await kept.promise;
    expect(harness.controller.currentState).toMatchObject({
      phase: "error",
      errorAction: "transcribe",
    });
    expect(harness.deleted).toEqual([]);

    await harness.controller.retranscribe();
    expect(transcribe).toHaveBeenCalledWith(KEPT_URI, { signal: expect.any(AbortSignal) });
    expect(harness.commits[0]?.text).toBe("hello recovered words");
  });

  it("keeps a late transcript for retry after the draft owner changes", async () => {
    const transcription = deferred<string>();
    const transcriptionEntered = deferred<void>();
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockImplementationOnce(() => {
        transcriptionEntered.resolve(undefined);
        return transcription.promise;
      })
      .mockResolvedValue("unused");
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: async () => preparedTranscription(transcribe),
      }),
    });
    await harness.controller.start();
    const stopping = harness.controller.stop();
    await transcriptionEntered.promise;
    harness.setDraft(draft({ ownerKey: "environment:other-thread" }));
    transcription.resolve("late text");
    await stopping;

    expect(harness.commits).toEqual([]);
    expect(harness.controller.currentState.error).toContain("draft changed");
    expect(harness.deleted).toEqual([]);

    harness.setDraft(null);
    await harness.controller.start();
    expect(harness.controller.currentState).toMatchObject({
      errorCode: "draft-unavailable",
      hasRetainedRetry: true,
    });

    harness.setDraft(draft());
    await harness.controller.start();
    expect(harness.recorder.record).toHaveBeenCalledOnce();
    expect(transcribe).toHaveBeenCalledOnce();
    expect(harness.commits).toEqual([
      { text: "hello late text", selection: { start: 15, end: 15 } },
    ]);
    expect(harness.deleted).toEqual(["file:///voice.m4a"]);
  });

  it("queues the next recording until canceled preparation settles", async () => {
    const preparation = deferred<PreparedVoiceTranscription>();
    const preparationEntered = deferred<AbortSignal>();
    const first = createHarness({
      getTranscriber: () => ({
        prepare: ({ signal }) => {
          preparationEntered.resolve(signal);
          return preparation.promise;
        },
      }),
    });
    const firstStart = first.controller.start();
    const signal = await preparationEntered.promise;
    first.controller.cancel();
    expect(signal.aborted).toBe(true);

    const next = createHarness();
    const nextStart = next.controller.start();
    expect(next.controller.currentState.phase).toBe("preparing");
    expect(next.recorder.prepareToRecordAsync).not.toHaveBeenCalled();

    preparation.resolve(preparedTranscription());
    await firstStart;
    expect(first.recorder.record).not.toHaveBeenCalled();
    await nextStart;
    expect(next.controller.currentState.phase).toBe("recording");
    await next.controller.interruptRecording();
  });

  it("still rejects a second start while the first recording is active", async () => {
    const first = createHarness();
    await first.controller.start();
    const next = createHarness();
    await next.controller.start();
    expect(next.controller.currentState.error).toContain("already active");
    expect(next.recorder.record).not.toHaveBeenCalled();
    await first.controller.interruptRecording();
  });

  it("does not start a canceled waiter or let it release another recording", async () => {
    const preparation = deferred<PreparedVoiceTranscription>();
    const preparationEntered = deferred<void>();
    const first = createHarness({
      getTranscriber: () => ({
        prepare: () => {
          preparationEntered.resolve(undefined);
          return preparation.promise;
        },
      }),
    });
    const firstStart = first.controller.start();
    await preparationEntered.promise;
    first.controller.dispose();

    const next = createHarness();
    const canceledStart = next.controller.start();
    next.controller.cancel();
    const nextStart = next.controller.start();
    preparation.resolve(preparedTranscription());
    await Promise.all([firstStart, canceledStart, nextStart]);

    expect(next.recorder.record).toHaveBeenCalledTimes(1);
    expect(next.deleted).toEqual([]);
    const blocked = createHarness();
    await blocked.controller.start();
    expect(blocked.controller.currentState.error).toContain("already active");
    await next.controller.interruptRecording();
  });

  it("releases an abandoned recording even if its native recorder was already disposed", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.recorder.stop.mockRejectedValueOnce(new Error("recorder released"));
    Object.defineProperty(harness.recorder, "uri", {
      get() {
        throw new Error("recorder released");
      },
    });

    await expect(harness.controller.interruptRecording()).resolves.toBeUndefined();
    expect(harness.kept).toEqual(["file:///voice.m4a"]);
    const next = createHarness();
    await next.controller.start();
    expect(next.controller.currentState.phase).toBe("recording");
    await next.controller.interruptRecording();
  });

  it("keeps the new abort controller when restarting the same composer after cancellation", async () => {
    const transcription = deferred<string>();
    const transcriptionEntered = deferred<void>();
    const prepare = vi
      .fn<VoiceTranscriber["prepare"]>()
      .mockResolvedValueOnce(
        preparedTranscription(() => {
          transcriptionEntered.resolve(undefined);
          return transcription.promise;
        }),
      )
      .mockResolvedValue(preparedTranscription());
    const harness = createHarness({ getTranscriber: () => ({ prepare }) });
    await harness.controller.start();
    const stopping = harness.controller.stop();
    await transcriptionEntered.promise;
    harness.controller.cancel();
    const restarting = harness.controller.start();
    transcription.resolve("late text");
    await Promise.all([stopping, restarting]);
    await harness.controller.stop();

    expect(harness.commits).toEqual([
      { text: "hello new text", selection: { start: 14, end: 14 } },
    ]);
    expect(harness.controller.currentState.phase).toBe("idle");
  });

  it("does not start the microphone for an owner that changed during preparation", async () => {
    const preparation = deferred<PreparedVoiceTranscription>();
    const preparationEntered = deferred<void>();
    const harness = createHarness({
      getTranscriber: () => ({
        prepare: () => {
          preparationEntered.resolve(undefined);
          return preparation.promise;
        },
      }),
    });
    const starting = harness.controller.start();
    await preparationEntered.promise;
    harness.setDraft(draft({ ownerKey: "environment:other-thread", text: "other draft" }));
    preparation.resolve(preparedTranscription());
    await starting;

    expect(harness.recorder.record).not.toHaveBeenCalled();
    expect(harness.controller.currentState.error).toContain("no longer available");
  });

  it.each([
    [
      "a recorder error",
      "Voice recording stopped early. The words it captured were added.",
      (controller: VoiceInputController) =>
        controller.handleRecorderStatus({
          isFinished: true,
          hasError: true,
          error: "Audio route changed",
          url: null,
        }),
    ],
    [
      "the background",
      "Voice recording stopped early. The words it captured were added.",
      (controller: VoiceInputController) => controller.appMovedToBackground(),
    ],
  ])(
    "adds the words captured before %s stopped the recording",
    async (_name, notice, interrupt) => {
      const transcribe = vi.fn(async () => "captured words");
      const harness = createHarness({
        getTranscriber: () => ({ prepare: async () => preparedTranscription(transcribe) }),
      });
      await harness.controller.start();
      // A media-services reset points the recorder at a new, empty file.
      harness.recorder.uri = "file:///reset-empty.m4a";
      await interrupt(harness.controller);

      expect(harness.kept).toEqual(["file:///voice.m4a"]);
      expect(transcribe).toHaveBeenCalledWith(KEPT_URI, expect.anything());
      expect(harness.commits).toEqual([
        { text: "hello captured words", selection: { start: 20, end: 20 } },
      ]);
      // No retry is offered: a new recording would go in at the caret this one started at.
      expect(harness.controller.currentState).toEqual({
        phase: "error",
        error: notice,
        i18nMessage: [notice],
        errorAction: null,
      });
      expect(harness.deleted).toEqual(["file:///reset-empty.m4a"]);
    },
  );

  it.each([
    ["nothing was said", async () => "  "],
    [
      "the audio cannot be read",
      async (): Promise<string> => {
        throw new Error("unreadable");
      },
    ],
  ])("reports the interruption when %s before it", async (_name, transcribe) => {
    const harness = createHarness({
      getTranscriber: () => ({ prepare: async () => preparedTranscription(transcribe) }),
    });
    await harness.controller.start();
    harness.recorder.stop.mockRejectedValueOnce(new Error("recorder released"));
    await harness.controller.handleRecorderStatus({
      isFinished: true,
      hasError: true,
      error: "Audio route changed",
      url: null,
    });

    expect(harness.commits).toEqual([]);
    expect(harness.controller.currentState.error).toBe("Audio route changed");
    expect(harness.kept).toEqual(["file:///voice.m4a"]);
  });
});
