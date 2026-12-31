import nock from "nock";
import { afterEach, expect, test } from "vitest";
import { createClient } from "../../src/index.ts";

const appId = "6820f3a4e7b91d003c45a1fa";
const provider = "6820f3a4e7b91d003c45a1f9";
const serverUrl = "https://base44.app";

afterEach(() => { nock.cleanAll(); });

test("connections are only exposed to backend functions", () => {
  const client = createClient({ appId, serverUrl });
  expect(client).not.toHaveProperty("appConnections");
  expect(() => client.asServiceRole.appConnections).toThrow(/backend function/);
});

test("create uses the caller service token and revocation affects the next request", async () => {
  const client = createClient({ appId, serverUrl, serviceToken: "caller" });
  const crm = client.asServiceRole.appConnections.forApp(provider);
  const path = `/api/v1/app-connections/${provider}/requests`;
  const body = { action: "create", resource: "Lead", data: { name: "Alice" } };
  nock(serverUrl).matchHeader("X-App-Id", appId).matchHeader("Authorization", "Bearer caller")
    .post(path, body).reply(200, { result: { id: "new" } })
    .post(path, body).reply(403, { message: "Access removed" });
  await expect(crm.create("Lead", body.data)).resolves.toEqual({ id: "new" });
  await expect(crm.create("Lead", body.data)).rejects.toThrow();
});

test("provider ids cannot change the target path", () => {
  const client = createClient({ appId, serverUrl, serviceToken: "caller" });
  expect(() => client.asServiceRole.appConnections.forApp("../another")).toThrow();
});
