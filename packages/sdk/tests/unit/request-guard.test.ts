import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import nock from "nock";
import { createClient } from "../../src/index.ts";
import { createEntitiesModule } from "../../src/modules/entities.ts";
import { createAxiosClient } from "../../src/utils/axios-client.ts";

const SERVER = "https://api.example.com";
const APP = "app1";
const ID = "0123456789abcdef01234567";
const ENTITIES = `/api/apps/${APP}/entities`;
const LIMITED = {
  "Retry-After": "30",
  "X-RateLimit-Name": "entity_list",
  "X-RateLimit-Limit": "70",
};
const REFUSAL = { message: "Rate limit exceeded", detail: { limit: 70 } };

const newClient = (token = "t") =>
  createClient({ serverUrl: SERVER, appId: APP, token, analytics: { enabled: false } });

/** Answers every GET with `reply` and counts what really reached the server. */
function serve(reply: (path: string) => [number, unknown, Record<string, string>?]) {
  const seen: string[] = [];
  nock(SERVER)
    .persist()
    .get(/.*/)
    .reply(function (path) {
      seen.push(path);
      return reply(path) as any;
    });
  return seen;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  nock.cleanAll();
});

describe("stable handles", () => {
  test("the same entity or integration is the same value on every access", () => {
    const { entities, integrations } = newClient();
    expect(entities.Task).toBe(entities.Task);
    expect(entities.Task).not.toBe(entities.Note);
    expect(integrations.Core).toBe(integrations.Core);
    expect(integrations.Core.InvokeLLM).toBe(integrations.Core.InvokeLLM);
    expect(integrations.Core.InvokeLLM).not.toBe(integrations.Core.SendEmail);
  });
});

describe("entity handles in a page", () => {
  beforeEach(() => vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} }));
  afterEach(() => vi.unstubAllGlobals());

  test("change after a write or a function call, never after a read", async () => {
    nock(SERVER).persist().get(/.*/).reply(200, []).post(/.*/).reply(200, {});
    const { entities, functions, integrations } = newClient();
    let handle = entities.Task;
    const changed = () => {
      const before = handle;
      handle = entities.Task;
      return handle !== before;
    };

    await entities.Task.list();
    await entities.Task.aggregate({ groupBy: "status" } as any);
    await integrations.Core.InvokeLLM({ prompt: "hi" });
    expect(changed()).toBe(false);

    await entities.Task.create({});
    expect(changed()).toBe(true);
    expect(changed()).toBe(false);
    await functions.invoke("sync", {});
    expect(changed()).toBe(true);
  });
});

test("handles for names that keep changing don't pile up", () => {
  const { entities } = newClient();
  const first = entities.First;
  for (let i = 0; i < 1_000; i++) void entities[`Name${i}`];
  expect(entities.First).not.toBe(first);
});

describe("pausing after a rate-limit refusal", () => {
  test("sends nothing more to that route and gives the caller the server's own error", async () => {
    const seen = serve(() => [429, REFUSAL, LIMITED]);
    const { entities } = newClient();

    const first = await entities.Task.list().catch((e) => e);
    const second = await entities.Task.list().catch((e) => e);
    const otherEntity = await entities.Note.list().catch((e) => e);

    expect(seen).toHaveLength(1);
    for (const error of [second, otherEntity]) {
      expect(error.toJSON()).toEqual(first.toJSON());
      expect(error.originalError.response.headers["retry-after"]).toBe("30");
    }
  });

  test("takes as long to refuse as the server did, so a loop doesn't rush through its items", async () => {
    nock(SERVER).get(/.*/).delay(200).reply(429, REFUSAL, LIMITED);
    const { entities } = newClient();
    await entities.Task.list().catch(() => {});

    const start = Date.now();
    await entities.Task.list().catch(() => {});

    expect(Date.now() - start).toBeGreaterThanOrEqual(190);
  });

  test("forgets a refusal, and the token it belongs to, as soon as the pause ends", async () => {
    serve(() => [429, REFUSAL, { ...LIMITED, "Retry-After": "1.1" }]);
    const forgotten = vi.spyOn(Map.prototype, "delete");
    const { entities } = newClient("alice");
    await entities.Task.list().catch(() => {});
    forgotten.mockClear();
    await new Promise((resolve) => setTimeout(resolve, 130));

    expect(forgotten).toHaveBeenCalledWith(expect.stringContaining("Bearer alice"));
  });

  test("asks the server again within seconds, whatever Retry-After says", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let limited = true;
    const seen = serve(() => (limited ? [429, REFUSAL, LIMITED] : [200, []]));
    const { entities } = newClient();
    await entities.Task.list().catch(() => {});

    limited = false;
    vi.setSystemTime(Date.now() + 5_001);

    expect(await entities.Task.list()).toEqual([]);
    expect(seen).toHaveLength(2);
  });

  test("leaves routes that have another limit alone", async () => {
    const seen = serve((path) =>
      path.includes("distinct=") ? [429, REFUSAL, LIMITED] : [200, []]
    );
    const { entities } = newClient();
    await entities.Task.list({ distinct: "status" } as any).catch(() => {});

    await entities.Task.list({ limit: 5 } as any);
    await entities.Task.list();
    await entities.Task.get(ID);
    await entities.User.list();

    expect(seen).toHaveLength(5);
  });

  test("does not carry over to another client or another signed-in user", async () => {
    const seen = serve(() => [429, REFUSAL, LIMITED]);
    const client = newClient("alice");
    await client.entities.Task.list().catch(() => {});
    await newClient("alice").entities.Task.list().catch(() => {});
    client.setToken("bob");
    await client.entities.Task.list().catch(() => {});

    expect(seen).toHaveLength(3);
  });

  test("keeps paging through records when only distinct reads are refused", async () => {
    const seen = serve((path) =>
      path.includes("cursor=") ? [429, REFUSAL, LIMITED] : [200, []]
    );
    const { entities } = newClient();
    await entities.Task.list({ cursor: "distinct-page-2" }).catch(() => {});

    await entities.Task.list({ limit: 5 } as any);

    expect(seen).toHaveLength(2);
  });

  test("keeps calling a function that passes on a refusal it got itself", async () => {
    let calls = 0;
    let limit = "entity_list";
    nock(SERVER)
      .persist()
      .post(`/api/apps/${APP}/functions/report`)
      .reply(() => (calls++, [429, REFUSAL, { ...LIMITED, "X-RateLimit-Name": limit }]));
    const { functions } = newClient();
    await functions.invoke("report", { month: 1 }).catch(() => {});
    await functions.invoke("report", { month: 2 }).catch(() => {});
    expect(calls).toBe(2);

    limit = "backend_function_trigger";
    await functions.invoke("report", { month: 3 }).catch(() => {});
    await functions.invoke("report", { month: 4 }).catch(() => {});
    expect(calls).toBe(3);
  });

  test("ignores a 429 that doesn't come from the platform's limiter", async () => {
    const seen = serve(() => [429, REFUSAL, { "Retry-After": "30" }]);
    const { entities } = newClient();
    await entities.Task.list().catch(() => {});
    await entities.Task.list().catch(() => {});

    expect(seen).toHaveLength(2);
  });
});

describe("identical reads made at the same moment", () => {
  // Like React Native: a window without a location.
  beforeEach(() => vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} }));
  afterEach(() => vi.unstubAllGlobals());

  test("are each sent on a server, where one client can serve many visitors", async () => {
    vi.unstubAllGlobals();
    const seen = serve(() => [200, []]);
    const { entities } = newClient();
    await Promise.all([entities.Task.list(), entities.Task.list()]);

    expect(seen).toHaveLength(2);
  });

  test("are sent once and give each caller its own copy", async () => {
    const seen = serve(() => [200, [{ id: ID, title: "a" }]]);
    const { entities } = newClient();

    const [one, two] = await Promise.all([entities.Task.list(), entities.Task.list()]);
    one[0].title = "changed";

    expect(seen).toHaveLength(1);
    expect(two[0].title).toBe("a");
  });

  test("each fail with the server's error", async () => {
    const seen = serve(() => [404, { message: "Not found" }]);
    const { entities } = newClient();

    const results = await Promise.allSettled([entities.Task.get(ID), entities.Task.get(ID)]);

    expect(seen).toHaveLength(1);
    for (const result of results) {
      expect((result as PromiseRejectedResult).reason).toMatchObject({
        status: 404,
        message: "Not found",
      });
    }
  });

  test("are both sent when the query differs", async () => {
    const seen = serve(() => [200, []]);
    const { entities } = newClient();
    await Promise.all([
      entities.Task.filter({ done: false }),
      entities.Task.filter({ done: true }),
    ]);

    expect(seen).toHaveLength(2);
  });

  test("a read made after a write is sent, however fast the write was", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    nock(SERVER).persist().get(`${ENTITIES}/Task`).delay(80).reply(200, () => [{ call: ++calls }]);
    nock(SERVER).post(`${ENTITIES}/Task`).reply(200, {});
    const { entities } = newClient();

    const before = entities.Task.list();
    await entities.Task.create({});
    await Promise.all([before, entities.Task.list()]);

    expect(calls).toBe(2);
  });

  test("a read made after a write is sent, even if one was sent while the write ran", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    nock(SERVER).persist().get(`${ENTITIES}/Task`).delay(80).reply(200, () => [{ call: ++calls }]);
    nock(SERVER).post(`${ENTITIES}/Task`).delay(10).reply(200, {});
    const { entities } = newClient();

    const write = entities.Task.create({});
    const during = entities.Task.list();
    await write;
    await Promise.all([during, entities.Task.list()]);

    expect(calls).toBe(2);
  });

  test("a read made from a realtime event is sent, however soon after another", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let calls = 0;
    nock(SERVER).persist().get(`${ENTITIES}/Task/${ID}`).delay(80).reply(200, () => ({ call: ++calls }));
    let deliver = (_message: { data: string }) => {};
    const socket = {
      subscribeToRoom: (_room: string, handlers: any) => {
        deliver = handlers.update_model;
        return () => {};
      },
    };
    const entities = createEntitiesModule({
      axios: createAxiosClient({ baseURL: `${SERVER}/api` }),
      appId: APP,
      getSocket: () => socket as any,
    });
    let refetch: Promise<unknown> | undefined;
    entities.Task.subscribe(() => (refetch = entities.Task.get(ID)));

    const before = entities.Task.get(ID);
    await new Promise((resolve) => setTimeout(resolve, 5));
    deliver({ data: JSON.stringify({ type: "update", id: ID, data: { id: ID } }) });
    await Promise.all([before, refetch]);

    expect(calls).toBe(2);
  });

  test("a read made later is sent even while the first is still on its way", async () => {
    let calls = 0;
    nock(SERVER).persist().get(`${ENTITIES}/Task`).delay(80).reply(200, () => [{ call: ++calls }]);
    const { entities } = newClient();
    const first = entities.Task.list();
    await new Promise((resolve) => setTimeout(resolve, 30));

    await Promise.all([first, entities.Task.list()]);

    expect(calls).toBe(2);
  });
});
