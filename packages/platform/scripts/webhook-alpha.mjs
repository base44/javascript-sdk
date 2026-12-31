// Reads alpha webhook events for sync-webhook-event-types.mjs. The public outbound webhooks OpenAPI lists the
// beta and ga events in its `webhooks` section; the staff-only alpha spec (/api/alpha/openapi.json) lists the
// alpha ones in a `webhooks` section of the same shape, with their schemas under `components/schemas`.

const SCHEMAS = "#/components/schemas/";

// The alpha event types to keep, in order. `previous` is the committed scripts/webhook-alpha-events.json.
// An event the public spec now lists has been promoted, so it is dropped. One the alpha spec no longer lists
// stays, since the SDK keeps a retired type. With no alpha spec (`alphaSpec` null: no credential, or a 404),
// the previous ones are kept as they are.
export function alphaEvents(publicTypes, alphaSpec, previous = []) {
  const isPublic = type => publicTypes.includes(type);
  const listed = alphaSpec ? Object.keys(alphaSpec.webhooks ?? {}).filter(type => !isPublic(type)) : [];
  return [...previous.filter(type => !isPublic(type)), ...listed.filter(type => !previous.includes(type))];
}

// The JSON Schema of an event's `data`, self-contained: the webhook's request body is the CloudEvents
// envelope, whose `data` refers to the data schema; that schema and every schema it refers to are copied,
// the others into `$defs`.
export function dataSchema(spec, type) {
  const schemas = spec.components?.schemas ?? {};
  const operation = spec.webhooks?.[type]?.post;
  if (!operation) throw new Error(`${type} is not in the spec's webhooks`);
  const envelope = resolve(schemas, operation.requestBody?.content?.["application/json"]?.schema);
  const data = [envelope, ...(envelope?.allOf ?? []).map(part => resolve(schemas, part))]
    .map(part => part?.properties?.data)
    .find(Boolean);
  if (!data?.$ref) throw new Error(`${type}: the request body has no data schema`);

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
  // The generator drops "The `data` object of `<type>`." from the description, and wants the rest.
  const description = (schema.description ?? `The \`data\` object of \`${type}\`.`).replace(/\.?$/, ".");
  const summary = operation.summary ? ` ${operation.summary.replace(/\.?$/, ".")}` : "";
  return rewriteRefs({
    ...schema,
    title: type,
    description: /^The `data` object of `[^`]+`\.$/.test(description) ? description + summary : description,
    ...(Object.keys(rest).length ? { $defs: rest } : {}),
  });
}

function resolve(schemas, node) {
  return node?.$ref ? schemas[refName(node.$ref)] : node;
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
