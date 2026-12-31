import { afterEach, beforeEach, describe, expect, test } from "vitest";
import nock from "nock";
import { createClient } from "../../src/index.ts";

describe("Usage module", () => {
  const appId = "test-app-id";
  const serverUrl = "https://base44.app";
  const serviceToken = "service-token-123";
  let base44: ReturnType<typeof createClient>;

  beforeEach(() => {
    base44 = createClient({ serverUrl, appId, serviceToken });
  });

  afterEach(() => {
    nock.cleanAll();
  });

  test("query sends group_by as repeated keys and a Date as ISO, with the service token", async () => {
    const result = {
      since: "2026-12-01T00:00:00Z",
      until: "2026-12-21T00:00:00Z",
      unit: "integration_credits",
      complete_since: null,
      total: { credits: 3, calls: 2 },
      items: [{ user_id: null, reason: "schedule", date: "2026-12-02", credits: 3, calls: 2 }],
      next_cursor: null,
    };
    const scope = nock(serverUrl)
      .get("/api/v1/app-usage")
      .query((q) =>
        q.since === "2026-12-01T00:00:00.000Z" &&
        JSON.stringify(q.group_by) === JSON.stringify(["user", "day"]) &&
        q.reason === "schedule" &&
        q.limit === "10"
      )
      .matchHeader("Authorization", `Bearer ${serviceToken}`)
      .matchHeader("X-App-Id", appId)
      .reply(200, result);

    const usage = await base44.asServiceRole.usage.query({
      since: new Date("2026-12-01T00:00:00Z"),
      reason: "schedule",
      group_by: ["user", "day"],
      limit: 10,
    });

    expect(usage).toEqual(result);
    expect(scope.isDone()).toBe(true);
  });
});
