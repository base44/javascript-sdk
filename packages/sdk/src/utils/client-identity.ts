import { SDK_VERSION } from "../version.generated.js";

export const CLIENT_HEADER = "X-Base44-Client";

/**
 * Names this SDK and its version on requests to the Base44 API.
 *
 * @internal
 */
export const clientIdentityHeaders: Record<string, string> = {
  [CLIENT_HEADER]: `javascript-sdk/${SDK_VERSION}`,
};
