import { generateKeyPairSync } from "node:crypto";
import nock from "nock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClientFromRequest } from "../../src/client.js";
import { APPLE_PURCHASE_SCHEMAS, withIap } from "../../src/modules/payments/iap/index.js";
import { purchase, signedNotification, signedSample, trustFixtures } from "./fixtures/apple.js";
import fixture from "./fixtures/apple-notifications.json";

const sandbox = { environment: "Sandbox" } as const;
const owner = "example-iap-member";
const server = "https://app.example.test";
const entities = "/api/apps/brand/entities";
trustFixtures(fixture.header, fixture.periods.header);
const signingKey = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function client(userId = owner, live = false) {
  const base44 = createClientFromRequest(new Request(server, {
    headers: {
      "Base44-Api-Url": server, "Base44-App-Id": "brand", "Base44-Service-Authorization": "Bearer service",
      ...(userId && { Authorization: `Bearer ${userId}` }),
    },
  }));
  return withIap(base44, {
    bundleId: fixture.app.bundleId, appAppleId: 12345,
    products: {
      "store.credits": { type: "Consumable", credits: 10 },
      "store.unlock": { type: "Non-Consumable" },
      "store.monthly": { type: "Auto-Renewable Subscription" },
    },
    subscriptionKey: live ? { issuerId: "test-issuer", keyId: "TEST", signingKey } : undefined,
  }).payments.iap;
}

function notify(key: keyof typeof fixture.samples) {
  return client("").handleNotification({ signedPayload: signedNotification(key) });
}

function notifyPeriod(key: keyof typeof fixture.periods.samples) {
  const { header, samples } = fixture.periods;
  const { transaction, transactionSignature, notification, signature } = samples[key];
  const signedTransactionInfo = signedSample(header, { claims: transaction, signature: transactionSignature }, fixture.device.renewal.claims);
  const claims = { ...notification, version: "2.0", data: { ...fixture.app, signedTransactionInfo } };
  return client("").handleNotification({ signedPayload: signedSample(header, { claims, signature }) });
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
  return rows;
}

function store(failFirstWrite?: "grant" | "event") {
  mockEntity("ApplePurchaseGrant", failFirstWrite === "grant");
  mockEntity("ApplePurchaseEvent", failFirstWrite === "event");
  return client();
}

describe("base44.payments.iap", () => {
  beforeEach(() => {
    nock.disableNetConnect();
    for (const id of [owner, "other"]) {
      nock(server).persist().matchHeader("authorization", `Bearer ${id}`).get(`${entities}/User/me`).reply(200, { id });
    }
  });
  afterEach(() => {
    vi.useRealTimers();
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it("acknowledges concurrent deliveries of the same purchase but credits its quantity only once", async () => {
    const iap = store();
    await expect(iap.getAccountToken()).resolves.toBe(fixture.device.paid.claims.appAccountToken);
    const delivered = await Promise.all([iap.fulfillPurchase(purchase("paid")), client().fulfillPurchase(purchase("paid"))]);
    const receipt = { fulfilled: true, transactionId: fixture.device.paid.claims.transactionId, environment: "Sandbox" };
    expect(delivered).toEqual([receipt, receipt]);
    await expect(client().getEntitlements(sandbox)).resolves.toEqual({
      environment: "Sandbox", credits: 30, unlocks: [], subscriptions: [],
    });
  });

  it("acknowledges a credit pack saved before subscription periods were added without crediting it twice", async () => {
    const grants = mockEntity("ApplePurchaseGrant");
    mockEntity("ApplePurchaseEvent");
    const iap = client();
    await iap.fulfillPurchase(purchase("paid"));
    for (const field of ["purchaseDate", "expiresDate", "signedDate", "status"]) delete grants[0][field];
    await expect(iap.fulfillPurchase(purchase("paid"))).resolves.toMatchObject({ fulfilled: true });
    expect((await iap.getEntitlements(sandbox)).credits).toBe(30);
    expect(grants).toHaveLength(1);
  });

  it("removes credits on a refund and ignores a late duplicate after a reversal", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("paid"));
    await notify("refund");
    expect((await iap.getEntitlements(sandbox)).credits).toBe(0);
    await notify("consumableReversal");
    await notify("refund");
    expect((await iap.getEntitlements(sandbox)).credits).toBe(30);
  });

  it("keeps a refund that arrives before the original delivery", async () => {
    const iap = store();
    await notify("refund");
    await iap.fulfillPurchase(purchase("paid"));
    expect((await iap.getEntitlements(sandbox)).credits).toBe(0);
  });

  it("honors a later signed reversal when Apple delivers it before the refund", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("paid"));
    await notify("consumableReversal");
    await notify("refund");
    expect((await iap.getEntitlements(sandbox)).credits).toBe(30);
  });

  it("acknowledges the restore ID and reconciles one permanent entitlement by original ID", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("permanent"));
    await expect(iap.fulfillPurchase(purchase("restore"))).resolves.toMatchObject({
      fulfilled: true, transactionId: fixture.device.restore.claims.transactionId,
    });
    expect((await iap.getEntitlements(sandbox)).unlocks).toEqual(["store.unlock"]);
    await notify("revoked");
    expect((await iap.getEntitlements(sandbox)).unlocks).toEqual([]);
    await notify("reversal");
    expect((await iap.getEntitlements(sandbox)).unlocks).toEqual(["store.unlock"]);
  });

  it("isolates purchases from other users and from production for the same user", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("paid"));
    const other = client("other");
    await expect(other.fulfillPurchase(purchase("paid"))).rejects.toThrow();
    await expect(other.getEntitlements(sandbox)).resolves.toMatchObject({ credits: 0, environment: "Sandbox" });
    await expect(iap.getEntitlements(sandbox)).resolves.toMatchObject({ credits: 30, environment: "Sandbox" });
    await expect(iap.getEntitlements()).resolves.toMatchObject({ credits: 0, environment: "Production" });
  });

  it("rejects a forged environment before granting a purchase", async () => {
    const iap = store();
    const paid = fixture.device.paid;
    const forged = signedSample(fixture.header, { ...paid, claims: { ...paid.claims, environment: "Production" } });
    await expect(iap.fulfillPurchase({ signedTransaction: forged })).rejects.toThrow();
    expect((await iap.getEntitlements()).credits).toBe(0);
    expect((await iap.getEntitlements(sandbox)).credits).toBe(0);
  });

  it("leaves a failed grant unacknowledged and recovers on redelivery", async () => {
    const iap = store("grant");
    await expect(iap.fulfillPurchase(purchase("paid"))).rejects.toThrow("Storage unavailable");
    expect((await iap.getEntitlements(sandbox)).credits).toBe(0);
    await expect(iap.fulfillPurchase(purchase("paid"))).resolves.toMatchObject({ fulfilled: true });
    expect((await iap.getEntitlements(sandbox)).credits).toBe(30);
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
    await expect(iap.getEntitlements(sandbox)).rejects.toThrow("schema");
    api.done();
  });

  it("rejects a notification with a bad transaction signature without revoking credits", async () => {
    const iap = store();
    await iap.fulfillPurchase(purchase("paid"));
    await expect(notify("badSignature")).rejects.toThrow();
    expect((await iap.getEntitlements(sandbox)).credits).toBe(30);
  });

  it("lets Apple retry a refund when its first write fails", async () => {
    await store("event").fulfillPurchase(purchase("paid"));
    await expect(notify("refund")).rejects.toThrow("Storage unavailable");
    expect((await client().getEntitlements(sandbox)).credits).toBe(30);
    await notify("refund");
    expect((await client().getEntitlements(sandbox)).credits).toBe(0);
  });

  it("uses the newest verified period without a key and stops access at its signed expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { purchaseDate, expiresDate } = fixture.device.renewal.claims;
    vi.setSystemTime(fixture.device.monthly.claims.purchaseDate + 1000);
    const iap = store();
    await iap.fulfillPurchase(purchase("monthly"));
    await iap.fulfillPurchase(purchase("renewal"));
    expect((await iap.getEntitlements(sandbox)).subscriptions[0]).toMatchObject({
      active: true, accessUntil: fixture.device.monthly.claims.expiresDate,
    });
    vi.setSystemTime(purchaseDate);
    await iap.fulfillPurchase(purchase("monthly"));
    await notify("subscription");
    expect((await iap.getEntitlements(sandbox)).subscriptions).toEqual([
      { active: true, status: "active", productId: "store.monthly", accessUntil: expiresDate },
    ]);
    expect((await iap.getEntitlements()).subscriptions).toEqual([]);
    expect((await client("other").getEntitlements(sandbox)).subscriptions).toEqual([]);
    vi.setSystemTime(expiresDate);
    expect((await iap.getEntitlements(sandbox)).subscriptions).toEqual([
      { active: false, status: "expired", productId: "store.monthly", accessUntil: null },
    ]);
  });

  it("renews the enrolled buyer from a signed notification and applies refunds only to that period", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { signedDate, expiresDate } = fixture.device.renewal.claims;
    vi.setSystemTime(signedDate + 10);
    const iap = store();
    await iap.fulfillPurchase(purchase("monthly"));
    const access = async () => (await iap.getEntitlements(sandbox)).subscriptions[0];
    await expect(notifyPeriod("unrelated")).rejects.toThrow("owner");
    expect((await access()).active).toBe(false);
    await notifyPeriod("renew");
    await notifyPeriod("renew");
    expect(await access()).toMatchObject({ active: true, accessUntil: expiresDate });
    await notifyPeriod("refundPeriod");
    await iap.fulfillPurchase(purchase("renewal"));
    expect((await access()).status).toBe("revoked");
    await notifyPeriod("reversePeriod");
    await notifyPeriod("refundPeriod");
    expect(await access()).toMatchObject({ active: true, accessUntil: expiresDate });
  });

  it("does not fall back to a signed period if a configured status lookup fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixture.device.renewal.claims.signedDate);
    await store().fulfillPurchase(purchase("renewal"));
    const { originalTransactionId } = fixture.device.renewal.claims;
    nock("https://api.storekit-sandbox.apple.com")
      .get(`/inApps/v1/subscriptions/${originalTransactionId}`).query({}).replyWithError("Apple unavailable");
    await expect(client(owner, true).getEntitlements(sandbox)).rejects.toThrow("Apple unavailable");
  });

  it("authorizes the signed renewal even after Apple refunded an earlier period", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixture.device.renewal.claims.signedDate);
    await store().fulfillPurchase(purchase("monthly"));
    await notify("subscription");
    const { originalTransactionId, subscriptionGroupIdentifier, expiresDate } = fixture.device.renewal.claims;
    const renewal = { status: 1, originalTransactionId, signedTransactionInfo: purchase("renewal").signedTransaction };
    const apple = nock("https://api.storekit-sandbox.apple.com")
      .get(`/inApps/v1/subscriptions/${originalTransactionId}`).query({})
      .reply(200, { ...fixture.app, data: [{ subscriptionGroupIdentifier, lastTransactions: [renewal] }] });
    expect((await client(owner, true).getEntitlements(sandbox)).subscriptions).toEqual([
      { active: true, status: "active", productId: "store.monthly", accessUntil: expiresDate },
    ]);
    apple.done();
  });
});
