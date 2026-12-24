// The one extra agent tool for USB phones (alpha, PseudoCode only).
import {
  DeviceToolError,
  DeviceToolStepsInput,
  DeviceToolStepsResult,
} from "@t3tools/contracts/device";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as DeviceService from "../../../device/DeviceService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const DeviceStepsTool = Tool.make("device_steps", {
  description:
    "Act on a USB phone from `device_open`: tap, swipe (x,y to toX,toY), type text, press a button, or wait for a still screen. Steps run at the phone's speed. The screen is checked after each one and the run stops at the first that changes nothing. Returns what each step did and a picture. x,y are pixels of the last picture. Simulators use `agent-device` instead.",
  parameters: DeviceToolStepsInput,
  success: DeviceToolStepsResult,
  failure: Schema.Union([DeviceToolError, OrchestratorMcpFailure]),
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DeviceService.DeviceService,
  ],
})
  .annotate(Tool.Title, "Run steps on a phone")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DeviceStepsToolkit = Toolkit.make(DeviceStepsTool);
