import type { WebhookEventMap, WebhookTestV1Data, WebhookTestV2Data } from "./webhooks.events.generated.js";

export type * from "./webhooks.events.generated.js";

/** Name of a webhook event, such as `app.deleted.v1`. The version is part of the name. */
export type WebhookEventType = keyof WebhookEventMap;

/** The CloudEvents 1.0 envelope every webhook arrives in. Its `data` depends on `type`. */
export interface CloudEvent<TType extends string, TData> {
  /** CloudEvents version. Always `1.0`. */
  specversion: "1.0";
  /** Unique event ID, starting with `evt_`. A redelivery keeps the same ID, so use it to skip events you already handled. */
  id: string;
  /**
   * URL of the workspace the event happened in. An event about an app carries the app's workspace,
   * including when it's sent to the app's own endpoint. An event for a partner profile, which belongs
   * to no workspace, carries the partner profile's URL.
   */
  source: string;
  /** Event type, including its version. */
  type: TType;
  /** The resource the event is about, such as `apps/<app ID>`. */
  subject: string;
  /** When the event happened, as an RFC 3339 timestamp in UTC. */
  time: string;
  /** Content type of `data`. Always `application/json`. */
  datacontenttype: string;
  /** URL of the JSON Schema that describes `data`. */
  dataschema: string;
  /** W3C trace context, when the event was produced inside a trace. */
  traceparent?: string;
  /** W3C trace state, when the event was produced inside a trace. */
  tracestate?: string;
  /** Kind of actor that caused the event. */
  authtype: string;
  /** ID of the actor that caused the event. */
  authid: string;
  /** The event's payload. Its shape depends on `type`. */
  data: TData;
}

/**
 * A webhook event whose type this version of the SDK doesn't know, such as one Base44 added later.
 *
 * The envelope is the same as for every event, but `type` is `"unknown"`, the event's real type is
 * in `name`, and `data` isn't checked, so check a field before using it.
 */
export interface UnknownWebhookEvent extends Omit<CloudEvent<string, Record<string, unknown>>, "type"> {
  /** Always `"unknown"`. Narrows the event to this shape. */
  type: "unknown";
  /** The event's type as Base44 sent it, such as `app.renamed.v1`. */
  name: string;
}

/**
 * A verified webhook event.
 *
 * Check `type` to narrow `data` to that event's payload. An event added to Base44 after this version
 * of the SDK arrives with `type: "unknown"`, its type in `name`, and an unchecked `data`, so check a
 * field before using it. After you upgrade, the event arrives under its own `type`. Answer it with a
 * 2xx too, because Base44 retries any answer that isn't 2xx.
 *
 * @example
 * ```typescript
 * // Narrow an event by type
 * switch (event.type) {
 *   case 'app.deleted.v1':
 *     await removeApp(event.data.app_id);
 *     break;
 *   case 'unknown':
 *     console.log(`Skipping ${event.name}, which this SDK version doesn't know`);
 *     break;
 * }
 * ```
 */
export type WebhookEvent =
  | { [K in WebhookEventType]: CloudEvent<K, WebhookEventMap[K]> }[WebhookEventType]
  | UnknownWebhookEvent;

/** Request headers, as a fetch `Headers` object or a Node.js-style object. Header names are case-insensitive. */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

/** One Ed25519 public key, starting with `whpk_`, or several in an array or separated by commas or whitespace. */
export type WebhookPublicKeys = string | string[];

/** Options for {@linkcode WebhooksModule.verifyEvent | verifyEvent()}. */
export interface VerifyEventOptions {
  /**
   * Public keys of the workspace, app, or partner profile that owns the endpoint.
   *
   * A workspace's endpoint verifies with the workspace's key set, even for events about one of its
   * apps. An app's endpoint verifies with the app's own key set, and so does a Superagent's endpoint,
   * with the agent's ID as the app ID. A partner profile's endpoint verifies with the profile's. Each
   * set is served without authentication, at
   * `https://app.base44.com/api/v1/outbound-webhooks/workspaces/<workspace ID>/keys`,
   * `https://app.base44.com/api/v1/outbound-webhooks/apps/<app ID>/keys`, and
   * `https://app.base44.com/api/v1/outbound-webhooks/partner-profiles/<partner profile ID>/keys`.
   *
   * Pass both the old and the new key while a key rotation is in progress. Missing or malformed keys
   * reject with `WebhookConfigurationError`.
   */
  publicKeys: WebhookPublicKeys;
  /** How far, in seconds, a delivery's timestamp can be from your server's clock. Defaults to `300`. */
  toleranceSeconds?: number;
}

/** An event your callbacks receive. Every event except the test events (`webhook.test.v1`, `webhook.test.v2`), which `createHandler()` answers itself. */
export type DeliveredWebhookEvent = Exclude<
  WebhookEvent,
  CloudEvent<"webhook.test.v1", WebhookTestV1Data> | CloudEvent<"webhook.test.v2", WebhookTestV2Data>
>;

/**
 * Handlers keyed by event type. Each handler receives the event narrowed to its type. The `unknown`
 * key handles every event type this version of the SDK doesn't know.
 */
export type WebhookEventHandlers = {
  [K in DeliveredWebhookEvent["type"]]?: (event: Extract<DeliveredWebhookEvent, { type: K }>) => unknown;
};

/** Options for {@linkcode WebhooksModule.createHandler | createHandler()}. Every callback can be async. */
export interface CreateHandlerOptions extends VerifyEventOptions {
  /** Handlers keyed by event type. Events without a handler, including unknown ones, are still answered 2xx, so Base44 doesn't retry them. */
  on?: WebhookEventHandlers;
  /** Called for every verified event, before its handler in `on`. */
  onEvent?: (event: DeliveredWebhookEvent) => unknown;
  /**
   * Called after `onEvent()` and the event's handler finish without throwing.
   *
   * Return a `Response` to replace the default empty 204.
   */
  onSuccess?: (event: DeliveredWebhookEvent) => Response | void | Promise<Response | void>;
  /**
   * Called when a delivery fails.
   *
   * The handler answers a `WebhookVerificationError` with a 400, and a `WebhookConfigurationError`, a
   * failed body read, or anything a callback throws with a 500. Base44 retries both, because it retries
   * every answer that isn't 2xx. The two codes only differ in Base44's delivery log, where a 400
   * points to the delivery and a 500 points to your server. The `event` argument is set when the
   * delivery verified and a callback failed.
   * Return a `Response` to replace the default answer.
   */
  onError?: (error: unknown, event?: DeliveredWebhookEvent) => Response | void | Promise<Response | void>;
}

/**
 * Webhooks module for receiving and verifying Base44's webhooks.
 *
 * Base44 sends your endpoint a signed event for each event type it selected, and a test event
 * (`webhook.test.v2`, or `webhook.test.v1` for some workspace endpoints) when you add the endpoint. `WebhookEventMap` lists every event type this version
 * knows, with the shape of its `data`. See the
 * [event types](https://docs.base44.com/developers/references/outbound-webhooks/get-started/event-types)
 * for what each one means.
 *
 * An endpoint belongs to a workspace, to one app, or to a partner profile:
 *
 * - **Workspace endpoint**: Receives the workspace's events, including those about any of its apps.
 * - **App endpoint**: Receives only the `app.*` and `chat.*` event types, and only for that app.
 * - **Superagent endpoint**: An endpoint a Superagent registers as its own. Receives only the
 *   `agent_message.*` event types, for that agent's messages. No other endpoint can select them.
 * - **Zapier hook**: An app endpoint the Zapier integration registers. Receives only the
 *   `entity_record.*` event types, for that app's records. No other endpoint can select them, and the
 *   hook's URL must be on Zapier, so your own server doesn't receive them.
 * - **Partner profile endpoint**: Receives only the partner's `contact_request.*` and
 *   `contact_message.*` event types.
 *
 * An event about an app goes to both the app's endpoints and its workspace's endpoints that selected
 * its type, as a separate delivery to each.
 *
 * A deprecated event type's `data` interface and its `WebhookEventMap` entry are marked `@deprecated`.
 * Editors don't flag a `case` label or a handler key, so `verifyEvent()` also logs a warning the
 * first time each deprecated type arrives, saying what replaces it.
 *
 * The module verifies each delivery's signature with the public keys of the endpoint's owner, and
 * returns the event with a typed payload. It runs on Node.js 20 and later and on
 * edge runtimes, and makes no network requests.
 *
 * Use {@linkcode createHandler | createHandler()} for a ready-made route handler, or
 * {@linkcode verifyEvent | verifyEvent()} to handle the request yourself. Base44 delivers each event at
 * least once and in no guaranteed order, so skip events whose `id` you already handled.
 */
export interface WebhooksModule {
  /**
   * Verifies a delivery and returns its event.
   *
   * Pass the request body exactly as received, before any JSON parsing, because the signature covers
   * its exact bytes. Nothing is parsed until the signature checks out.
   *
   * Unlike {@linkcode createHandler | createHandler()}, `verifyEvent()` doesn't answer the request for
   * you. When you add an endpoint, Base44 sends it a test event (`webhook.test.v2`, or `webhook.test.v1`
   * for some workspace endpoints) and activates the endpoint only if you answer with `{ "challenge": event.data.challenge }` within 5 seconds. Answer every
   * other event with a 2xx, or Base44 retries it.
   *
   * @param body - The raw request body, as text or bytes.
   * @param headers - The request headers.
   * @param options - Verification options, including your public keys.
   * @returns A promise that resolves to the verified event.
   * @throws {WebhookVerificationError} The promise rejects with a `WebhookVerificationError` when the delivery can't be trusted. Answer with a 400.
   * @throws {WebhookConfigurationError} The promise rejects with a `WebhookConfigurationError` when the public keys are missing or malformed, or the runtime can't use them. Answer with a 500.
   *
   * @example
   * ```typescript
   * // Verify the request and handle each event type
   * export async function POST(request) {
   *   const rawBody = await request.text();
   *   let event;
   *   try {
   *     event = await platform.webhooks.verifyEvent(rawBody, request.headers, {
   *       publicKeys: process.env.BASE44_WEBHOOK_PUBLIC_KEYS,
   *     });
   *   } catch (error) {
   *     if (error instanceof WebhookVerificationError) return new Response(null, { status: 400 });
   *     throw error;
   *   }
   *
   *   switch (event.type) {
   *     case 'webhook.test.v1':
   *     case 'webhook.test.v2':
   *       // Answer the test event so Base44 activates the endpoint
   *       return Response.json({ challenge: event.data.challenge });
   *     case 'app.deleted.v1':
   *       await removeApp(event.data.app_id);
   *       break;
   *   }
   *   return new Response(null, { status: 204 });
   * }
   * ```
   */
  verifyEvent(body: string | Uint8Array, headers: WebhookHeaders, options: VerifyEventOptions): Promise<WebhookEvent>;

  /**
   * Creates a route handler that verifies deliveries and calls your handlers.
   *
   * The returned function takes a standard Fetch API `Request` and returns a `Response`, so you can
   * use it with any framework built on the Fetch API, such as Next.js route handlers, Hono,
   * Cloudflare Workers, Deno, and Bun. For each request, it reads the raw body and
   * verifies it. It answers the test event itself, and for every other event it calls `onEvent()`,
   * then the event's handler in `on`, then `onSuccess()`.
   *
   * It answers with:
   * - **204**: Event was handled, including events with no handler and unknown events.
   * - **400**: Delivery doesn't verify. Body carries the error code.
   * - **500**: Public keys are misconfigured (`receiver_misconfigured`), body can't be read
   *   (`request_failed`), or a callback throws (`handler_failed`).
   *
   * Base44 retries every answer that isn't 2xx, so it retries both 400 and 500. The two codes only
   * differ in Base44's delivery log, where a 400 points to the delivery and a 500 points to your server.
   *
   * Base44 might deliver the same event more than once, so make your handlers safe to run twice for the
   * same `event.id`.
   *
   * @param options - Your public keys, handlers, and callbacks.
   * @returns A function that takes a `Request` and resolves to the `Response` to send.
   *
   * @example
   * ```typescript
   * // Handle app events in a Next.js route
   * export const POST = platform.webhooks.createHandler({
   *   publicKeys: process.env.BASE44_WEBHOOK_PUBLIC_KEYS,
   *   on: {
   *     'app.deleted.v1': async (event) => removeApp(event.data.app_id),
   *     'app.published.v1': async (event) => refreshApp(event.data.app_id),
   *   },
   *   onError(error, event) {
   *     console.error('Webhook failed', event?.id, error);
   *   },
   * });
   * ```
   */
  createHandler(options: CreateHandlerOptions): (request: Request) => Promise<Response>;
}
