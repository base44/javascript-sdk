// Generates src/server/modules/webhooks.events.generated.ts from the published event JSON Schemas.
//
//   npm run generate:webhooks                        # fetch https://base44.com/webhooks/schemas
//   npm run generate:webhooks -- --from <schemas dir> # local apper checkout
//   npm run generate:webhooks -- --openapi <url or file>
//
// The outbound webhooks OpenAPI (WEBHOOKS_OPENAPI_URL, by default production's) says which events are
// deprecated; their types get a `@deprecated` tag, and verifyEvent() warns once when one arrives.
// `--from` changes only where the schemas come from: to try a local deprecation, pass `--openapi` too.
// The notices are kept in scripts/webhook-deprecations.json, so an event that leaves the spec keeps its own.
//
// The event list is scripts/webhook-event-types.json: add a type there and rerun to pick up a new event.
// scripts/webhook-alpha-events.json says which are alpha (both are kept by `npm run sync:webhooks`). An alpha
// event has no published schema: its schema is read from scripts/webhook-alpha-schemas/<type>.json instead,
// and its types are tagged `@alpha`.
//
// Each event type has one schema, at <type>.json. It's open (no `additionalProperties: false`), and an
// additive change (a new optional field, a new enum value) edits it in place; a breaking change ships
// as the next `.vN` type.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "json-schema-to-typescript";
import { deprecations } from "./webhook-deprecations.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "../src/server/modules/webhooks.events.generated.ts");
const fromIndex = process.argv.indexOf("--from");
const source = fromIndex === -1 ? "https://base44.com/webhooks/schemas" : process.argv[fromIndex + 1];
if (!source) throw new Error("--from needs a value");

const openapiIndex = process.argv.indexOf("--openapi");
const openapiSource =
  openapiIndex === -1
    ? (process.env.WEBHOOKS_OPENAPI_URL ?? "https://app.base44.com/api/v1/outbound-webhooks/openapi.json")
    : process.argv[openapiIndex + 1];
if (!openapiSource) throw new Error("--openapi needs a value");

async function readOpenapi() {
  if (!/^https?:/.test(openapiSource)) return JSON.parse(await readFile(openapiSource, "utf8"));
  const response = await fetch(openapiSource);
  if (!response.ok) throw new Error(`GET ${openapiSource} returned ${response.status}`);
  return response.json();
}

const notesFile = path.join(here, "webhook-deprecations.json");
const deprecated = deprecations(await readOpenapi(), JSON.parse(await readFile(notesFile, "utf8")));
const types = JSON.parse(await readFile(path.join(here, "webhook-event-types.json"), "utf8"));
const alphaTypes = JSON.parse(await readFile(path.join(here, "webhook-alpha-events.json"), "utf8"));
const isAlpha = type => alphaTypes.includes(type);
const ALPHA_NOTE = "Alpha: Base44 sends this event, but it isn't a public contract yet and may change or be removed without notice.";

async function load(type) {
  if (isAlpha(type)) return JSON.parse(await readFile(path.join(here, "webhook-alpha-schemas", `${type}.json`), "utf8"));
  if (/^https?:/.test(source)) {
    const response = await fetch(`${source}/${type}.json`);
    if (!response.ok) throw new Error(`${type}: HTTP ${response.status}`);
    return response.json();
  }
  return JSON.parse(await readFile(path.join(source, `${type}.json`), "utf8"));
}

// A new enum value is additive, so it arrives in the same type, and a receiver generated before it
// can get it. Every string enum is typed open: its known values still
// autocomplete and narrow, and `(string & {})` admits the rest.
function openEnums(node) {
  if (Array.isArray(node)) return node.map(openEnums);
  if (!node || typeof node !== "object") return node;
  const copy = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, openEnums(value)]));
  if (Array.isArray(node.enum) && node.enum.every(value => typeof value === "string")) {
    copy.tsType = [...node.enum.map(value => JSON.stringify(value)), "(string & {})"].join(" | ");
  }
  // A nested model's property titles would be exported as type aliases (`Id`), and a `$ref` property's
  // description would be dropped unless the ref is wrapped.
  if (copy.properties) {
    copy.properties = Object.fromEntries(
      Object.entries(copy.properties).map(([key, { title, $ref, ...rest }]) => [key, $ref ? { ...rest, allOf: [{ $ref }] } : rest]),
    );
  }
  return copy;
}

// Events can share a nested model (`TenantType`), and each event's output declares it again. Keep the
// first declaration of each name and drop a repeat; a repeat that differs is a conflict to resolve in
// the schemas.
const declared = new Map();
function declarations(output, type) {
  // Top-level blocks: an optional doc comment, then the `export` it documents.
  const blocks = output.split(/\n(?=\/\*\*|export )/).reduce((all, piece) => {
    if (all.length && all.at(-1).startsWith("/**") && !all.at(-1).includes("\nexport ")) all[all.length - 1] += `\n${piece}`;
    else all.push(piece);
    return all;
  }, []);
  return blocks
    .filter(block => {
      const [, name] = block.match(/^export (?:interface|type) (\w+)/m) ?? [];
      if (!name) return true;
      const shape = block.slice(block.indexOf("\nexport ") + 1).trim();
      if (!declared.has(name)) return declared.set(name, { shape, type }), true;
      if (declared.get(name).shape !== shape) {
        throw new Error(`${type} and ${declared.get(name).type} both declare ${name}, differently`);
      }
      return false;
    })
    .join("\n")
    .replace(/\n?$/, "\n");
}

// "app.created.v1" -> "AppCreatedV1Data"
const dataName = type => type.split(/[._]/).map(part => part[0].toUpperCase() + part.slice(1)).join("") + "Data";

let body = `// Generated by scripts/generate-webhook-types.mjs from the schema of each event
// published at https://base44.com/webhooks/schemas${types.some(isAlpha) ? " (an alpha one's from scripts/webhook-alpha-schemas)" : ""}. Do not edit by hand; run \`npm run generate:webhooks\`.

`;
const docs = {};
for (const type of types) {
  const { $schema, $id, examples, ...schema } = await load(type);
  docs[type] = schema.description.replace(/^The `data` object of `[^`]+`\. /, "").replace(/\*\//g, "* /");
  if (isAlpha(type)) schema.description += `\n\n${ALPHA_NOTE}\n\n@alpha`;
  if (deprecated[type]) schema.description += `\n\n@deprecated ${deprecated[type]}`;
  // A nested model is exported too, and the docs build fails on an undocumented export.
  for (const def of Object.values(schema.$defs ?? {})) def.description ??= `Part of the \`data\` of \`${type}\`.`;
  // The schemas are open so receivers ignore fields added later. A TypeScript interface accepts extra
  // fields anyway, so leave out the index signature that an open schema would get and keep property
  // typos a compile error.
  const output = await compile({ ...openEnums(schema), title: dataName(type) }, dataName(type), {
    bannerComment: "",
    additionalProperties: false,
    format: true,
    strictIndexSignatures: true,
  });
  body += declarations(output, type);
}
body += `/** Every event type Base44 sends, mapped to the shape of its \`data\` object. */\nexport interface WebhookEventMap {\n`;
for (const type of types) {
  const summary = docs[type].split("\n")[0];
  const tags = [
    ...(isAlpha(type) ? [ALPHA_NOTE, "@alpha"] : []),
    ...(deprecated[type] ? [`@deprecated ${deprecated[type]}`] : []),
  ];
  const doc = tags.length ? `/**\n   * ${[summary, ...tags].join("\n   *\n   * ")}\n   */` : `/** ${summary} */`;
  body += `  ${doc}\n  "${type}": ${dataName(type)};\n`;
}
body += "}\n";
body += `\n/** Every event type in {@link WebhookEventMap}, so events from a newer Base44 can be told apart at runtime. @internal */\nexport const WEBHOOK_EVENT_TYPES = ${JSON.stringify(types)} as const;\n`;
const unlisted = alphaTypes.filter(type => !types.includes(type));
if (unlisted.length) throw new Error(`${unlisted.join(", ")}: alpha in scripts/webhook-alpha-events.json, but not in webhook-event-types.json`);
const maturityOf = Object.fromEntries(types.map(type => [type, isAlpha(type) ? "alpha" : "public"]));
body += `\n/** Each event type's maturity: \`alpha\` ones are not a public contract yet; \`public\` ones are beta or ga. @internal */\nexport const WEBHOOK_EVENT_MATURITY: Record<string, "alpha" | "public"> = ${JSON.stringify(maturityOf)};\n`;
body += `\n/** The deprecation notice of each deprecated event type, for verifyEvent()'s warning. @internal */\nexport const WEBHOOK_DEPRECATIONS: Partial<Record<string, string>> = ${JSON.stringify(deprecated)};\n`;

await writeFile(out, body);
await writeFile(notesFile, JSON.stringify(deprecated, null, 2) + "\n");
console.log(`Wrote ${types.length} event types to ${path.relative(process.cwd(), out)}`);
