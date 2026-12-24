import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import nock from "nock";
import { AxiosError } from "axios";
import { inspect } from "node:util";
import { Base44Error, createClient } from "../../src/index.ts";
import { createAxiosClient } from "../../src/utils/axios-client.ts";

const serverUrl = "https://api.base44.com";
const appId = "test-app-id";
const USER_TOKEN = "user-token-do-not-log";
const SERVICE_TOKEN = "service-token-do-not-log";

async function rejection(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail");
}

// console.log(error) in Node is util.inspect; depth is raised to reach the Node request.
function logged(value: unknown): string {
  return inspect(value, { depth: 10 });
}

// What debuggers, `showHidden` and property-walking error reporters can see.
function loggedWithHidden(value: unknown): string {
  return inspect(value, { depth: 10, showHidden: true });
}

describe("Credential redaction in request errors", () => {
  beforeEach(() => {
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  test("a logged Base44Error does not carry the service or on-behalf-of token", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Todo/missing`)
      .reply(404, { detail: "Not found" });
    const base44 = createClient({
      serverUrl,
      appId,
      token: USER_TOKEN,
      serviceToken: SERVICE_TOKEN,
    });

    const error = await rejection(base44.asServiceRole.entities.Todo.get("missing"));

    expect(error.name).toBe("Base44Error");
    expect(error.status).toBe(404);
    expect(loggedWithHidden(error)).not.toContain(SERVICE_TOKEN);
    expect(loggedWithHidden(error)).not.toContain(USER_TOKEN);
    expect(error.originalError.config.headers.Authorization).toBe("[REDACTED]");
  });

  test("a secret field the server echoes in a validation error is redacted", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/auth/login`)
      .reply(422, {
        detail: [
          {
            type: "missing",
            loc: ["body", "email"],
            input: { password: "ECHOED-SECRET" },
          },
          {
            type: "string_type",
            loc: ["body", "password"],
            input: "ECHOED-SECRET",
          },
          {
            type: "string_type",
            loc: ["body", "api_keys", 0],
            input: "ECHOED-SECRET",
          },
        ],
      });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const base44 = createClient({ serverUrl, appId });

    const error = await rejection(
      base44.auth.loginViaEmailPassword(undefined as any, "ECHOED-SECRET")
    );
    const printed = JSON.stringify(consoleError.mock.calls);
    consoleError.mockRestore();

    expect(loggedWithHidden(error)).not.toContain("ECHOED-SECRET");
    expect(JSON.stringify(error)).not.toContain("ECHOED-SECRET");
    expect(printed).not.toContain("ECHOED-SECRET");
    expect(error.status).toBe(422);
  });

  test("a secret echoed in the error envelope is redacted", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/auth/login`)
      .reply(422, {
        error: {
          code: "invalid_request",
          message: "Invalid request",
          details: {
            errors: [
              {
                loc: ["body", "email"],
                input: { password: "ENVELOPE-SECRET" },
              },
            ],
          },
        },
      });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const base44 = createClient({ serverUrl, appId });

    const error = await rejection(
      base44.auth.loginViaEmailPassword(undefined as any, "ENVELOPE-SECRET")
    );
    vi.mocked(console.error).mockRestore();

    expect(JSON.stringify(error)).not.toContain("ENVELOPE-SECRET");
    expect(error.data.error.code).toBe("invalid_request");
  });

  test("a failed function's own response fields are kept", async () => {
    const body = { error: "quota", tokens_used: 1234, nextPageToken: "p2" };
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/report`)
      .reply(400, body);
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(base44.functions.invoke("report", {}));

    expect(error.response.data).toEqual(body);
  });

  test("a secret field in an entity filter query is redacted", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Invite`)
      .query(true)
      .reply(500, { detail: "boom" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(
      base44.entities.Invite.filter({ api_key: "QUERY-SECRET", email: "a@b.c" })
    );

    expect(loggedWithHidden(error)).not.toContain("QUERY-SECRET");
    expect(JSON.parse(error.originalError.config.params.q)).toEqual({
      api_key: "[REDACTED]",
      email: "a@b.c",
    });
  });

  test("hidden properties of a Base44Error do not carry the tokens", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Todo/missing`)
      .reply(404, { detail: "Not found" });
    const base44 = createClient({
      serverUrl,
      appId,
      token: USER_TOKEN,
      serviceToken: SERVICE_TOKEN,
    });

    const error = await rejection(base44.asServiceRole.entities.Todo.get("missing"));

    expect(loggedWithHidden(error)).not.toContain(SERVICE_TOKEN);
    expect(loggedWithHidden(error)).not.toContain(USER_TOKEN);
    expect(error.originalError.request).toEqual({});
    expect(error.originalError.response.request).toBeUndefined();
    expect(error.originalError.response.status).toBe(404);
  });

  test("a raw axios error from functions.invoke does not carry the token", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/broken`)
      .reply(500, { error: "boom" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(base44.functions.invoke("broken", {}));

    expect(error.response.status).toBe(500);
    expect(error.response.data).toEqual({ error: "boom" });
    expect(logged(error)).not.toContain(USER_TOKEN);
    expect(loggedWithHidden(error)).not.toContain(USER_TOKEN);
    expect(JSON.stringify(error)).not.toContain(USER_TOKEN);
  });

  test("an xhr network error does not keep the request on its event", async () => {
    const client = createAxiosClient({ baseURL: serverUrl, token: USER_TOKEN });
    // As the xhr adapter rejects; React Native's XMLHttpRequest keeps its headers.
    client.defaults.adapter = async (config) => {
      const xhr = { _headers: { authorization: `Bearer ${USER_TOKEN}` } };
      throw Object.assign(
        new AxiosError("Network Error", "ERR_NETWORK", config, xhr),
        { event: { target: xhr } }
      );
    };

    const error = await rejection(client.get("/api/apps/x"));

    expect(loggedWithHidden(error)).not.toContain(USER_TOKEN);
  });

  test("a network error does not carry the token", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Todo/1`)
      .replyWithError({ code: "ECONNRESET", message: "socket hang up" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(base44.entities.Todo.get("1"));

    expect(error.name).toBe("Base44Error");
    expect(loggedWithHidden(error)).not.toContain(USER_TOKEN);
  });

  test("a failed login does not carry the password", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/auth/login`)
      .reply(400, { detail: "Invalid credentials" });
    const base44 = createClient({ serverUrl, appId });

    const error = await rejection(
      base44.auth.loginViaEmailPassword("user@example.com", "PWSECRET", "TURNSTILE")
    );

    expect(loggedWithHidden(error)).not.toContain("PWSECRET");
    expect(loggedWithHidden(error)).not.toContain("TURNSTILE");
    expect(JSON.stringify(error.originalError)).not.toContain("PWSECRET");
    // Non-secret fields stay visible for debugging.
    expect(JSON.parse(error.originalError.config.data)).toEqual({
      email: "user@example.com",
      password: "[REDACTED]",
      turnstile_token: "[REDACTED]",
    });
  });

  test("secret fields in other spellings are redacted from a function payload", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/broken`)
      .reply(500, { error: "boom" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(
      base44.functions.invoke("broken", {
        apiKey: "KEY_ONE",
        clientSecret: "KEY_TWO",
        headers: { "X-API-Key": "KEY_THREE" },
        private_key: "KEY_FOUR",
        passphrase: "KEY_FIVE",
        key: "KEY_SIX",
        stripeKey: "KEY_SEVEN",
        keyword: "keep",
        note: "keep",
      })
    );

    expect(JSON.parse(error.config.data)).toEqual({
      apiKey: "[REDACTED]",
      clientSecret: "[REDACTED]",
      headers: { "X-API-Key": "[REDACTED]" },
      private_key: "[REDACTED]",
      passphrase: "[REDACTED]",
      key: "[REDACTED]",
      stripeKey: "[REDACTED]",
      keyword: "keep",
      note: "keep",
    });
  });

  test("secret fields in a file upload are redacted", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/broken`)
      .reply(500, { error: "boom" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(
      base44.functions.invoke("broken", {
        file: new File(["hello"], "a.txt"),
        apiKey: "UPLOAD_KEY",
        note: "keep",
      })
    );

    expect(loggedWithHidden(error)).not.toContain("UPLOAD_KEY");
    expect(error.config.data.get("apiKey")).toBe("[REDACTED]");
    expect(error.config.data.get("note")).toBe("keep");
  });

  test("secret fields nested in a file upload field are redacted", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/broken`)
      .reply(500, { error: "boom" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const error = await rejection(
      base44.functions.invoke("broken", {
        file: new File(["hello"], "a.txt"),
        config: { apiKey: "NESTED_KEY", region: "eu" },
      })
    );

    expect(loggedWithHidden(error)).not.toContain("NESTED_KEY");
    expect(JSON.parse(error.config.data.get("config")).region).toBe("eu");
  });

  test("a token in the page URL is not kept in the origin header", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Todo/missing`)
      .reply(404, { detail: "Not found" });
    vi.stubGlobal("window", {
      location: { href: "https://app.example/cb?access_token=URL_TOKEN#x" },
    });
    try {
      const client = createAxiosClient({ baseURL: serverUrl, token: USER_TOKEN });

      const error = await rejection(
        client.get(`/api/apps/${appId}/entities/Todo/missing`)
      );

      expect(loggedWithHidden(error)).not.toContain("URL_TOKEN");
      expect(error.originalError.config.headers.get("X-Origin-URL")).toBe(
        "https://app.example/cb"
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("custom credential headers are redacted", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Todo/missing`)
      .reply(404, { detail: "Not found" });
    const base44 = createClient({
      serverUrl,
      appId,
      headers: { "X-API-Key": "HEADER_KEY", Cookie: "session=COOKIE_VALUE" },
    });

    const error = await rejection(base44.entities.Todo.get("missing"));

    expect(loggedWithHidden(error)).not.toContain("HEADER_KEY");
    expect(loggedWithHidden(error)).not.toContain("COOKIE_VALUE");
  });

  test("a body too deep to redact is dropped and the token is still redacted", async () => {
    nock(serverUrl).post("/api/thing").reply(500, {});
    const client = createAxiosClient({
      baseURL: `${serverUrl}/api`,
      token: USER_TOKEN,
      interceptResponses: false,
    });
    const deepJson = "[".repeat(100_000) + "]".repeat(100_000);

    const error = await rejection(
      client.post("/thing", deepJson, { headers: { "Content-Type": "application/json" } })
    );

    expect(error.config.data).toBe("[REDACTED]");
    expect(loggedWithHidden(error)).not.toContain(USER_TOKEN);
  });

  test("a logged error does not carry the Base44-State header", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Todo/missing`)
      .reply(404, { detail: "Not found" });
    const base44 = createClient({
      serverUrl,
      appId,
      headers: { "Base44-State": "STATE_SECRET" },
    });

    const error = await rejection(base44.entities.Todo.get("missing"));

    expect(loggedWithHidden(error)).not.toContain("STATE_SECRET");
  });

  test("the config axios sent is left unchanged", async () => {
    nock(serverUrl).get("/api/thing").reply(500, {});
    const client = createAxiosClient({
      baseURL: `${serverUrl}/api`,
      token: USER_TOKEN,
      interceptResponses: false,
    });
    let sentConfig: any;
    client.interceptors.request.use((config) => {
      sentConfig = config;
      return config;
    });

    const error = await rejection(client.get("/thing"));

    expect(error.config.headers.Authorization).toBe("[REDACTED]");
    expect(error.config.headers["Content-Type"]).toBe("application/json");
    expect(sentConfig.headers.Authorization).toBe(`Bearer ${USER_TOKEN}`);
  });

  test("a non-object rejection reaches the caller unchanged", async () => {
    const client = createAxiosClient({
      baseURL: `${serverUrl}/api`,
      interceptResponses: false,
    });
    client.interceptors.request.use(() => Promise.reject("offline"));

    await expect(client.get("/thing")).rejects.toBe("offline");
  });
});

describe("Credential redaction in functions.invoke responses", () => {
  beforeEach(() => {
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  test("a successful response does not carry the user token", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/ok`)
      .reply(200, { total: 3 }, { "X-Custom": "yes" });
    const base44 = createClient({ serverUrl, appId, token: USER_TOKEN });

    const result = await base44.functions.invoke("ok", {});

    expect(result.data).toEqual({ total: 3 });
    expect(result.status).toBe(200);
    expect(result.headers["x-custom"]).toBe("yes");
    expect(result.config).toBeUndefined();
    expect(result.request).toBeUndefined();
    expect(loggedWithHidden(result)).not.toContain(USER_TOKEN);
  });

  test("a successful service-role response does not carry the service token", async () => {
    nock(serverUrl)
      .post(`/api/apps/${appId}/functions/ok`)
      .reply(200, { ok: true });
    const base44 = createClient({
      serverUrl,
      appId,
      token: USER_TOKEN,
      serviceToken: SERVICE_TOKEN,
    });

    const result = await base44.asServiceRole.functions.invoke("ok", {});

    expect(result.data).toEqual({ ok: true });
    expect(loggedWithHidden(result)).not.toContain(SERVICE_TOKEN);
    expect(loggedWithHidden(result)).not.toContain(USER_TOKEN);
  });
});

describe("failed requests don't expose credentials", () => {
  const appId = "test-app-id";
  const serverUrl = "https://base44.app";
  const token = "user-token-secret-123";
  const serviceToken = "service-token-secret-456";

  afterEach(() => {
    nock.cleanAll();
  });

  const printed = (error: unknown) =>
    [
      inspect(error, { depth: 10 }),
      inspect((error as Base44Error).originalError, { depth: 10 }),
      JSON.stringify((error as Base44Error).originalError),
    ].join("\n");

  test("a logged Base44Error and its original error carry no token", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Task`)
      .query(true)
      .reply(403, { message: "Forbidden" });
    const base44 = createClient({ serverUrl, appId, token });

    const error = await base44.entities.Task.list().catch((e) => e);

    expect(error).toBeInstanceOf(Base44Error);
    expect(error.message).toBe("Forbidden");
    expect(printed(error)).not.toContain(token);
  });

  test("a service-role request leaks neither its token nor the user's", async () => {
    nock(serverUrl)
      .get(`/api/apps/${appId}/entities/Task`)
      .query(true)
      .reply(500, { message: "boom" });
    const base44 = createClient({ serverUrl, appId, token, serviceToken });

    const error = await base44.asServiceRole.entities.Task.list().catch((e) => e);

    const output = printed(error);
    expect(output).not.toContain(token);
    expect(output).not.toContain(serviceToken);
  });
});
