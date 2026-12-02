import { Buffer } from "node:buffer";
import { generateKeyPairSync } from "node:crypto";
import nock from "nock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscriptionService } from "../../src/iap/subscriptions.js";
import fixture from "./fixtures/apple-subscriptions.json";

const config = {
  environment: "Sandbox", bundleId: "com.example.store", productIds: ["store.monthly", "store.annual"],
  issuerId: "example-issuer", keyId: "example-key", signingKey: "unused by injected status lookup",
} as const;
const roots = [Buffer.from(fixture.header.x5c[2], "base64")];
const { appAccountToken, originalTransactionId, productId, expiresDate } = fixture.transactions.claims;
const account = { originalTransactionId, appAccountToken };
const inactive = { active: false, status: "inactive", productId: null, accessUntil: null };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
type Transaction = keyof typeof fixture.transactions.samples;
type Renewal = keyof typeof fixture.renewals.samples;

function jws(base: object, sample: { claims: object; signature: string }) {
  return [encode(fixture.header), encode({ ...base, ...sample.claims }), sample.signature].join(".");
}

function transaction(sample: Transaction) {
  return jws(fixture.transactions.claims, fixture.transactions.samples[sample]);
}

function item(status: number, current: Transaction = "renewed", renewal: Renewal = "renews") {
  return {
    originalTransactionId, status,
    signedTransactionInfo: transaction(current),
    signedRenewalInfo: jws(fixture.renewals.claims, fixture.renewals.samples[renewal]),
  };
}

function appleResponse(...items: ReturnType<typeof item>[]) {
  return {
    bundleId: config.bundleId, environment: config.environment,
    data: [{ subscriptionGroupIdentifier: fixture.transactions.claims.subscriptionGroupIdentifier, lastTransactions: items }],
  };
}

function service(...items: ReturnType<typeof item>[]) {
  return createSubscriptionService(config, roots, false, async () => appleResponse(...items));
}

describe("auto-renewable iOS subscriptions", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(fixture.now); });
  afterEach(() => { vi.useRealTimers(); });

  it("binds a signed device purchase to its user and returns its original transaction ID", async () => {
    const request = { signedTransaction: transaction("original"), appAccountToken };
    const subscriptions = service();
    await expect(subscriptions.verifyPurchase(request)).resolves.toEqual({
      transactionId: originalTransactionId, originalTransactionId, productId, environment: "Sandbox",
    });
    await expect(subscriptions.verifyPurchase({ ...request, signedTransaction: transaction("otherAccount") })).rejects.toThrow();
    await expect(subscriptions.verifyPurchase({ ...request, signedTransaction: transaction("oneTime") })).rejects.toThrow();
  });

  it("reads the renewed period from Apple after the initial receipt expires, including when renewal is turned off", async () => {
    const lookup = vi.fn(async () => appleResponse(item(1, "renewed", "cancelled")));
    const subscriptions = createSubscriptionService(config, roots, false, lookup);
    await expect(subscriptions.getStatus(account)).resolves.toEqual({ active: true, status: "active", productId, accessUntil: expiresDate });
    expect(lookup).toHaveBeenCalledWith(originalTransactionId);
  });

  it("uses merchant credentials to fetch the original subscription chain from Apple Sandbox", async () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const signingKey = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    nock.disableNetConnect();
    try {
      const apple = nock("https://api.storekit-sandbox.apple.com")
        .matchHeader("authorization", /^Bearer [^.]+\.[^.]+\.[^.]+$/)
        .get(`/inApps/v1/subscriptions/${originalTransactionId}`).query({})
        .reply(200, appleResponse(item(1)));
      const subscriptions = createSubscriptionService({ ...config, signingKey }, roots, false);
      await expect(subscriptions.getStatus(account)).resolves.toMatchObject({ active: true, productId });
      apple.done();
    } finally {
      nock.cleanAll();
      nock.enableNetConnect();
    }
  });

  it("reports the current product after a plan change", async () => {
    await expect(service(item(1, "upgrade")).getStatus(account)).resolves.toMatchObject({ active: true, productId: "store.annual" });
    await expect(service(item(1, "renewed", "changingPlan")).getStatus(account)).resolves.toMatchObject({ active: true, productId });
  });

  it("continues access through the signed grace deadline instead of the previous paid expiry", async () => {
    const deadline = fixture.renewals.samples.grace.claims.gracePeriodExpiresDate;
    const subscriptions = service(item(4, "expired", "grace"));
    await expect(subscriptions.getStatus(account)).resolves.toEqual({ active: true, status: "gracePeriod", productId, accessUntil: deadline });
    vi.setSystemTime(deadline);
    await expect(subscriptions.getStatus(account)).resolves.toEqual({ active: false, status: "expired", productId, accessUntil: null });
  });

  it.each([
    [1, "expired", "expired"], [2, "renewed", "expired"], [3, "renewed", "billingRetry"],
    [5, "renewed", "revoked"], [1, "revoked", "revoked"],
  ] as const)("removes access for status %i and signed transaction %s", async (status, current, expected) => {
    await expect(service(item(status, current)).getStatus(account)).resolves.toEqual({
      active: false, status: expected, productId, accessUntil: null,
    });
  });

  it("isolates the tracked original transaction from other subscriptions in the same Apple account", async () => {
    const other = { ...item(1, "otherOriginal"), originalTransactionId: fixture.transactions.samples.otherOriginal.claims.originalTransactionId };
    await expect(service(other).getStatus(account)).resolves.toEqual(inactive);
    await expect(service(other, item(2)).getStatus(account)).resolves.toMatchObject({ active: false, status: "expired" });
    await expect(service(item(1, "otherOriginal")).getStatus(account)).rejects.toThrow();
    await expect(service(item(1, "otherAccount")).getStatus(account)).rejects.toThrow();
    await expect(service(item(1, "shared")).getStatus(account)).rejects.toThrow();
  });

  it("checks the server environment and catalog before granting access", async () => {
    const unknownProduct = createSubscriptionService({ ...config, productIds: ["store.other"] }, roots, false,
      async () => appleResponse(item(1)));
    await expect(unknownProduct.getStatus(account)).resolves.toEqual(inactive);
    for (const override of [{ bundleId: "com.example.other" }, { environment: "Production" }]) {
      const subscriptions = createSubscriptionService(config, roots, false, async () => ({ ...appleResponse(item(1)), ...override }));
      await expect(subscriptions.getStatus(account)).rejects.toThrow();
    }
    await expect(service({ ...item(1), signedTransactionInfo: "unsigned" }).getStatus(account)).rejects.toThrow();
  });

  it("requires a valid signed renewal for this lineage before granting grace", async () => {
    await expect(service(item(4, "expired", "differentLineage")).getStatus(account)).rejects.toThrow();
    await expect(service({ ...item(4, "expired"), signedRenewalInfo: "invalid" }).getStatus(account)).rejects.toThrow();
  });

  it("propagates an unavailable Apple status lookup", async () => {
    const outage = new Error("Apple status lookup unavailable");
    const subscriptions = createSubscriptionService(config, roots, false, async () => { throw outage; });
    await expect(subscriptions.getStatus(account)).rejects.toThrow(outage.message);
  });
});
