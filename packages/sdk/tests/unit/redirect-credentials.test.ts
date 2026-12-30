import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createClient, createClientFromRequest } from "../../src/index.ts";

const appId = "test-app-id";

/** Echoes the headers it received, or redirects to `?to=` when it is given. */
function startServer(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const to = new URL(req.url!, "http://placeholder").searchParams.get("to");
    if (to) {
      res.writeHead(Number(req.headers["x-redirect-status"] ?? 302), {
        Location: to,
      });
      return res.end();
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ method: req.method, headers: req.headers }));
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server))
  );
}

const originOf = (server: http.Server) =>
  `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let app: http.Server;
let other: http.Server;

beforeAll(async () => {
  [app, other] = await Promise.all([startServer(), startServer()]);
});

afterAll(() => {
  app.close();
  other.close();
});

const redirectTo = (target: string) => `?to=${encodeURIComponent(target)}`;

describe("fetchWithAuth following a redirect", () => {
  const serverClient = () =>
    createClientFromRequest(
      new Request(`${originOf(app)}/page`, {
        headers: {
          Authorization: "Bearer caller-user-token",
          "Base44-Service-Authorization": "Bearer service-credential",
          "Base44-App-Id": appId,
          "Base44-Api-Url": originOf(app),
          "Base44-State": "signed-state-jwt",
        },
      })
    );

  const toApp = (path: string, init?: RequestInit) =>
    fetch(new URL(path, originOf(app)), init);

  test("follows a redirect to another origin without the credentials", async () => {
    const response = await serverClient().fetchWithAuth(
      `/hop${redirectTo(`${originOf(other)}/echo`)}`,
      { fetch: toApp }
    );

    expect(response.status).toBe(200);
    const { headers } = await response.json();
    expect(headers["authorization"]).toBeUndefined();
    expect(headers["base44-service-authorization"]).toBeUndefined();
    expect(headers["base44-state"]).toBeUndefined();
    expect(headers["base44-app-id"]).toBe(appId);
  });

  test("keeps the credentials on a redirect within the app's origin", async () => {
    const response = await serverClient().fetchWithAuth(
      `/hop${redirectTo("/echo")}`,
      { fetch: toApp }
    );

    const { headers } = await response.json();
    expect(headers["authorization"]).toBe("Bearer caller-user-token");
    expect(headers["base44-service-authorization"]).toBe(
      "Bearer service-credential"
    );
    expect(headers["base44-state"]).toBe("signed-state-jwt");
  });

  test("does not hand the credentials back when another origin redirects to the app", async () => {
    const backToApp = `${originOf(other)}/hop${redirectTo(`${originOf(app)}/echo`)}`;

    const response = await serverClient().fetchWithAuth(
      `/hop${redirectTo(backToApp)}`,
      { fetch: toApp }
    );

    const { headers } = await response.json();
    expect(headers["base44-service-authorization"]).toBeUndefined();
  });

  test("resends the body on a 307 and drops it on a 303, as fetch does", async () => {
    const post = (status: string) =>
      serverClient().fetchWithAuth(`/hop${redirectTo("/echo")}`, {
        fetch: toApp,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-redirect-status": status,
        },
        body: JSON.stringify({ a: 1 }),
      });

    const kept = await (await post("307")).json();
    expect(kept.method).toBe("POST");
    expect(kept.headers["content-type"]).toBe("application/json");

    const dropped = await (await post("303")).json();
    expect(dropped.method).toBe("GET");
    expect(dropped.headers["content-type"]).toBeUndefined();
  });

  test("returns a redirect from an in-process transport as it is", async () => {
    const inProcess = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: `${originOf(other)}/echo` },
        })
    );

    const response = await serverClient().fetchWithAuth("/hop", {
      fetch: inProcess,
    });

    expect(response.status).toBe(302);
    expect(inProcess).toHaveBeenCalledOnce();
  });

  test("leaves redirect handling to the caller who asks for it", async () => {
    const response = await serverClient().fetchWithAuth(
      `/hop${redirectTo(`${originOf(other)}/echo`)}`,
      { fetch: toApp, redirect: "manual" }
    );

    expect(response.status).toBe(302);
  });
});

describe("API calls following a redirect", () => {
  const clientRedirectedTo = (target: string) =>
    createClient({
      // The API path lands in the unused `x` parameter of the redirect.
      serverUrl: `${originOf(app)}/hop${redirectTo(target)}&x=`,
      appId,
      token: "caller-user-token",
      serviceToken: "service-credential",
      analytics: { enabled: false },
    });

  test("drops the tokens on a redirect to another origin", async () => {
    const client = clientRedirectedTo(`${originOf(other)}/echo`);

    const { headers } = (await client.asServiceRole.entities.Todo.list()) as any;

    expect(headers["authorization"]).toBeUndefined();
    expect(headers["on-behalf-of"]).toBeUndefined();
  });

  test("keeps the tokens on a redirect within the API's origin", async () => {
    const client = clientRedirectedTo(`${originOf(app)}/echo`);

    const { headers } = (await client.asServiceRole.entities.Todo.list()) as any;

    expect(headers["authorization"]).toBe("Bearer service-credential");
    expect(headers["on-behalf-of"]).toBe("Bearer caller-user-token");
  });
});
