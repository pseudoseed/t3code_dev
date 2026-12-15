import { createNativeStackScreen } from "@react-navigation/native-stack";

import type { AppScreenOptions } from "../../native/glass-header-options";
import { SettingsDictationCorrectionsRouteScreen } from "./SettingsDictationCorrectionsRouteScreen";
import { SettingsDictationModelsRouteScreen } from "./SettingsDictationModelsRouteScreen";
import { SettingsDictationVoiceRouteScreen } from "./SettingsDictationVoiceRouteScreen";

/** The fork's dictation pages, opened from Settings > Voice. */
export function dictationSettingsScreens(options: AppScreenOptions) {
  return {
    SettingsDictationModels: createNativeStackScreen({
      screen: SettingsDictationModelsRouteScreen,
      linking: "settings/voice/model",
      options,
    }),
    SettingsDictationVoice: createNativeStackScreen({
      screen: SettingsDictationVoiceRouteScreen,
      linking: "settings/voice/voice",
      options,
    }),
    SettingsDictationCorrections: createNativeStackScreen({
      screen: SettingsDictationCorrectionsRouteScreen,
      linking: "settings/voice/corrections",
      options,
    }),
  };
}
