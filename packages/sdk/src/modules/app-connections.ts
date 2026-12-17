import type { AxiosInstance } from "axios";
import type { AppConnectionsModule } from "./app-connections.types.js";

/** @internal */
export function createAppConnectionsModule(
  client: AxiosInstance,
  appId: string,
): AppConnectionsModule {
  return {
    forApp(providerId) {
      if (![appId, providerId].every(id => typeof id === "string" && /^[a-f0-9]{24}$/.test(id))) {
        throw new Error("App connections require a valid app ID.");
      }
      const path = `/apps/${appId}/app-connections/${providerId}/requests`;
      const call = async <T>(body: object): Promise<T> => {
        const response = await client.post<unknown, { result: T }>(path, body);
        return response.result;
      };
      return {
        list: (resource, { filter, limit, cursor } = {}) =>
          call({ action: "read", resource, filter, limit, cursor }),
        create: (resource, data) => call({ action: "create", resource, data }),
        update: (resource, recordId, data) =>
          call({ action: "update", resource, record_id: recordId, data }),
        delete: (resource, recordId) =>
          call({ action: "delete", resource, record_id: recordId }),
        invoke: (resource, data) => call({ action: "invoke", resource, data }),
        sendMessage: (resource, message) =>
          call({ action: "interact", resource, message }),
      };
    },
  };
}
