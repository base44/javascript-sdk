import { inspect } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import nock from "nock";
import { Base44Error, createClient } from "../../src/index.ts";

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
