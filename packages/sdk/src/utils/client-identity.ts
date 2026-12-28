export const CLIENT_HEADER = "X-Base44-Client";

/** Replaced in the build output by `scripts/stamp-version.mjs`. */
export const SDK_VERSION: string = "0.0.0-source";

/**
 * Names this SDK and its version on requests to the Base44 API.
 *
 * @internal
 */
export const clientIdentityHeaders: Record<string, string> = {
  [CLIENT_HEADER]: `javascript-sdk/${SDK_VERSION}`,
};
