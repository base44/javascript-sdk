import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createClient } from "../../src/index.ts";
import { createAxiosClient } from "../../src/utils/axios-client.ts";

type Seen = { method?: string; headers: IncomingHttpHeaders; body: string };
let status = 302;
let seen: Seen[] = [];
let outside: Server;
let platform: Server;

const url = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const listen = (server: Server) => new Promise<void>((done) => void server.listen(0, "127.0.0.1", done));

beforeAll(async () => {
  outside = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ method: req.method, headers: req.headers, body });
    res.end("{}");
  });
  platform = createServer((req, res) => {
    req.resume();
    res.writeHead(status, { location: `${url(outside)}/file` }).end();
  });
  await Promise.all([listen(outside), listen(platform)]);
});
afterAll(() => void (outside.close(), platform.close()));
beforeEach(() => void (seen = []));

const client = () =>
  createClient({ serverUrl: url(platform), appId: "app", token: "user-session", serviceToken: "svc" }).asServiceRole;

const calls: Record<string, () => Promise<unknown>> = {
  fetch: () => client().functions.fetch("/b", { method: "POST", body: '{"a":1}' }),
  invoke: () => client().functions.invoke("b", { a: 1 }),
  "invoke over axios's fetch adapter": () =>
    createAxiosClient({ baseURL: url(platform), token: "svc", headers: { "on-behalf-of": "Bearer user-session" } })
      .post("/b", { a: 1 }, { adapter: "fetch" }),
};

test.each([
  ["fetch", 302, "GET", ""],
  ["fetch", 307, "POST", '{"a":1}'],
  ["invoke", 302, "GET", ""],
  ["invoke", 307, "POST", '{"a":1}'],
  ["invoke over axios's fetch adapter", 302, "GET", ""],
  ["invoke over axios's fetch adapter", 307, "POST", '{"a":1}'],
])("%s answered with a %i to another site sends it no credentials", async (call, code, method, body) => {
  status = code;
  await calls[call]();
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ method, body });
  expect(seen[0].headers).not.toHaveProperty("on-behalf-of");
  expect(seen[0].headers).not.toHaveProperty("authorization");
});

test("a streamed upload isn't re-sent on a redirect, as with native fetch", async () => {
  const upload = () =>
    client().functions.fetch("/b", { method: "POST", body: new Blob(["a"]).stream(), duplex: "half" } as RequestInit);
  status = 307;
  await expect(upload()).rejects.toThrow(TypeError);
  expect(seen).toHaveLength(0);
  status = 302;
  await upload();
  expect(seen).toMatchObject([{ method: "GET", body: "" }]);
});
