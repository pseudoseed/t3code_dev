// Agent access to USB phones (alpha, PseudoCode only). A phone has no agent-device command:
// agents look and act through the phone bridge, which holds them to the owner's gates.
import {
  type DeviceSummary,
  type DeviceToolStep,
  type DeviceToolStepsResult,
  DeviceToolUnavailableError,
} from "@t3tools/contracts";
import type { PhoneStep } from "@t3tools/phone-bridge";
import * as Effect from "effect/Effect";

import { phoneControls } from "../../../device/PhoneDeviceHost.ts";

const OFF = "USB phones are switched off. Ask the user to turn them on in Settings > Labs.";

const png = (look: {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
}) => ({
  mimeType: "image/png" as const,
  data: Buffer.from(look.png).toString("base64"),
  width: look.width,
  height: look.height,
});

/** What device_open tells an agent about a phone, in place of an agent-device command. */
export const phoneQuickStart = (device: DeviceSummary) =>
  [
    `The user is watching ${device.name} (${device.version}), a real phone on USB, in the Device panel.`,
    "It has no agent-device command. Use two tools:",
    "  device_screenshot  # a picture of the screen, half the phone's size",
    "  device_steps       # taps, swipes, typing and button presses, with a picture back",
    "Positions are pixels of the last picture you were given.",
    "Plan several steps per device_steps call when you know what each tap leads to: the phone runs them in about a second each and checks the screen after every one. It stops at the first step that does not change the screen and shows you why, so never assume a step worked without the picture.",
    "The phone's owner decides what you may do. If a call says agents are not allowed, are stopped, or that a person is using the phone, tell the user; do not retry in a loop.",
    "This is someone's own phone with their accounts and data. Do only what the task needs, and ask before anything that sends, buys, deletes or changes settings.",
    "A permission prompt is the owner's to answer unless they told you how: choose the option that saves nothing, such as Allow Once, or ask.",
  ].join("\n");

export const phoneScreenshot = Effect.fn("phoneHandlers.screenshot")(function* (udid: string) {
  const control = phoneControls.current;
  if (!control) return yield* new DeviceToolUnavailableError({ reason: OFF });
  const look = yield* control.look(udid);
  if (!look.ok) return yield* new DeviceToolUnavailableError({ reason: look.reason });
  return png(look);
});

const needs = (step: DeviceToolStep, index: number, what: string) =>
  new DeviceToolUnavailableError({ reason: `Step ${index + 1} (${step.do}) needs ${what}.` });

const toPhoneStep = Effect.fn("phoneHandlers.toPhoneStep")(function* (
  step: DeviceToolStep,
  index: number,
) {
  const expect = step.expect === undefined ? {} : { expect: step.expect };
  if (step.do === "tap") {
    if (step.x === undefined || step.y === undefined) return yield* needs(step, index, "x and y");
    return { do: "tap", x: step.x, y: step.y, ...expect } satisfies PhoneStep;
  }
  if (step.do === "swipe") {
    if (
      step.x === undefined ||
      step.y === undefined ||
      step.toX === undefined ||
      step.toY === undefined
    )
      return yield* needs(step, index, "x, y, toX and toY");
    return {
      do: "swipe",
      x: step.x,
      y: step.y,
      toX: step.toX,
      toY: step.toY,
      ...(step.ms === undefined ? {} : { ms: step.ms }),
      ...expect,
    } satisfies PhoneStep;
  }
  if (step.do === "press") {
    if (step.button === undefined) return yield* needs(step, index, "button");
    return { do: "press", button: step.button, ...expect } satisfies PhoneStep;
  }
  if (step.do === "type") {
    if (!step.text) return yield* needs(step, index, "text");
    return { do: "type", text: step.text, ...expect } satisfies PhoneStep;
  }
  return { do: "wait" } satisfies PhoneStep;
});

export const phoneSteps = Effect.fn("phoneHandlers.steps")(function* (
  device: DeviceSummary,
  steps: ReadonlyArray<DeviceToolStep>,
) {
  const control = phoneControls.current;
  if (!control) return yield* new DeviceToolUnavailableError({ reason: OFF });
  const phoneSteps = yield* Effect.forEach(steps, toPhoneStep);
  const result = yield* control.steps(device.id, phoneSteps);
  if (!result.look.ok) {
    const done = result.outcomes.length;
    return yield* new DeviceToolUnavailableError({
      reason: [
        result.stopped ? `Stopped at step ${result.stopped.step}: ${result.stopped.reason}` : "",
        done > 0 ? `${done} of ${steps.length} steps ran before that.` : "",
        result.look.reason,
      ]
        .filter(Boolean)
        .join(" "),
    });
  }
  return {
    device,
    steps: result.outcomes.map((outcome) => ({ ...outcome, ms: Math.round(outcome.ms) })),
    ...(result.stopped ? { stopped: result.stopped } : {}),
    screenshot: png(result.look),
  } satisfies DeviceToolStepsResult;
});
