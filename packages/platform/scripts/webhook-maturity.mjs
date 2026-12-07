// Reads the events the outbound webhooks AsyncAPI document lists, with their maturity, for
// sync-webhook-event-types.mjs. Base44 gives each message `x-base44-event: { maturity }`: alpha, beta
// or ga. The published (production) document leaves alpha events out; a document that includes them
// (dev's) is what lets the sync add one.

const SCHEMAS = "#/components/schemas/";

/** Every event in the document, in order: `{ type, maturity, summary, message }`. */
export function events(asyncapi) {
  return Object.values(asyncapi.components?.messages ?? {}).map(message => ({
    type: message.name,
    maturity: message["x-base44-event"]?.maturity,
    summary: message.summary,
    message,
  }));
}

// The maturity of each event type, by type. `previous` is the committed scripts/webhook-event-maturity.json:
// a type that has left the document keeps its last maturity, since the SDK keeps its type.
export function maturities(asyncapi, previous = {}) {
  const listed = events(asyncapi);
  const names = new Set(listed.map(event => event.type));
  const result = Object.fromEntries(Object.entries(previous).filter(([type]) => !names.has(type)));
  for (const { type, maturity } of listed) {
    if (!maturity) throw new Error(`${type} has no x-base44-event.maturity`);
    result[type] = maturity;
  }
  return result;
}

// The JSON Schema of an event's `data`, self-contained, for an event with no published schema (an alpha
// one). The document's payload is the CloudEvents envelope wrapping `data`; the schemas `data` refers to
// are copied into `$defs`.
export function dataSchema(asyncapi, type) {
  const schemas = asyncapi.components?.schemas ?? {};
  const event = events(asyncapi).find(candidate => candidate.type === type);
  if (!event) throw new Error(`${type} is not in the AsyncAPI document`);
  const envelope = schemas[refName(event.message.payload.$ref)];
  const data = envelope?.allOf?.map(part => part.properties?.data).find(Boolean);
  if (!data?.$ref) throw new Error(`${type}: the payload has no data schema`);

  const root = refName(data.$ref);
  const defs = {};
  const pending = [root];
  while (pending.length) {
    const name = pending.pop();
    if (name in defs) continue;
    if (!schemas[name]) throw new Error(`${type}: ${SCHEMAS}${name} is missing`);
    defs[name] = schemas[name];
    collectRefs(schemas[name], pending);
  }
  const { [root]: schema, ...rest } = defs;
  return rewriteRefs({
    ...schema,
    title: type,
    description: schema.description ?? `${event.summary}.`,
    ...(Object.keys(rest).length ? { $defs: rest } : {}),
  });
}

function refName(ref) {
  if (!ref?.startsWith(SCHEMAS)) throw new Error(`Unexpected $ref ${ref}`);
  return ref.slice(SCHEMAS.length);
}

function collectRefs(node, into) {
  if (Array.isArray(node)) return node.forEach(item => collectRefs(item, into));
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "$ref" && typeof value === "string") into.push(refName(value));
    else collectRefs(value, into);
  }
}

function rewriteRefs(node) {
  if (Array.isArray(node)) return node.map(rewriteRefs);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) =>
      key === "$ref" && typeof value === "string" ? [key, `#/$defs/${refName(value)}`] : [key, rewriteRefs(value)],
    ),
  );
}
