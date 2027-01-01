# Messages and context

## Attach files

Drag, paste or pick up to 100 files. Mobile also accepts shares from other apps. Uploads start immediately on the thread's machine. Wait for them to finish before sending or reloading.

- Images allow 10 MiB each and 80 MiB total. Other files allow 50 MiB each, up to 2 GiB on web and desktop for local or direct LAN/Tailscale connections. Provider limits still apply. Most agents get a video path. [Antigravity](./providers-antigravity.md#skills-and-attachments) can send video to Gemini.
- On local desktop, **Folder…** gives the agent a path without uploading.
- When answering an agent's **question**, choose **Attach files**, paste an image or tap the mobile attachment button. Only custom answers support files. The 100-file limit covers the entire set of answers. The agent gets saved paths.
- Messages allow 120,000 characters. Pastes of 32 KiB or more become files. `Cmd/Ctrl+Shift+V` pastes inline and **skips [secret detection](./secrets.md)**.

Open a file chip to preview. **Unlock** uses the password on your device. Save a copy before the host file moves or disappears. Right-click media or long-press on mobile for save options. Pause a video for **Copy video frame**.

## Reference work

- Select reply or plan text and choose **Cite**. Select the quote to add a comment. Change live formatting in **Settings → Chat → Rich text composer**.
- Type `@` for a thread, project path or model. A mention leaves the workspace and model unchanged. Agents read referenced threads on demand. Dragging a thread from an unlinked environment attaches a transcript instead.
- On web and desktop, type `#` and a PR number or search term.

## Send while the agent is working

Choose **Settings → Chat → Follow-up behavior → Queue** for the next turn or **Steer** to change the current one where supported. For the opposite action, press `Cmd/Ctrl+Enter` (add Shift if that's your send shortcut) or long-press Send on mobile.

Find queued messages below the conversation or above the mobile composer. **Edit** preserves your draft. **Remove** cancels. **Send now** steers immediately, except for slash commands that must wait. On web and desktop, `Option/Alt+Up` at the start of the draft edits the newest queued message.

After a stop or restart, choose **Resume** in an empty composer to release paused messages. Mobile queues offline and resumes uploads on reconnect.

## Prompt stash

On web and desktop, `Cmd/Ctrl+S` stashes a draft after uploads finish. Press it in an empty composer to restore. Uploaded files require the original environment and expire after 24 hours. Choose **Attach again** if needed. Use Up and Down in an empty composer to recall sent prompts.

## Edit an earlier prompt

Choose **Edit from here** on web or desktop. **Revert and keep changes** rewinds the conversation and preserves files. **Revert files too** restores the checkpoint, **discarding your own later edits**. It requires an unshared worktree. Rewind needs provider support and can't undo external actions.

## Commands and skills

Type `/` for commands or `$` for [skills](./tools.md). Use `:skill-name` to insert editable local instructions. Start provider commands at the beginning of a message.

- `/compact` reduces context where supported. `/clear` starts a new session with earlier messages still visible.
- `/fork` starts another thread through the last completed reply. Use [side chats](./thread-sidebar.md#side-chats) for a quick question.
- If a tool change hasn't applied, run **Restart agent session** from the command palette.

## Goals

With Codex, Claude, Grok Build, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex, Grok Build, and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Custom models and defaults

Choose a default in **Settings → Threads** on web or desktop. A project's available default takes priority over the environment's. Without either, PseudoCode tries your last selection. Add unlisted models in the provider’s **Models** section under **Settings → Providers** except for Antigravity.

Use Tab or Right Arrow to accept a suggested prompt (space on mobile) or Escape to dismiss. Suggestions use your plan. Disable **Settings → Threads → Suggest next prompt** to stop requests.

## Switch providers

When switching providers or resuming a fork without native history, repeat essential constraints and reattach files. The new session gets selected history, prioritizing the original request and recent turns. It can retrieve older messages. Attachments and reasoning traces don't transfer. Set `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` on the server to change the initial allowance (default 16,000 tokens, range 1,024–64,000).

## Activity log

Expand a step to inspect commands and output or **Open diff**. Under **Settings → Chat → Tool calls in chat** (**Appearance** on mobile), hide successful calls or select **Zen** to hide intermediate messages too. Approvals, questions and errors remain visible.

On web and desktop, **Settings → Chat → Screen reader announcements** reads progress. **Screen reader window title** exposes thread and project names on shared screens.

## Read replies aloud

In **Settings → Voice → Read aloud**, choose a device voice, download a model on the environment or select a paid provider. Cloud voices send reply text through your environment to that provider. Check local model licenses before commercial use. Choose **Read aloud** beside a reply to start or stop, or select text → **Read from here**. For dictation see [Voice input](./voice-input.md).

## Voice input

Dictate into the composer with the microphone button or `mod+shift+d` (web and desktop). Audio stays on-device or goes only to an environment/provider you explicitly choose in **Settings → Voice**. See [Voice input](./voice-input.md) for setup, mobile dictation, and microphone priority.

### Dictation models on iPhone and iPad

**Settings → Voice → Model** chooses what transcribes your recordings. **Apple** is built
into iOS 26 and later and needs no download. **Fast**, **Balanced** and **Most accurate** are
Parakeet models you download once (about 240 MB, 490 MB and 640 MB). They run on the device and
work offline. Fast is English only; the other two cover 25 European languages. A model that needs
more memory than the device has cannot be downloaded, and you can delete a model on the same page.

A model needs time to get ready the first time it is used after a download or an app update.
Apple's transcription takes a recording made in that time where it is available, and also any
recording a model fails on. **Settings → Voice** shows what the last dictation ran on. On a device without
Apple's transcription, the microphone button works once a model is downloaded.

When a dictation came out empty, cut short or wrong, open **Settings → Voice → Model** and
tap it under **Recent recordings**. It runs through the model in use, without the voice filter,
and the text is shown for you to copy.

### Only my voice

**Settings → Voice → Only my voice** removes other people's speech from a recording before it
is transcribed. Download the voice filter (about 21 MB), then record 3 short samples of your voice.
It works with a downloaded model, not with Apple, and adds a short wait after each recording.

The filter removes a voice that is not yours and is quieter than you, further from the phone. A
voice as loud as yours stays, so that your own words are never the ones removed. When the filter
does not recognise your voice in a recording, it removes nothing. People talking over you cannot be
separated from you. Your voice profile stays on the device; record it again or
delete it on the same page.

### Corrections

PseudoCode learns from the words you fix. When you correct a dictated word and then send the
message, the fix is noted. A name or a technical term fixed twice within a week becomes a
replacement, applied to every later dictation. Fixes to everyday words are listed under
**Settings → Voice → Corrections** for you to accept or turn down.

Add your own replacements on that page, delete any of them, or turn learning off. **Remove ums and
uhs** in **Settings → Voice** drops English filler words from transcripts.

## Context and cost

The composer shows a small ring beside the send button once the provider reports token usage,
which today means Claude and Codex threads. Next to the ring is the share of the context window in
use, and the running cost of the thread once one is known. Open it for the exact token counts and
the full window size; on mobile, tap it.

The cost is API-equivalent, the same figure the Usage page reports. It is what these tokens would
cost at list prices, not what you were charged: a subscription plan bills separately. Claude
reports its own per-turn cost, so those threads show the provider's own number. Codex threads are
priced from token counts, and a model with no published rate shows no cost rather than a guess.
