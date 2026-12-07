#!/usr/bin/env node
// Adds the webhook event types the outbound webhooks AsyncAPI document lists to scripts/webhook-event-types.json,
// with each one's maturity in scripts/webhook-event-maturity.json:
//   npm run sync:webhooks [-- <asyncapi url or file>]
// Then run `npm run generate:webhooks`. The hourly sync-webhook-events workflow does both.
//
// Alpha events are synced too. Production's document leaves them out; one that includes them (dev's, or one
// fetched with WEBHOOKS_ASYNCAPI_TOKEN where Base44 serves alpha to staff) adds them. An alpha event has no
// published schema, so its `data` schema is copied from the document to scripts/webhook-alpha-schemas/.
// The publish workflow refuses a release whose types include an alpha event unless told otherwise.
//
// Only adds. A retired type leaves the document, but endpoints that selected it keep receiving it, so the SDK
// keeps its type, its maturity and, for an alpha one, its schema.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dataSchema, events, maturities } from "./webhook-maturity.mjs";

const source =
  process.argv[2] ??
  process.env.WEBHOOKS_ASYNCAPI_URL ??
  "https://app.base44.com/api/v1/outbound-webhooks/asyncapi.json";
const listFile = new URL("./webhook-event-types.json", import.meta.url);
const maturityFile = new URL("./webhook-event-maturity.json", import.meta.url);
const alphaDir = new URL("./webhook-alpha-schemas/", import.meta.url);

async function readDocument() {
  if (!/^https?:/.test(source)) return JSON.parse(await readFile(source, "utf8"));
  const token = process.env.WEBHOOKS_ASYNCAPI_TOKEN;
  const response = await fetch(source, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  if (!response.ok) throw new Error(`GET ${source} returned ${response.status}`);
  return response.json();
}

const asyncapi = await readDocument();
const listed = events(asyncapi);
if (!listed.length) throw new Error(`${source} lists no events. Kept the committed list.`);

const known = JSON.parse(await readFile(listFile, "utf8"));
const added = listed.map(event => event.type).filter(type => !known.includes(type));
await writeFile(listFile, JSON.stringify([...known, ...added], null, 2) + "\n");

const previous = JSON.parse(await readFile(maturityFile, "utf8").catch(() => "{}"));
const maturity = maturities(asyncapi, previous);
await writeFile(maturityFile, JSON.stringify(maturity, null, 2) + "\n");

await mkdir(alphaDir, { recursive: true });
for (const { type } of listed) {
  const file = new URL(`${type}.json`, alphaDir);
  if (maturity[type] === "alpha") await writeFile(file, JSON.stringify(dataSchema(asyncapi, type), null, 2) + "\n");
  else await rm(file, { force: true }); // Promoted: it now has a published schema.
}

const alpha = listed.filter(event => event.maturity === "alpha").map(event => event.type);
console.log(added.length ? `Added ${added.join(", ")} from ${source}.` : `No new event types at ${source}.`);
if (alpha.length) console.log(`Alpha events: ${alpha.join(", ")}.`);
