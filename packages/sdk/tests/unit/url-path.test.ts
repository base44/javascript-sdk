import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import nock from "nock";
import { createClient } from "../../src/index.ts";

const appId = "test-app-id";
const serverUrl = "https://base44.app";

type Client = ReturnType<typeof createClient>;
type Call = (client: Client, value: any) => Promise<unknown>;

// Each call puts the value in the URL as one segment, at "*" in the path.
const segmentCalls: [name: string, path: string, call: Call][] = [
  ["entities: entity name", "entities/*", async (c, v) => c.entities[v].list()],
  ["entities.get", "entities/Widget/*", (c, v) => c.entities.Widget.get(v)],
  ["entities.update", "entities/Widget/*", (c, v) => c.entities.Widget.update(v, {})],
  ["entities.delete", "entities/Widget/*", (c, v) => c.entities.Widget.delete(v)],
  ["agents.getConversation", "agents/conversations/*", (c, v) => c.agents.getConversation(v)],
  [
    "agents.addMessage",
    "agents/conversations/v2/*/messages",
    (c, v) => c.agents.addMessage({ id: v } as any, { role: "user", content: "hi" }),
  ],
  [
    "integrations: Core endpoint",
    "integration-endpoints/Core/*",
    (c, v) => (c.integrations.Core as any)[v]({}),
  ],
  [
    "integrations: package",
    "integration-endpoints/installable/*/integration-endpoints/Run",
    (c, v) => (c.integrations as any)[v].Run({}),
  ],
  [
    "integrations: package endpoint",
    "integration-endpoints/installable/Tools/integration-endpoints/*",
    (c, v) => (c.integrations as any).Tools[v]({}),
  ],
  ["sso.getAccessToken", "auth/sso/accesstoken/*", (c, v) => c.asServiceRole.sso.getAccessToken(v)],
  ["sso.getIdToken", "auth/sso/idtoken/*", (c, v) => c.asServiceRole.sso.getIdToken(v)],
  [
    "integrations.custom: slug",
    "integrations/custom/*/listItems",
    (c, v) => c.integrations.custom.call(v, "listItems"),
  ],
];

// Each call puts the value in the URL as a path that may hold slashes.
const pathCalls: [name: string, call: Call][] = [
  ["integrations.custom: operation ID", (c, v) => c.integrations.custom.call("tools", v)],
  ["functions.invoke", (c, v) => c.functions.invoke(v, {})],
  ["functions.fetch", (c, v) => c.functions.fetch(v)],
  ["appLogs.logUserInApp", (c, v) => c.appLogs.logUserInApp(v)],
];

describe("URL paths built from caller-supplied values", () => {
  let client: Client;
  let sent: string[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    client = createClient({ serverUrl, appId, serviceToken: "service-token" });
    sent = [];
    nock.disableNetConnect();
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      nock(serverUrl)
        .persist()
        .intercept(/.*/, method)
        .reply(function (uri) {
          sent.push(uri);
          return [200, {}];
        });
    }
    fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
    vi.unstubAllGlobals();
  });

  describe.each(segmentCalls)("%s", (_name, path, call) => {
    test.each([
      ["a?b=1", "a%3Fb%3D1"],
      ["a#b", "a%23b"],
      ["a%2Fb", "a%252Fb"],
      ["plain-id_1", "plain-id_1"],
    ])("sends %j as one segment", async (value, encoded) => {
      await call(client, value);
      expect(sent).toEqual([`/api/apps/${appId}/${path.replace("*", encoded)}`]);
    });

    test.each(["a/b", "a\\b", ".", ".."])("refuses %j without a request", async (value) => {
      await expect(call(client, value)).rejects.toThrow("Invalid path segment");
      expect(sent).toEqual([]);
    });
  });

  describe.each(pathCalls)("%s", (_name, call) => {
    test.each(["..", "a/../b", "a\\..\\b", "a/%2e%2E/b", "a/.\t./b", "a/.. ", "../a?b=1"])(
      "refuses %j without a request",
      async (value) => {
        await expect(call(client, value)).rejects.toThrow('Path must not contain ".." segments');
        expect(sent).toEqual([]);
        expect(fetchMock).not.toHaveBeenCalled();
      }
    );
  });

  test("numeric IDs still work", async () => {
    await client.entities.Widget.get(42 as any);
    expect(sent).toEqual([`/api/apps/${appId}/entities/Widget/42`]);
  });

  test("nested function names keep their slashes and query string", async () => {
    await client.functions.invoke("reports/daily?range=1..2&next=../a", {});
    expect(sent).toEqual([`/api/apps/${appId}/functions/reports/daily?range=1..2&next=../a`]);

    await client.functions.fetch("/reports/daily?next=../a");
    expect(fetchMock.mock.calls[0][0]).toBe(`${serverUrl}/api/functions/reports/daily?next=../a`);
  });

  test("nested page names keep their slashes", async () => {
    await client.appLogs.logUserInApp("settings/profile");
    expect(sent).toEqual([`/api/app-logs/${appId}/log-user-in-app/settings/profile`]);
  });

  test("getConversation rejects instead of throwing", async () => {
    const result = client.agents.getConversation("a/b");
    await expect(result).rejects.toThrow("Invalid path segment");
  });

  test("reading names that tools probe for does not throw", () => {
    const entities = client.entities as any;
    for (const key of ["then", "toJSON", "$$typeof", "constructor", Symbol.iterator, Symbol.toPrimitive]) {
      expect(() => entities[key]).not.toThrow();
    }
  });
});
