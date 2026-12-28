import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { createClient } from "@base44/sdk";

const { version } = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8")
);

test("the built package reports its published version", async (t) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers["x-base44-client"]);
    res.setHeader("Content-Type", "application/json");
    res.end("[]");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const client = createClient({
    serverUrl: `http://127.0.0.1:${server.address().port}`,
    appId: "test-app-id",
    analytics: { enabled: false },
  });
  await client.entities.Todo.list();
  await client.functions.fetch("/hello");

  assert.deepEqual(seen, [`javascript-sdk/${version}`, `javascript-sdk/${version}`]);
});
