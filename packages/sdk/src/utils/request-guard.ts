import axios, { AxiosError } from "axios";
import type {
  AxiosInstance,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from "axios";

/**
 * Longest pause after one refusal. Kept short because Retry-After can point past the moment
 * a slot frees up: one probe every few seconds costs little and loses no accepted requests.
 */
const MAX_PAUSE_MS = 5_000;
/** Shortest local refusal, so code that retries on failure can't spin. */
const MIN_REFUSAL_MS = 50;
/**
 * How long an identical read can join one already sent. Shorter than a network trip, and a change
 * ends it at once, so a read made after one never returns data from before.
 */
const SHARE_READS_MS = 10;

/** Routes whose limit depends only on the caller and the route, never on the request body. */
const GUARDED_ROUTE = /^\/?apps\/[^/]+\/(entities|functions|integration-endpoints)\//;
const ENTITY_ROUTE = /^\/?apps\/[^/]+\/entities\//;
const FUNCTION_ROUTE = /^\/?apps\/[^/]+\/functions\//;
/** Requests that use a write method but leave the app's records as they are. */
const READ_ONLY_ROUTE =
  /^\/?(app-logs|apps\/[^/]+\/(analytics|integration-endpoints|entities\/[^/]+\/aggregate$))/;
const RECORD_ID = /^[0-9a-f]{24}$/i;

interface Pause {
  until: number;
  /** How long the server took to refuse. */
  tookMs: number;
  refusal: AxiosResponse;
}

interface SharedRead {
  sentAt: number;
  changes: number;
  response: Promise<AxiosResponse>;
}

/**
 * How many times data may have changed so far, seen from every client: one client's write changes
 * what another reads.
 */
let changes = 0;

type SendRequest = (config: InternalAxiosRequestConfig) => Promise<AxiosResponse>;

const pathOf = (config: InternalAxiosRequestConfig) =>
  (config.url ?? "").split("?")[0];

/**
 * The route a request counts against. Entity names and record ids are folded together because
 * they share a limit; every other path segment stays literal, so an unknown route is never
 * paused by another one. `User` and distinct reads have limits of their own.
 */
function routeOf(config: InternalAxiosRequestConfig): string {
  const [, app, area, name, ...rest] = pathOf(config).replace(/^\/?/, "").split("/");
  const isEntity = area === "entities" && name !== "User";
  const segments = [app, area, isEntity ? ":entity" : name];
  for (const segment of rest) segments.push(RECORD_ID.test(segment) ? ":id" : segment);
  const { distinct, cursor } = config.params ?? {};
  // A cursor can continue a distinct read without saying so.
  const kind = distinct ? "?distinct" : cursor ? "?cursor" : "";
  return `${config.method} ${segments.join("/")}${kind}`;
}

/**
 * Whether the platform's own limiter refused this route. An app's function can answer 429 too, or
 * pass on a refusal it got itself, which says nothing about the next call to that function.
 */
function isPlatformRefusal(config: InternalAxiosRequestConfig, response?: AxiosResponse) {
  const limit = response?.headers["x-ratelimit-name"];
  if (response?.status !== 429 || !limit) return false;
  return !FUNCTION_ROUTE.test(pathOf(config)) || limit === "backend_function_trigger";
}

/** Copies a response so that axios parses the body separately for each caller. */
const copyFor = (
  config: InternalAxiosRequestConfig,
  response: AxiosResponse
): AxiosResponse => ({ ...response, config });

function refusedLocally(
  config: InternalAxiosRequestConfig,
  { refusal }: Pause
): AxiosError {
  return new AxiosError(
    `Request failed with status code ${refusal.status}`,
    AxiosError.ERR_BAD_REQUEST,
    config,
    undefined,
    copyFor(config, refusal)
  );
}

/** Stops sending to a route for a moment once the server has refused it for going over a limit. */
function pauseWhenRefused(send: SendRequest): SendRequest {
  const pauses = new Map<string, Pause>();

  return async (config) => {
    if (!GUARDED_ROUTE.test(pathOf(config))) return send(config);

    const caller = `${config.headers.get("Authorization")}|${config.headers.get("on-behalf-of")}`;
    const key = `${caller}|${routeOf(config)}`;
    const pause = pauses.get(key);
    if (pause && Date.now() < pause.until) {
      // As slow as the server's own refusal: a loop that skips failures would otherwise run through
      // its items before the limit frees up, and save fewer of them.
      await new Promise((resolve) => setTimeout(resolve, pause.tookMs));
      throw refusedLocally(config, pause);
    }

    const sentAt = Date.now();
    try {
      return await send(config);
    } catch (error) {
      const response = (error as AxiosError).response;
      if (response && isPlatformRefusal(config, response)) {
        // Retry-After is rounded up, so wait a second less than it says.
        const waitMs = (Number(response.headers["retry-after"]) - 1) * 1000;
        if (waitMs > 0) {
          const pauseMs = Math.min(waitMs, MAX_PAUSE_MS);
          const next: Pause = {
            until: Date.now() + pauseMs,
            tookMs: Math.min(Math.max(Date.now() - sentAt, MIN_REFUSAL_MS), MAX_PAUSE_MS),
            // Not the refused request itself: its body could be a whole file.
            refusal: { ...response, config: { headers: config.headers }, request: undefined },
          };
          pauses.set(key, next);
          const timer: any = setTimeout(() => {
            if (pauses.get(key) === next) pauses.delete(key);
          }, pauseMs);
          // Never keeps a Node process running.
          timer?.unref?.();
        }
      }
      throw error;
    }
  };
}

/**
 * Sends identical entity reads made at the same moment once, such as several components loading
 * the same list as a page mounts.
 *
 * Only in a browser or an app: a server can hold one client for many visitors, and a runtime such as
 * Workers drops a visitor's requests when that visitor leaves, along with everyone who joined them.
 */
function shareSimultaneousReads(send: SendRequest): SendRequest {
  const reads = new Map<string, SharedRead>();

  return async (config) => {
    if (typeof window === "undefined") return send(config);

    if (config.method !== "get" && !READ_ONLY_ROUTE.test(pathOf(config))) {
      // Both ends count: a read sent while the write was running may hold the data from before it.
      changes++;
      try {
        return await send(config);
      } finally {
        changes++;
      }
    }

    const shareable =
      config.method === "get" &&
      ENTITY_ROUTE.test(pathOf(config)) &&
      !config.signal &&
      !config.cancelToken &&
      !config.responseType;
    if (!shareable) return send(config);

    const key = `${axios.getUri(config)}|${JSON.stringify(config.headers)}`;
    let read = reads.get(key);
    if (!read || read.changes !== changes || Date.now() - read.sentAt > SHARE_READS_MS) {
      const sent = { sentAt: Date.now(), changes, response: send(config) };
      const forget = () => {
        if (reads.get(key) === sent) reads.delete(key);
      };
      sent.response.then(forget, forget);
      reads.set(key, sent);
      read = sent;
    }
    try {
      return copyFor(config, await read.response);
    } catch (error) {
      const { message, code, request, response } = error as AxiosError;
      throw new AxiosError(
        message,
        code,
        config,
        request,
        response && copyFor(config, response)
      );
    }
  };
}

/**
 * Keeps a client from sending requests that can't succeed or that repeat one another.
 *
 * Requests and refusals belong to the client, never to the module: a server handles many visitors.
 *
 * @internal
 */
export function installRequestGuard(client: AxiosInstance) {
  const send = axios.getAdapter(client.defaults.adapter);
  client.defaults.adapter = shareSimultaneousReads(pauseWhenRefused(send));
}

/**
 * Records that data may have changed, so the next read goes to the server even if an identical one
 * was just sent.
 *
 * @internal
 */
export function noteDataChange() {
  changes++;
}

/** Differs from its earlier value once data may have changed. @internal */
export const dataVersion = () => changes;
