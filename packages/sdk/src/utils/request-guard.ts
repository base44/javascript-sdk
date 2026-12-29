import axios, { AxiosError } from "axios";
import type {
  AxiosInstance,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from "axios";

const MAX_PAUSE_MS = 5_000;
const MIN_REFUSAL_MS = 50;
const SHARE_READS_MS = 10;

const GUARDED_ROUTE = /^\/?apps\/[^/]+\/(entities|functions|integration-endpoints)\//;
const ENTITY_ROUTE = /^\/?apps\/[^/]+\/entities\//;
const FUNCTION_ROUTE = /^\/?apps\/[^/]+\/functions\//;
const READ_ONLY_ROUTE =
  /^\/?(app-logs|apps\/[^/]+\/(analytics|integration-endpoints|entities\/[^/]+\/aggregate$))/;
const RECORD_ID = /^[0-9a-f]{24}$/i;

interface Pause {
  until: number;
  tookMs: number;
  refusal: AxiosResponse;
}

interface SharedRead {
  sentAt: number;
  changes: number;
  response: Promise<AxiosResponse>;
}

let changes = 0;

type SendRequest = (config: InternalAxiosRequestConfig) => Promise<AxiosResponse>;

const pathOf = (config: InternalAxiosRequestConfig) =>
  (config.url ?? "").split("?")[0];

function routeOf(config: InternalAxiosRequestConfig): string {
  const [, app, area, name, ...rest] = pathOf(config).replace(/^\/?/, "").split("/");
  const isEntity = area === "entities" && name !== "User";
  const segments = [app, area, isEntity ? ":entity" : name];
  for (const segment of rest) segments.push(RECORD_ID.test(segment) ? ":id" : segment);
  const { distinct, cursor } = config.params ?? {};
  const kind = distinct ? "?distinct" : cursor ? "?cursor" : "";
  return `${config.method} ${segments.join("/")}${kind}`;
}

function isPlatformRefusal(config: InternalAxiosRequestConfig, response?: AxiosResponse) {
  const limit = response?.headers["x-ratelimit-name"];
  if (response?.status !== 429 || !limit) return false;
  return !FUNCTION_ROUTE.test(pathOf(config)) || limit === "backend_function_trigger";
}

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

function pauseWhenRefused(send: SendRequest): SendRequest {
  const pauses = new Map<string, Pause>();

  return async (config) => {
    if (!GUARDED_ROUTE.test(pathOf(config))) return send(config);

    const caller = `${config.headers.get("Authorization")}|${config.headers.get("on-behalf-of")}`;
    const key = `${caller}|${routeOf(config)}`;
    const pause = pauses.get(key);
    if (pause && Date.now() < pause.until) {
      // As slow as a real refusal, or a loop that skips failures would save fewer records.
      await new Promise((resolve) => setTimeout(resolve, pause.tookMs));
      throw refusedLocally(config, pause);
    }

    const sentAt = Date.now();
    try {
      return await send(config);
    } catch (error) {
      const response = (error as AxiosError).response;
      if (response && isPlatformRefusal(config, response)) {
        const waitMs = (Number(response.headers["retry-after"]) - 1) * 1000;
        if (waitMs > 0) {
          const pauseMs = Math.min(waitMs, MAX_PAUSE_MS);
          const next: Pause = {
            until: Date.now() + pauseMs,
            tookMs: Math.min(Math.max(Date.now() - sentAt, MIN_REFUSAL_MS), MAX_PAUSE_MS),
            refusal: { ...response, config: { headers: config.headers }, request: undefined },
          };
          pauses.set(key, next);
          const timer: any = setTimeout(() => {
            if (pauses.get(key) === next) pauses.delete(key);
          }, pauseMs);
          timer?.unref?.();
        }
      }
      throw error;
    }
  };
}

function shareSimultaneousReads(send: SendRequest): SendRequest {
  const reads = new Map<string, SharedRead>();

  return async (config) => {
    // In Workers, a visitor who leaves would hang everyone sharing their request.
    if (typeof window === "undefined") return send(config);

    if (config.method !== "get" && !READ_ONLY_ROUTE.test(pathOf(config))) {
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

export function installRequestGuard(client: AxiosInstance) {
  const send = axios.getAdapter(client.defaults.adapter);
  client.defaults.adapter = shareSimultaneousReads(pauseWhenRefused(send));
}

export function noteDataChange() {
  changes++;
}

export const dataVersion = () => changes;
