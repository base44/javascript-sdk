import { AxiosInstance } from "axios";
import { AppLogsModule } from "./app-logs.types";
import { isAnalyticsAllowed } from "./analytics.js";
import { relativePath } from "../utils/url-path.js";

/**
 * Creates the app logs module for the Base44 SDK.
 *
 * @param axios - Axios instance
 * @param appId - Application ID
 * @returns App logs module with methods for tracking and analyzing app usage
 * @internal
 */
export function createAppLogsModule(
  axios: AxiosInstance,
  appId: string
): AppLogsModule {
  const baseURL = `/app-logs/${appId}`;

  return {
    // Log user activity in the app
    async logUserInApp(pageName: string): Promise<void> {
      // A page visit feeds App Analytics, so it follows the same consent.
      if (!isAnalyticsAllowed()) return;
      await axios.post(`${baseURL}/log-user-in-app/${relativePath(pageName)}`);
    },

    // Fetch app logs with optional parameters
    async fetchLogs(params: Record<string, any> = {}): Promise<any> {
      const response = await axios.get(baseURL, { params });
      return response;
    },

    // Get app statistics
    async getStats(params: Record<string, any> = {}): Promise<any> {
      const response = await axios.get(`${baseURL}/stats`, { params });
      return response;
    },
  };
}
