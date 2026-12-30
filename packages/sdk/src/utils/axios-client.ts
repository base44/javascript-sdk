import axios from "axios";
import { isInIFrame } from "./common.js";
import { v4 as uuidv4 } from "uuid";
import { getAnalyticsSessionId } from "../modules/analytics.js";
import { clientIdentityHeaders } from "./client-identity.js";
import type { Base44ErrorJSON } from "./axios-client.types.js";

/**
 * Custom error class for Base44 SDK errors.
 *
 * This error is thrown when API requests fail. It extends the standard `Error` class and includes additional information about the HTTP status, error code, and response data from the server.
 *
 * @example
 * ```typescript
 * try {
 *   await client.entities.Todo.get('invalid-id');
 * } catch (error) {
 *   if (error instanceof Base44Error) {
 *     console.error('Status:', error.status);      // 404
 *     console.error('Message:', error.message);    // "Not found"
 *     console.error('Code:', error.code);          // "NOT_FOUND"
 *     console.error('Data:', error.data);          // Full response data
 *   }
 * }
 * ```
 *
 */
export class Base44Error extends Error {
  /**
   * HTTP status code of the error.
   */
  status: number;

  /**
   * Error code from the API.
   */
  code: string;

  /**
   * Full response data from the server containing error details.
   */
  data: any;

  /**
   * The original error object from Axios.
   */
  originalError: unknown;

  /**
   * Creates a new Base44Error instance.
   *
   * @param message - Human-readable error message
   * @param status - HTTP status code
   * @param code - Error code from the API
   * @param data - Full response data from the server
   * @param originalError - Original axios error object
   * @internal
   */
  constructor(
    message: string,
    status: number,
    code: string,
    data: any,
    originalError: unknown
  ) {
    super(message);
    this.name = "Base44Error";
    this.status = status;
    this.code = code;
    this.data = data;
    // Non-enumerable so logging the error doesn't print the request config.
    Object.defineProperty(this, "originalError", {
      value: originalError,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }

  /**
   * Serializes the error to a JSON-safe object.
   *
   * Useful for logging or sending error information to external services
   * without circular reference issues.
   *
   * @returns JSON-safe representation of the error.
   *
   * @example
   * ```typescript
   * try {
   *   await client.entities.Todo.get('invalid-id');
   * } catch (error) {
   *   if (error instanceof Base44Error) {
   *     const json = error.toJSON();
   *     console.log(json);
   *     // {
   *     //   name: "Base44Error",
   *     //   message: "Not found",
   *     //   status: 404,
   *     //   code: "NOT_FOUND",
   *     //   data: { ... }
   *     // }
   *   }
   * }
   * ```
   */
  toJSON(): Base44ErrorJSON {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      data: this.data,
    };
  }
}

/**
 * Safely logs error information without circular references.
 *
 * @param prefix - Prefix for the log message
 * @param error - The error to log
 * @internal
 */
function safeErrorLog(prefix: string, error: unknown) {
  if (error instanceof Base44Error) {
    console.error(`${prefix} ${error.status}: ${error.message}`);
    if (error.data) {
      try {
        console.error("Error data:", JSON.stringify(error.data, null, 2));
      } catch (e) {
        console.error("Error data: [Cannot stringify error data]");
      }
    }
  } else {
    console.error(
      `${prefix} ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

const CREDENTIAL_HEADERS = [
  "authorization",
  "base44-service-authorization",
  "on-behalf-of",
];
const REDACTED = "[REDACTED]";

/**
 * Keeps a failed request's credentials out of anything that logs the error:
 * credential headers on its config are replaced, and the underlying request
 * object, whose internals hold the sent headers, is made non-enumerable.
 *
 * @internal
 */
function redactCredentialHeaders(error: any) {
  for (const headers of [error?.config?.headers, error?.response?.config?.headers]) {
    if (!headers || typeof headers !== "object") continue;
    for (const key of Object.keys(headers)) {
      if (CREDENTIAL_HEADERS.includes(key.toLowerCase())) {
        headers[key] = REDACTED;
      }
    }
  }
  for (const owner of [error, error?.response]) {
    if (owner && typeof owner === "object" && "request" in owner) {
      Object.defineProperty(owner, "request", {
        value: owner.request,
        writable: true,
        configurable: true,
        enumerable: false,
      });
    }
  }
}

/**
 * Creates an axios client with default configuration and interceptors.
 *
 * Sets up an axios instance with:
 * - Default headers
 * - Authentication token injection
 * - Response data unwrapping
 * - Error transformation to Base44Error
 * - iframe messaging support
 *
 * @param options - Client configuration options
 * @returns Configured axios instance
 * @internal
 */
export function createAxiosClient({
  baseURL,
  headers = {},
  token,
  interceptResponses = true,
  onError,
}: {
  baseURL: string;
  headers?: Record<string, string>;
  token?: string;
  interceptResponses?: boolean;
  onError?: (error: Error) => void;
}) {
  const client = axios.create({
    baseURL,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers,
      ...clientIdentityHeaders,
    },
    // Node only: on a redirect to another origin axios drops these, where it
    // would otherwise keep every custom header and, on a subdomain, Authorization.
    sensitiveHeaders: [
      "Authorization",
      "on-behalf-of",
      "Base44-Service-Authorization",
      "Base44-State",
    ],
  });

  // Add token to requests if available
  if (token) {
    client.defaults.headers.common["Authorization"] = `Bearer ${token}`;
  }

  // Add origin URL in browser environment
  client.interceptors.request.use((config) => {
    // `window.location` is absent on React Native (where `window` still exists),
    // so guard on it before reading `.href`.
    if (typeof window !== "undefined") {
      if (window.location) {
        config.headers.set("X-Origin-URL", window.location.href);
      }
      // On unauthenticated requests, attach a stable anonymous visitor id so the
      // backend can support anonymous agent access (conversation grouping + ownership).
      // Authenticated requests are identified by their Authorization header instead.
      if (!config.headers.get("Authorization")) {
        config.headers.set("X-Base44-Anonymous-Id", getAnalyticsSessionId());
      }
    }
    const requestId = uuidv4();
    (config as any).requestId = requestId;
    if (isInIFrame) {
      try {
        window.parent.postMessage(
          {
            type: "api-request-start",
            requestId,
            data: {
              url: baseURL + config.url,
              method: config.method,
              body:
                config.data instanceof FormData
                  ? "[FormData object]"
                  : config.data,
            },
          },
          "*"
        );
      } catch {
        /* skip the logging */
      }
    }
    return config;
  });

  // Registered first so it runs before the error becomes a Base44Error.
  client.interceptors.response.use(undefined, (error) => {
    redactCredentialHeaders(error);
    return Promise.reject(error);
  });

  // Handle responses
  if (interceptResponses) {
    client.interceptors.response.use(
      (response) => {
        const requestId = (response.config as any)?.requestId;
        try {
          if (isInIFrame && requestId) {
            window.parent.postMessage(
              {
                type: "api-request-end",
                requestId,
                data: {
                  statusCode: response.status,
                  response: response.data,
                },
              },
              "*"
            );
          }
        } catch {
          /* do nothing */
        }

        return response.data;
      },
      (error) => {
        const data = error.response?.data;
        const message =
          data?.error?.message || data?.message || data?.detail || error.message;

        const base44Error = new Base44Error(
          message,
          error.response?.status,
          data?.error?.code ??
            data?.code ??
            error.response?.headers?.get?.("x-base44-connector-error") ??
            error.response?.headers?.["x-base44-connector-error"],
          data,
          error
        );

        // Log errors in development
        if (process.env.NODE_ENV !== "production") {
          safeErrorLog("[Base44 SDK Error]", base44Error);
        }

        onError?.(base44Error);

        return Promise.reject(base44Error);
      }
    );
  }

  return client;
}

// Re-export types
export type { Base44ErrorJSON } from "./axios-client.types.js";
