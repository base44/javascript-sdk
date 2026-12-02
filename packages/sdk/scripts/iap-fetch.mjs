import { Buffer } from "node:buffer";

export const Headers = globalThis.Headers;

// Apple's OCSP client uses node-fetch v2's timeout and binary response methods.
export default async function appleFetch(url, { timeout, ...options } = {}) {
  if (timeout) options.signal = AbortSignal.timeout(timeout);
  const response = await globalThis.fetch(url, options);
  return {
    ok: response.ok,
    status: response.status,
    json: () => response.json(),
    buffer: async () => Buffer.from(await response.arrayBuffer()),
  };
}
