import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { createClientFromRequest } from "@base44/sdk";
import {
  APPLE_PURCHASE_SCHEMAS, appAccountTokenFor, createAppleProductCatalog, createAppleSubscriptionService, createIapClient,
} from "@base44/sdk/iap";
import appleFetch from "../../scripts/iap-fetch.mjs";

test("the built server entry exposes the Builder setup and purchase APIs", () => {
  const base44 = createClientFromRequest(new Request("https://example.test", { headers: {
    "Base44-App-Id": "example", "Base44-Service-Authorization": "Bearer test",
  } }));
  const iap = createIapClient({
    base44, bundleId: "com.example.shop", appAppleId: 123456789, products: { credits: { type: "Consumable", credits: 10 } },
  });
  assert.equal(typeof iap.fulfillPurchase, "function");
  assert.equal(typeof iap.handleNotification, "function");
  assert.equal(typeof createAppleProductCatalog, "function");
  assert.deepEqual(APPLE_PURCHASE_SCHEMAS.map(schema => schema.name), ["ApplePurchaseGrant", "ApplePurchaseEvent"]);
});

test("the public ESM import uses the native fetch transport for an authenticated App Store lookup", async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const bundleId = "com.example.test";
  const originalTransactionId = "220000000012345";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).pathname, `/inApps/v1/subscriptions/${originalTransactionId}`);
    assert.ok(options.signal instanceof AbortSignal);
    const bearer = new Headers(options.headers).get("authorization");
    assert.ok(bearer.startsWith("Bearer "));
    const [header, payload, signature] = bearer.slice(7).split(".");
    assert.ok(verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ));
    return Response.json({ bundleId, environment: "Sandbox", data: [] });
  });
  const service = createAppleSubscriptionService({
    environment: "Sandbox", bundleId, productIds: ["demo.monthly"],
    issuerId: "fixture-issuer", keyId: "FIXTURE", signingKey: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
  const result = await service.getStatus({ originalTransactionId, appAccountToken: appAccountTokenFor("account") });
  assert.equal(result.status, "inactive");
  assert.equal(result.active, false);
});

test("Apple's OCSP transport preserves binary response bytes and the requested timeout", async (t) => {
  const timeoutSignal = new AbortController().signal;
  t.mock.method(AbortSignal, "timeout", (milliseconds) => {
    assert.equal(milliseconds, 30000);
    return timeoutSignal;
  });
  const bytes = Uint8Array.of(0x30, 0xff, 0x00);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.signal, timeoutSignal);
    return new Response(bytes);
  });
  const response = await appleFetch("https://example.test/ocsp", { timeout: 30000 });
  assert.deepEqual(await response.buffer(), Buffer.from(bytes));
});
