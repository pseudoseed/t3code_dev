import type { DirectLiveActivityTheme } from "@t3tools/contracts/directPush";
import type { LiveActivity } from "expo-widgets";
import type { AgentActivityProps } from "../../widgets/AgentActivity";

export function dismissEndedAgentLiveActivities(): void {}

export function getAgentLiveActivities(): Array<LiveActivity<AgentActivityProps>> {
  return [];
}

export function startAgentLiveActivity(
  _props: AgentActivityProps & { readonly theme?: DirectLiveActivityTheme },
  _staleDate?: Date,
): LiveActivity<AgentActivityProps> | null {
  return null;
}
