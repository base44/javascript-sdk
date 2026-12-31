import { AxiosInstance } from "axios";
import { UsageModule, UsageQueryParams, UsageResult } from "./usage.types.js";

const toIso = (at: Date | string) => (at instanceof Date ? at.toISOString() : at);

/**
 * Creates the Usage module for the Base44 SDK.
 *
 * @param axios - Axios instance (should be service role client); its X-App-Id header names the app
 * @returns Usage module with a method to read the app's credit usage
 * @internal
 */
export function createUsageModule(axios: AxiosInstance): UsageModule {
  return {
    async query(params: UsageQueryParams): Promise<UsageResult> {
      // Repeated keys (group_by=user&group_by=day), which axios would send as group_by[].
      const query = new URLSearchParams({ since: toIso(params.since) });
      if (params.until !== undefined) query.set("until", toIso(params.until));
      if (params.user_id !== undefined) query.set("user_id", params.user_id);
      if (params.reason !== undefined) query.set("reason", params.reason);
      if (params.tool !== undefined) query.set("tool", params.tool);
      for (const group of params.group_by ?? []) query.append("group_by", group);
      if (params.limit !== undefined) query.set("limit", String(params.limit));
      if (params.cursor !== undefined) query.set("cursor", params.cursor);
      return axios.get(`/v1/app-usage?${query}`) as Promise<UsageResult>;
    },
  };
}
