import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import nock from "nock";

const serverUrl = "https://api.base44.com";
const appId = "test-app-id";
const IDENTITY = "javascript-sdk/unspecified";

const runtimes: Record<string, () => void> = {
  server: () => {},
  browser: () => {
    const localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    vi.stubGlobal("window", {
      location: { href: "https://my-app.example/", origin: "https://my-app.example" },
      localStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("document", {});
    vi.stubGlobal("localStorage", localStorage);
  },
  "React Native": () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", undefined);
    vi.stubGlobal("localStorage", undefined);
  },
};

async function loadSdk() {
  vi.resetModules();
  return await import("../../src/index.ts");
}

function captureApiCalls(seen: unknown[]) {
  nock(serverUrl)
    .persist()
    .intercept(/.*/, "GET")
    .reply(function () {
      seen.push(this.req.headers["x-base44-client"]);
      return [200, []];
    })
    .intercept(/.*/, "POST")
    .reply(function () {
      seen.push(this.req.headers["x-base44-client"]);
      return [200, {}];
    });
}

async function callApi(client: any, seen: unknown[]) {
  await client.entities.Todo.list();
  await client.functions.invoke("hello", {});
  await client.actors.Room("lobby").ping();
}

beforeEach(() => nock.disableNetConnect());

afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("X-Base44-Client header", () => {
  test.each(Object.keys(runtimes))("%s: createClient sends it on API calls", async (runtime) => {
    runtimes[runtime]();
    const seen: unknown[] = [];
    captureApiCalls(seen);
    const { createClient } = await loadSdk();
    const client = createClient({ serverUrl, appId, analytics: { enabled: false } });

    await callApi(client, seen);

    expect(seen).toHaveLength(3);
    for (const value of seen) expect(value).toBe(IDENTITY);
  });

  test("a backend function sends its own on user and service role calls, not the caller's", async () => {
    const seen: unknown[] = [];
    captureApiCalls(seen);
    const { createClientFromRequest } = await loadSdk();
    const client = createClientFromRequest(
      new Request("https://fn.example/", {
        headers: {
          "Base44-App-Id": appId,
          "Base44-Api-Url": serverUrl,
          "Base44-Service-Authorization": "Bearer service-token",
          "X-Base44-Client": "forged/1.0.0",
        },
      })
    );

    await callApi(client, seen);
    await callApi(client.asServiceRole, seen);

    expect(seen).toHaveLength(6);
    for (const value of seen) expect(value).toBe(IDENTITY);
  });

  test.each(["X-Base44-Client", "x-base44-client"])("headers passed as %s can't replace it", async (name) => {
    const seen: unknown[] = [];
    captureApiCalls(seen);
    const { createClient } = await loadSdk();
    const client = createClient({ serverUrl, appId, headers: { [name]: "other/1.0.0" } });

    await callApi(client, seen);

    for (const value of seen) expect(value).toBe(IDENTITY);
  });

  test.each(Object.keys(runtimes))("%s: functions.fetch sends it for user and service role clients", async (runtime) => {
    runtimes[runtime]();
    const { createClient } = await loadSdk();
    const client = createClient({
      serverUrl,
      appId,
      serviceToken: "service-token",
      analytics: { enabled: false },
    });
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);

    await client.functions.fetch("/export/report");
    await client.asServiceRole.functions.fetch("/export/report");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers(init.headers).get("X-Base44-Client")).toBe(IDENTITY);
    }
  });

  test("an app template that calls createAxiosClient directly sends it", async () => {
    const seen: unknown[] = [];
    captureApiCalls(seen);
    vi.resetModules();
    const { createAxiosClient } = await import("../../src/utils/axios-client.ts");
    const client = createAxiosClient({
      baseURL: `${serverUrl}/api/apps/public`,
      headers: { "X-App-Id": appId },
    });

    await client.get(`/prod/public-settings/by-id/${appId}`);

    expect(seen).toEqual([IDENTITY]);
  });

  test("fetchWithAuth leaves it off requests to the app's own routes", async () => {
    const { createClient } = await loadSdk();
    const client = createClient({ serverUrl, appId });
    const transport = vi.fn(async (_url: string, _init?: RequestInit) => new Response("ok"));

    await client.fetchWithAuth("/api/orders", { fetch: transport });

    expect(new Headers(transport.mock.calls[0][1]?.headers).has("X-Base44-Client")).toBe(false);
  });
});
