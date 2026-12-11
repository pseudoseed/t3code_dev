import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PreparedVoiceTranscription } from "@t3tools/client-runtime/voice-input";
import { Atom, AtomRegistry } from "effect/reactivity";
import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import {
  acquireAudioSession,
  activateAudioSession,
  isAudioSessionOwner,
  releaseAudioSession,
} from "../../lib/audioSession";

const audio = vi.hoisted(() => ({
  setMode: vi.fn(async (_mode: unknown) => {}),
  setActive: vi.fn(async (_active: boolean) => {}),
}));
vi.mock("expo-audio", () => ({
  AudioModule: {},
  setAudioModeAsync: audio.setMode,
  setIsAudioActiveAsync: audio.setActive,
}));

import {
  createVoiceInputTarget,
  VoiceInputSession,
  type VoiceInputSessionDependencies,
  type VoiceRecordingSample,
} from "./voiceInputSession";

function createSession(
  overrides?: Partial<
    Pick<
      VoiceInputSessionDependencies,
      "configureRecording" | "releaseRecording" | "sampleRecording"
    >
  >,
) {
  const releaseKeepAwake = vi.fn();
  const keepAwake = vi.fn(() => releaseKeepAwake);
  const publishAudioLevels = vi.fn();
  const recorder = {
    uri: "file:///voice.m4a",
    prepareToRecordAsync: vi.fn(async () => {}),
    record: vi.fn(),
    stop: vi.fn(async () => {}),
  };
  const prepare = vi.fn(async (): Promise<PreparedVoiceTranscription> => ({
    locale: "en-US",
    transcribe: async () => "spoken text",
  }));
  const session = new VoiceInputSession({
    recorder,
    getTranscriber: () => ({ prepare }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: vi.fn(async () => {}),
    deleteRecording: vi.fn(),
    keepRecording: (uri) => uri,
    sampleRecording: () => null,
    publishAudioLevels,
    keepAwake,
    ...overrides,
  });
  return { session, recorder, prepare, keepAwake, releaseKeepAwake, publishAudioLevels };
}

describe("global voice input", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it.each(["complete"])(
    "protects recording from inline playback and releases its session after %s",
    async (outcome) => {
      const pause = vi.fn();
      const playback = acquireAudioSession("playback", pause);
      await activateAudioSession(playback);
      let recording!: ReturnType<typeof acquireAudioSession>;
      const { session, recorder } = createSession({
        configureRecording: async () => {
          recording = acquireAudioSession("recording");
          try {
            await activateAudioSession(recording, { allowBluetoothRecording: false });
          } catch (error) {
            await releaseAudioSession(recording);
            throw error;
          }
        },
        releaseRecording: () => releaseAudioSession(recording),
      });
      if (outcome === "activation failure") {
        audio.setActive.mockRejectedValueOnce(new Error("Audio activation failed"));
      }
      await session.start(createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }));
      expect(audio.setMode).toHaveBeenCalledWith(
        expect.objectContaining({ allowsRecording: true, allowBluetoothRecording: false }),
      );
      expect(pause).toHaveBeenCalledOnce();
      expect(isAudioSessionOwner(playback)).toBe(false);
      if (outcome === "complete") {
        expect(recorder.record).toHaveBeenCalledOnce();
        expect(session.controller.currentState.phase).toBe("recording");
        audio.setMode.mockClear();
        audio.setActive.mockClear();
        await releaseAudioSession(playback);
        const blockedPlayback = acquireAudioSession("playback");
        expect(await activateAudioSession(blockedPlayback)).toBe(false);
        await releaseAudioSession(blockedPlayback);
        expect(audio.setMode).not.toHaveBeenCalled();
        expect(audio.setActive).not.toHaveBeenCalled();
        expect(isAudioSessionOwner(recording)).toBe(true);
        await session.controller.stop();
      } else {
        expect(recorder.record).not.toHaveBeenCalled();
        expect(session.controller.currentState.phase).toBe("error");
      }
      expect(audio.setActive).toHaveBeenLastCalledWith(false);
      expect(isAudioSessionOwner(recording)).toBe(false);
      const replay = acquireAudioSession("playback");
      expect(await activateAudioSession(replay)).toBe(true);
      expect(audio.setMode).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ allowBluetoothRecording: false }),
      );
      expect(audio.setActive).toHaveBeenLastCalledWith(true);
      await releaseAudioSession(replay);
      vi.clearAllMocks();
    },
  );

  it.each([{ selection: { start: 6, end: 6 }, expected: "hello spoken text world", cursor: 18 }])(
    "keeps the starting selection $selection after navigation",
    async ({ selection, expected, cursor }) => {
      const { session } = createSession();
      const commit = vi.fn();
      await session.start(createVoiceInputTarget("first", () => "hello world", commit, selection));
      await session.start(
        createVoiceInputTarget("second", () => "other prompt", vi.fn(), { start: 12, end: 12 }),
      );
      await session.controller.stop();
      expect(commit).toHaveBeenCalledWith(expected, {
        start: cursor,
        end: cursor,
      });
    },
  );

  it("appends to the starting draft after its screen leaves and another draft opens", async () => {
    const { session, recorder } = createSession();
    const drafts = new Map([
      ["first", "original prompt"],
      ["second", "other prompt"],
    ]);
    let visibleDraft = "first";
    const targetKey = visibleDraft;
    await session.start(
      createVoiceInputTarget(
        targetKey,
        () => drafts.get(targetKey) ?? null,
        (text) => drafts.set(targetKey, text),
        { start: 15, end: 15 },
      ),
    );
    visibleDraft = "second";
    expect(session.controller.currentState.phase).toBe("recording");
    expect(session.getSnapshot().draftHadText).toBe(true);
    expect(recorder.stop).not.toHaveBeenCalled();
    await session.controller.stop();

    expect(drafts.get("first")).toBe("original prompt spoken text");
    expect(session.getSnapshot().draftHadText).toBe(true);
    expect(drafts.get(visibleDraft)).toBe("other prompt");
    expect(session.controller.currentState.phase).toBe("idle");

    await session.start(createVoiceInputTarget("second", () => " ", vi.fn(), { start: 1, end: 1 }));
    expect(session.getSnapshot().draftHadText).toBe(false);
    session.cancel("second");
  });

  it("adds the words after an edit made to the draft during the recording", async () => {
    const { session } = createSession();
    let text = "first";
    const commit = vi.fn();
    await session.start(createVoiceInputTarget("first", () => text, commit, { start: 0, end: 0 }));
    text = "edited prompt";
    await session.controller.stop();
    expect(commit).toHaveBeenCalledWith("edited prompt spoken text", { start: 25, end: 25 });
  });

  it("does not write to a draft that was removed during the recording", async () => {
    const { session } = createSession();
    let text: string | null = "first";
    const commit = vi.fn();
    await session.start(createVoiceInputTarget("first", () => text, commit, { start: 5, end: 5 }));
    text = null;
    await session.controller.stop();
    expect(commit).not.toHaveBeenCalled();
    expect(session.controller.currentState.error).toContain("draft is gone");
  });

  it("retries a failed transcription from the recording, without recording again", async () => {
    const { session, recorder, prepare } = createSession();
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(new Error("model failed"))
      .mockResolvedValue("spoken text");
    prepare.mockResolvedValue({ locale: "en-US", transcribe });
    const commit = vi.fn();
    await session.start(
      createVoiceInputTarget("first", () => "first", commit, { start: 5, end: 5 }),
    );
    await session.controller.stop();
    expect(session.getSnapshot().state.errorAction).toBe("transcribe");

    await session.retry();

    expect(recorder.record).toHaveBeenCalledOnce();
    expect(commit).toHaveBeenCalledWith("first spoken text", { start: 17, end: 17 });
    expect(session.getSnapshot().state.phase).toBe("idle");
  });

  it("finishes the original draft at the recording limit while it is off screen", async () => {
    const { session, recorder } = createSession();
    const commit = vi.fn();
    await session.start(
      createVoiceInputTarget("first", () => "first", commit, { start: 5, end: 5 }),
    );
    await session.controller.handleRecorderStatus({
      isFinished: true,
      hasError: false,
      error: null,
      url: recorder.uri,
    });
    expect(commit).toHaveBeenCalledWith("first spoken text", { start: 17, end: 17 });
    expect(session.controller.currentState).toEqual({
      phase: "error",
      error: "Voice recording reached the 5 minute limit. The words up to it were added.",
      errorAction: null,
    });
  });

  it("adds the transcript at the end when its off-screen draft changed and changed back", async () => {
    const registry = AtomRegistry.make();
    const draft = Atom.make("hello world");
    const unsubscribe = vi.fn();
    const { session } = createSession();
    const commit = vi.fn();
    const target = createVoiceInputTarget(
      "first",
      () => registry.get(draft),
      commit,
      { start: 6, end: 6 },
      (onChange) => {
        const stop = registry.subscribe(draft, onChange);
        return () => {
          stop();
          unsubscribe();
        };
      },
    );
    await session.start(target);
    registry.set(draft, "changed");
    registry.set(draft, "hello world");
    await session.controller.stop();
    expect(commit).toHaveBeenCalledWith("hello world spoken text", { start: 23, end: 23 });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    registry.dispose();
  });

  it.each(["spoken", "silent", "cancelled", "left"] as const)(
    "sends a dictated draft only once the transcript lands (%s)",
    async (outcome) => {
      const { session, prepare } = createSession();
      let finishTranscript!: (text: string) => void;
      const transcribing = new Promise<void>((started) =>
        prepare.mockResolvedValueOnce({
          locale: "en-US",
          transcribe: () =>
            new Promise<string>((resolve) => {
              finishTranscript = resolve;
              started();
            }),
        }),
      );
      let draft = "hello";
      const sentDrafts: string[] = [];
      await session.start(
        createVoiceInputTarget(
          "first",
          () => draft,
          (text) => (draft = text),
          {
            start: 5,
            end: 5,
          },
        ),
      );
      expect(session.queueSend("other", () => sentDrafts.push(draft))).toBe(false);
      expect(session.queueSend("first", () => sentDrafts.push(draft))).toBe(true);
      expect(session.getSnapshot().pendingSendOwnerKey).toBe("first");
      await transcribing;
      const settled = new Promise<void>((resolve) =>
        session.subscribe(() => {
          if (!["transcribing", "post-processing"].includes(session.getSnapshot().state.phase)) {
            resolve();
          }
        }),
      );
      if (outcome === "cancelled") session.cancel("first");
      // Leaving the draft's screen drops the queued send but keeps the transcript.
      if (outcome === "left") session.setOwnerFocused("first", false);
      finishTranscript(outcome === "silent" ? "" : "spoken text");
      await settled;

      const transcribed = outcome === "spoken" || outcome === "left";
      expect(sentDrafts).toEqual(outcome === "spoken" ? ["hello spoken text"] : []);
      expect(draft).toBe(transcribed ? "hello spoken text" : "hello");
      expect(session.getSnapshot().pendingSendOwnerKey).toBeNull();
    },
  );

  it("holds the screen awake and meters only while recording", async () => {
    vi.useFakeTimers();
    try {
      let sample: VoiceRecordingSample = { durationMillis: 0, metering: -100 };
      const { session, keepAwake, releaseKeepAwake, publishAudioLevels } = createSession({
        sampleRecording: () => sample,
      });
      const snapshots: number[] = [];
      session.subscribe(() => snapshots.push(session.getSnapshot().elapsedSeconds));

      await session.start(
        createVoiceInputTarget("first", () => "first", vi.fn(), { start: 5, end: 5 }),
      );
      expect(session.getSnapshot().state.phase).toBe("recording");
      expect(keepAwake).toHaveBeenCalledTimes(1);
      // Silence on a silent history publishes nothing.
      expect(publishAudioLevels).not.toHaveBeenCalled();

      sample = { durationMillis: 2_400, metering: 0 };
      vi.advanceTimersByTime(80);
      expect(session.getSnapshot().elapsedSeconds).toBe(2);
      expect(publishAudioLevels).toHaveBeenLastCalledWith(expect.arrayContaining([1]));

      await session.controller.stop();
      expect(releaseKeepAwake).toHaveBeenCalledTimes(1);
      const publishedLevels = publishAudioLevels.mock.calls.length;
      const publishedSnapshots = snapshots.length;
      vi.advanceTimersByTime(800);
      expect(publishAudioLevels).toHaveBeenCalledTimes(publishedLevels);
      expect(snapshots).toHaveLength(publishedSnapshots);
      // The finished recording's time stays readable until the next one starts.
      expect(session.getSnapshot().elapsedSeconds).toBe(2);

      sample = { durationMillis: 0, metering: -100 };
      await session.start(
        createVoiceInputTarget("first", () => "first", vi.fn(), { start: 5, end: 5 }),
      );
      expect(session.getSnapshot().elapsedSeconds).toBe(0);
      expect(publishAudioLevels).toHaveBeenLastCalledWith(expect.not.arrayContaining([1]));
      expect(keepAwake).toHaveBeenCalledTimes(2);
      session.dispose();
      expect(releaseKeepAwake).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([3_000, 299_950])(
    "finishes with the captured audio when the recorder stops on its own after %i ms",
    async (durationMillis) => {
      vi.useFakeTimers();
      try {
        let sample: VoiceRecordingSample | null = null;
        const { session, recorder } = createSession({ sampleRecording: () => sample });
        const commit = vi.fn();
        const interrupt = vi.spyOn(session.controller, "interruptRecording");

        await session.start(
          createVoiceInputTarget("first", () => "first", commit, { start: 5, end: 5 }),
        );
        // Not capturing yet is not a recorder that stopped.
        vi.advanceTimersByTime(80);
        expect(interrupt).not.toHaveBeenCalled();

        sample = { durationMillis, metering: -20 };
        vi.advanceTimersByTime(80);
        // iOS pauses the recorder for a call or Siri without reporting it.
        sample = null;
        vi.advanceTimersByTime(80);
        expect(interrupt).toHaveBeenCalledOnce();
        await interrupt.mock.results[0]!.value;

        expect(recorder.stop).toHaveBeenCalled();
        expect(commit).toHaveBeenCalledWith("first spoken text", { start: 17, end: 17 });
        expect(session.controller.currentState.error).toContain("stopped early");
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("submit while dictating stops the recording and sends once its words are in the draft", async () => {
    const { session, recorder } = createSession();
    const stop = vi.spyOn(session.controller, "stop");
    let draft = "typed";
    const sent: string[] = [];
    await session.start(
      createVoiceInputTarget(
        "question",
        () => draft,
        (text) => (draft = text),
        {
          start: 5,
          end: 5,
        },
      ),
    );

    expect(session.queueSend("question", () => sent.push(draft))).toBe(true);
    expect(session.queueSend("question", () => sent.push("again"))).toBe(false);
    expect(sent).toEqual([]);
    await stop.mock.results[0]!.value;

    expect(recorder.stop).toHaveBeenCalledOnce();
    expect(sent).toEqual(["typed spoken text"]);
    expect(session.controller.currentState.phase).toBe("idle");
  });

  it.each(["cancel", "no speech"] as const)(
    "a queued submit is dropped after %s",
    async (outcome) => {
      const { session, prepare } = createSession();
      if (outcome === "no speech") {
        prepare.mockResolvedValueOnce({ locale: "en-US", transcribe: async () => "" });
      }
      const stop = vi.spyOn(session.controller, "stop");
      const submit = vi.fn();
      await session.start(
        createVoiceInputTarget("question", () => "", vi.fn(), { start: 0, end: 0 }),
      );
      expect(session.queueSend("other", submit)).toBe(false);

      expect(session.queueSend("question", submit)).toBe(true);
      if (outcome === "cancel") session.controller.cancel();
      await stop.mock.results[0]!.value;

      expect(submit).not.toHaveBeenCalled();
    },
  );
});
