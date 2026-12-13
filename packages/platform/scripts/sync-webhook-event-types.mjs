#!/usr/bin/env node
// Adds the webhook event types Base44 publishes to scripts/webhook-event-types.json:
//   npm run sync:webhooks [-- <public openapi url or file> [<alpha openapi url or file>]]
// Then run `npm run generate:webhooks`. The hourly sync-webhook-events workflow does both.
//
// The public outbound webhooks OpenAPI lists the beta and ga events. The alpha ones come from the staff-only
// alpha spec (/api/alpha/openapi.json), read with BASE44_STAFF_API_TOKEN as the bearer token; they're kept in
// scripts/webhook-alpha-events.json and tagged `@alpha`, with their `data` schema copied to
// scripts/webhook-alpha-schemas/<type>.json since they have no published one. With no token, or a 404, only
// the public events are synced. The publish workflow refuses a release with alpha events unless told otherwise.
//
// Only adds. A retired type leaves the spec, but endpoints that selected it keep receiving it, so the SDK
// keeps its type and, for an alpha one, its schema.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { alphaEvents, dataSchema } from "./webhook-alpha.mjs";

const publicSource =
  process.argv[2] ?? process.env.WEBHOOKS_OPENAPI_URL ?? "https://app.base44.com/api/v1/outbound-webhooks/openapi.json";
const alphaSource = process.argv[3] ?? process.env.WEBHOOKS_ALPHA_OPENAPI_URL ?? "https://app.base44.com/api/alpha/openapi.json";
const listFile = new URL("./webhook-event-types.json", import.meta.url);
const alphaFile = new URL("./webhook-alpha-events.json", import.meta.url);
const alphaDir = new URL("./webhook-alpha-schemas/", import.meta.url);

const warn = message => console.log(`::warning::${message}`);
const isUrl = source => /^https?:/.test(source);

async function readPublic() {
  if (!isUrl(publicSource)) return JSON.parse(await readFile(publicSource, "utf8"));
  const response = await fetch(publicSource);
  if (!response.ok) throw new Error(`GET ${publicSource} returned ${response.status}`);
  return response.json();
}

// The alpha spec, or null to sync the public events only.
async function readAlpha() {
  if (!isUrl(alphaSource)) return JSON.parse(await readFile(alphaSource, "utf8"));
  const token = process.env.BASE44_STAFF_API_TOKEN;
  if (!token) {
    warn(`No BASE44_STAFF_API_TOKEN, so no alpha events: ${alphaSource} is staff only. Synced the public events.`);
    return null;
  }
  const response = await fetch(alphaSource, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 404) {
    warn(`GET ${alphaSource} returned 404 (not a staff token?), so no alpha events. Synced the public events.`);
    return null;
  }
  if (!response.ok) throw new Error(`GET ${alphaSource} returned ${response.status}`);
  const spec = await response.json();
  if (!spec.webhooks) {
    warn(`${alphaSource} has no webhooks section, so no alpha events. Synced the public events.`);
    return null;
  }
  return spec;
}

const publicTypes = Object.keys((await readPublic()).webhooks ?? {});
if (!publicTypes.length) throw new Error(`${publicSource} has no webhooks section. Kept the committed list.`);
const alphaSpec = await readAlpha();

const previousAlpha = JSON.parse(await readFile(alphaFile, "utf8"));
const alpha = alphaEvents(publicTypes, alphaSpec, previousAlpha);
await writeFile(alphaFile, JSON.stringify(alpha, null, 2) + "\n");

const known = JSON.parse(await readFile(listFile, "utf8"));
const added = [...publicTypes, ...alpha].filter((type, index, all) => !known.includes(type) && all.indexOf(type) === index);
await writeFile(listFile, JSON.stringify([...known, ...added], null, 2) + "\n");

await mkdir(alphaDir, { recursive: true });
for (const type of alpha) {
  if (alphaSpec?.webhooks?.[type]) {
    await writeFile(new URL(`${type}.json`, alphaDir), JSON.stringify(dataSchema(alphaSpec, type), null, 2) + "\n");
  }
}
for (const type of previousAlpha.filter(type => !alpha.includes(type))) {
  await rm(new URL(`${type}.json`, alphaDir), { force: true }); // Promoted: it now has a published schema.
}

console.log(added.length ? `Added ${added.join(", ")}.` : "No new event types.");
if (alpha.length) console.log(`Alpha events: ${alpha.join(", ")}.`);
