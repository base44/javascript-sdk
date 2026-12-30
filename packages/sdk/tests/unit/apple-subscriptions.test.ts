import { generateKeyPairSync } from "node:crypto";
import nock from "nock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppleSubscriptionService } from "../../src/modules/payments/iap/index.js";
import { signedSample, trustFixtures } from "./fixtures/apple.js";
import fixture from "./fixtures/apple-subscriptions.json";

const config = {
  environment: "Sandbox", bundleId: "com.example.store", productIds: ["store.monthly", "store.annual"],
  issuerId: "example-issuer", keyId: "example-key",
  signingKey: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
} as const;
const { header, transactions, renewals } = fixture;
trustFixtures(header);
const { appAccountToken, originalTransactionId, productId, expiresDate } = transactions.claims;
const account = { originalTransactionId, appAccountToken };
const inactive = { active: false, status: "inactive", productId: null, accessUntil: null };
type Transaction = keyof typeof transactions.samples;
type Renewal = keyof typeof renewals.samples;

function transaction(sample: Transaction) {
  return signedSample(header, transactions.samples[sample], transactions.claims);
}

function item(status: number, current: Transaction = "renewed", renewal: Renewal = "renews") {
  return {
    originalTransactionId, status,
    signedTransactionInfo: transaction(current),
    signedRenewalInfo: signedSample(header, renewals.samples[renewal], renewals.claims),
  };
}

function appleResponse(...items: ReturnType<typeof item>[]) {
  return {
    bundleId: config.bundleId, environment: config.environment,
    data: [{ subscriptionGroupIdentifier: transactions.claims.subscriptionGroupIdentifier, lastTransactions: items }],
  };
}

function lookup() {
  return nock("https://api.storekit-sandbox.apple.com")
    .matchHeader("authorization", /^Bearer [^.]+\.[^.]+\.[^.]+$/)
    .get(`/inApps/v1/subscriptions/${originalTransactionId}`).query({});
}

function service(...items: ReturnType<typeof item>[]) {
  lookup().reply(200, appleResponse(...items));
  return createAppleSubscriptionService(config);
}

describe("auto-renewable iOS subscriptions", () => {
  beforeEach(() => {
    nock.disableNetConnect();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixture.now);
  });
  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
    vi.useRealTimers();
  });

  it("binds a signed device purchase to its user and returns its original transaction ID", async () => {
    const request = { signedTransaction: transaction("original"), appAccountToken };
    const { environment, bundleId, productIds } = config;
    const subscriptions = createAppleSubscriptionService({ environment, bundleId, productIds });
    await expect(subscriptions.verifyPurchase(request)).resolves.toEqual({
      ...transactions.samples.original.claims, revoked: false, isUpgraded: false,
      transactionId: originalTransactionId, originalTransactionId, productId, environment: "Sandbox",
    });
    await expect(subscriptions.getStatus(account)).rejects.toThrow("In-App Purchase key");
    await expect(subscriptions.verifyPurchase({ ...request, signedTransaction: transaction("revoked") }))
      .resolves.toMatchObject({ revoked: true });
    expect(() => createAppleSubscriptionService({ ...config, signingKey: "" })).toThrow("In-App Purchase key");
    await expect(subscriptions.verifyPurchase({ ...request, signedTransaction: transaction("otherAccount") })).rejects.toThrow();
    await expect(subscriptions.verifyPurchase({ ...request, signedTransaction: transaction("oneTime") })).rejects.toThrow();
  });

  it("reads the renewed period from Apple after the initial receipt expires, including when renewal is turned off", async () => {
    const subscriptions = service(item(1, "renewed", "cancelled"));
    await expect(subscriptions.getStatus(account)).resolves.toEqual({ active: true, status: "active", productId, accessUntil: expiresDate });
  });

  it("uses merchant credentials to fetch the original subscription chain from Apple Sandbox", async () => {
    const apple = lookup().reply(200, appleResponse(item(1)));
    await expect(createAppleSubscriptionService(config).getStatus(account)).resolves.toMatchObject({ active: true, productId });
    apple.done();
  });

  it("waits for a future signed period to start even if Apple reports it as active", async () => {
    vi.setSystemTime(transactions.claims.purchaseDate - 1);
    await expect(service(item(1)).getStatus(account)).resolves.toMatchObject({ active: false });
  });

  it("reports the current product after a plan change", async () => {
    await expect(service(item(1, "upgrade")).getStatus(account)).resolves.toMatchObject({ active: true, productId: "store.annual" });
    await expect(service(item(1, "renewed", "changingPlan")).getStatus(account)).resolves.toMatchObject({ active: true, productId });
  });

  it("continues access through the signed grace deadline instead of the previous paid expiry", async () => {
    const deadline = renewals.samples.grace.claims.gracePeriodExpiresDate;
    lookup().twice().reply(200, appleResponse(item(4, "expired", "grace")));
    const subscriptions = createAppleSubscriptionService(config);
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
    const other = { ...item(1, "otherOriginal"), originalTransactionId: transactions.samples.otherOriginal.claims.originalTransactionId };
    await expect(service(other).getStatus(account)).resolves.toEqual(inactive);
    await expect(service(other, item(2)).getStatus(account)).resolves.toMatchObject({ active: false, status: "expired" });
    await expect(service(item(1, "otherOriginal")).getStatus(account)).rejects.toThrow();
    await expect(service(item(1, "otherAccount")).getStatus(account)).rejects.toThrow();
    await expect(service(item(1, "shared")).getStatus(account)).rejects.toThrow();
  });

  it("checks the server environment and catalog before granting access", async () => {
    lookup().reply(200, appleResponse(item(1)));
    const unknownProduct = createAppleSubscriptionService({ ...config, productIds: ["store.other"] });
    await expect(unknownProduct.getStatus(account)).resolves.toEqual(inactive);
    for (const override of [{ bundleId: "com.example.other" }, { environment: "Production" }]) {
      lookup().reply(200, { ...appleResponse(item(1)), ...override });
      const subscriptions = createAppleSubscriptionService(config);
      await expect(subscriptions.getStatus(account)).rejects.toThrow();
    }
    await expect(service({ ...item(1), signedTransactionInfo: "unsigned" }).getStatus(account)).rejects.toThrow();
  });

  it("requires a valid signed renewal for this lineage before granting grace", async () => {
    await expect(service(item(4, "expired", "differentLineage")).getStatus(account)).rejects.toThrow();
    await expect(service({ ...item(4, "expired"), signedRenewalInfo: "invalid" }).getStatus(account)).rejects.toThrow();
  });

  it("propagates an unavailable Apple status lookup", async () => {
    lookup().replyWithError("Apple status lookup unavailable");
    await expect(createAppleSubscriptionService(config).getStatus(account)).rejects.toThrow("Apple status lookup unavailable");
  });
});
