import { AxiosInstance } from "axios";
import {
  createLiveSessionsModule,
  LiveSessionsModuleConfig,
} from "./live-sessions.js";
import { VoiceModule } from "./voice.types.js";

export type VoiceModuleConfig = LiveSessionsModuleConfig;

/**
 * Creates the Voice module for the Base44 SDK, the earlier name of the
 * Live sessions module.
 *
 * @param axios - Axios instance (should be service role client)
 * @param config - Module configuration
 * @returns Voice module with methods to create and end live voice sessions
 * @internal
 */
export function createVoiceModule(
  axios: AxiosInstance,
  config: VoiceModuleConfig = {}
): VoiceModule {
  const { create, end } = createLiveSessionsModule(axios, config);
  return { createSession: create, endSession: end };
}
