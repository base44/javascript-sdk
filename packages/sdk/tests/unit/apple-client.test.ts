import { Buffer } from "node:buffer";
import { generateKeyPairSync } from "node:crypto";
import nock from "nock";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClientFromRequest } from "../../src/client.js";
import { createPurchaseClient } from "../../src/iap/client.js";
import { APPLE_PURCHASE_SCHEMAS } from "../../src/iap/schemas.js";
import fixture from "./fixtures/apple-notifications.json";

const owner = "example-iap-member";
const server = "https://app.example.test";
const entities = "/api/apps/brand/entities";
const roots = [Buffer.from(fixture.header.x5c[2], "base64")];
const signingKey = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jws = (claims: object, signature: string) => [encode(fixture.header), encode(claims), signature].join(".");

function purchase(key: keyof typeof fixture.device) {
  const { claims, signature } = fixture.device[key];
  return { signedTransaction: jws(claims, signature) };
}

function notification(key: "refund" | "consumableReversal" | "revoked" | "reversal" | "badSignature" | "subscription") {
  const sample = fixture.samples[key];
  const signedTransactionInfo = jws({ ...fixture.transaction, ...sample.transaction }, sample.transactionSignature);
  const data = { ...fixture.app, signedTransactionInfo };
  return { signedPayload: jws({ ...sample.notification, version: "2.0", data }, sample.signature) };
}

function client(userId = owner, sandboxUserIds = [owner]) {
  const base44 = createClientFromRequest(new Request(server, {
    headers: {
      "Base44-Api-Url": server, "Base44-App-Id": "brand", "Base44-Service-Authorization": "Bearer service",
      ...(userId && { Authorization: `Bearer ${userId}` }),
    },
  }));
  return createPurchaseClient({
    base44, bundleId: fixture.app.bundleId, appAppleId: 12345, sandboxUserIds,
    products: {
      "store.credits": { type: "Consumable", credits: 10 },
      "store.unlock": { type: "Non-Consumable" },
      "store.monthly": { type: "Auto-Renewable Subscription" },
    },
    subscriptionKey: { issuerId: "test-issuer", keyId: "TEST", signingKey },
  }, roots, false);
}

function mockEntity(name: string, failNextWrite = false) {
  const rows: Record<string, unknown>[] = [];
  const schema = APPLE_PURCHASE_SCHEMAS.find(definition => definition.name === name)!;
  const api = nock(server).persist().matchHeader("authorization", "Bearer service");
  api.post(`${entities}/${name}`).reply((_, body): nock.ReplyFnResult => {
    if (failNextWrite) {
      failNextWrite = false;
      return [503, { message: "Storage unavailable" }];
    }
    if (typeof body === "string" || schema.required.some(field => typeof body[field] !== schema.properties[field].type)) {
      return [422, { message: "Purchase does not match the published entity schema" }];
    }
    const row = { ...body, id: String(rows.length + 1) };
    rows.push(row);
    return [201, row];
  });
  api.get(`${entities}/${name}/v2/list`).query(true).reply(200, uri => {
    const params = new URL(uri, server).searchParams;
    const query: Record<string, string | { $in: unknown[] }> = JSON.parse(params.get("q")!);
    const found = rows.filter(row => Object.entries(query).every(([field, value]) =>
      typeof value === "object" ? value.$in.includes(row[field]) : row[field] === value,
    ));
    // One row per page exercises ordering and deduplication across cursor boundaries.
    const start = Number(params.get("cursor"));
    const more = start + 1 < found.length;
    return { items: found.slice(start, start + 1), has_more: more, next_cursor: more ? String(start + 1) : null };
  });
}

function store(failFirstGrant = false) {
  mockEntity("ApplePurchaseGrant", failFirstGrant);
  mockEntity("ApplePurchaseEvent");
  return client();
}

describe("branded iOS purchase client", () => {
  beforeEach(() => {
    nock.disableNetConnect();
    for (const id of [owner, "other"]) {
      nock(server).persist().matchHeader("authorization", `Bearer ${id}`).get(`${entities}/User/me`).reply(200, { id });
    }
  });
  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it("acknowledges concurrent deliveries of the same purchase but credits its quantity only once", async () => {
    const iap = store();
    await expect(iap.getAccountToken()).resolves.toBe(fixture.device.paid.claims.appAccountToken);
    const delivered = await Promise.all([iap.fulfillPurchase(purchase("paid")), client().fulfillPurchase(purchase("paid"))]);
    const receipt = { fulfilled: true, transactionId: fixture.device.paid.claims.transactionId, environment: "Sandbox" };
    expect(delivered).toEqual([receipt, receipt]);
    await expect(client().getEntitlements()).resolves.toEqual({
      environment: "Sandbox", credits: 30, unlocks: [], subscriptions: [],
    });
  });

  it("removes credits on a refund and ignores a late duplicate after a reversal", async () => {
    const iap = store();
    const webhook = client("");
    await iap.fulfillPurchase(purchase("paid"));
    await webhook.handleNotification(notification("refund"));
    expect((await iap.getEntitlements()).credits).toBe(0);
    await webhook.handleNotification(notification("consumableReversal"));
    await webhook.handleNotification(notification("refund"));
    expect((await iap.getEntitlements()).credits).toBe(30);
  });

  it("keeps a refund that arrives before the original delivery", async () => {
    const iap = store();
    await client("").handleNotification(notification("refund"));
    await iap.fulfillPurchase(purchase("paid"));
    expect((await iap.getEntitlements()).credits).toBe(0);
  });

  it("honors a later signed reversal when Apple delivers it before the refund", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("paid"));
    await client("").handleNotification(notification("consumableReversal"));
    await client("").handleNotification(notification("refund"));
    expect((await iap.getEntitlements()).credits).toBe(30);
  });

  it("acknowledges the restore ID and reconciles one permanent entitlement by original ID", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("permanent"));
    await expect(iap.fulfillPurchase(purchase("restore"))).resolves.toMatchObject({
      fulfilled: true, transactionId: fixture.device.restore.claims.transactionId,
    });
    expect((await iap.getEntitlements()).unlocks).toEqual(["store.unlock"]);
    await client("").handleNotification(notification("revoked"));
    expect((await iap.getEntitlements()).unlocks).toEqual([]);
    await client("").handleNotification(notification("reversal"));
    expect((await iap.getEntitlements()).unlocks).toEqual(["store.unlock"]);
  });

  it("isolates purchases from other users and from production for the same user", async () => {
    await store().fulfillPurchase(purchase("paid"));
    const other = client("other", [owner, "other"]);
    const production = client(owner, []);
    await expect(other.fulfillPurchase(purchase("paid"))).rejects.toThrow();
    await expect(production.fulfillPurchase(purchase("paid"))).rejects.toThrow();
    await expect(other.getEntitlements()).resolves.toMatchObject({ credits: 0, environment: "Sandbox" });
    await expect(production.getEntitlements()).resolves.toMatchObject({ credits: 0, environment: "Production" });
  });

  it("leaves a failed grant unacknowledged and recovers on redelivery", async () => {
    const iap = store(true);
    await expect(iap.fulfillPurchase(purchase("paid"))).rejects.toThrow("Storage unavailable");
    expect((await iap.getEntitlements()).credits).toBe(0);
    await expect(iap.fulfillPurchase(purchase("paid"))).resolves.toMatchObject({ fulfilled: true });
    expect((await iap.getEntitlements()).credits).toBe(30);
  });

  it("does not acknowledge a schema that drops credits, including on a retry", async () => {
    const iap = client();
    mockEntity("ApplePurchaseEvent");
    const url = `${entities}/ApplePurchaseGrant`;
    const api = nock(server).matchHeader("authorization", "Bearer service");
    let saved: Record<string, unknown>;
    api.get(url + "/v2/list").query(true).reply(200, { items: [] });
    api.post(url).reply((_, body): nock.ReplyFnResult => {
      if (typeof body === "string") throw new TypeError("Expected a grant record.");
      saved = { ...body, credits: undefined };
      return [201, saved];
    });
    api.get(url + "/v2/list").query(true).twice().reply(200, () => ({ items: [saved] }));
    await expect(iap.fulfillPurchase(purchase("paid"))).rejects.toThrow("schemas");
    await expect(iap.fulfillPurchase(purchase("paid"))).rejects.toThrow("schemas");
    await expect(iap.getEntitlements()).rejects.toThrow("schema");
    api.done();
  });

  it("rejects a notification with a bad transaction signature without revoking credits", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("paid"));
    await expect(client("").handleNotification(notification("badSignature"))).rejects.toThrow();
    expect((await iap.getEntitlements()).credits).toBe(30);
  });

  it("lets Apple retry a refund when its first write fails", async () => {
    mockEntity("ApplePurchaseGrant");
    mockEntity("ApplePurchaseEvent", true);
    await client().fulfillPurchase(purchase("paid"));
    await expect(client("").handleNotification(notification("refund"))).rejects.toThrow("Storage unavailable");
    expect((await client().getEntitlements()).credits).toBe(30);
    await client("").handleNotification(notification("refund"));
    expect((await client().getEntitlements()).credits).toBe(0);
  });

  it("authorizes the signed renewal even after Apple refunded an earlier period", async () => {
    await store().fulfillPurchase(purchase("monthly"));
    await client("").handleNotification(notification("subscription"));
    const { originalTransactionId, subscriptionGroupIdentifier, expiresDate } = fixture.device.renewal.claims;
    const renewal = { status: 1, originalTransactionId, signedTransactionInfo: purchase("renewal").signedTransaction };
    const apple = nock("https://api.storekit-sandbox.apple.com")
      .get(`/inApps/v1/subscriptions/${originalTransactionId}`).query({})
      .reply(200, { ...fixture.app, data: [{ subscriptionGroupIdentifier, lastTransactions: [renewal] }] });
    expect((await client().getEntitlements()).subscriptions).toEqual([
      { active: true, status: "active", productId: "store.monthly", accessUntil: expiresDate },
    ]);
    apple.done();
  });
});
