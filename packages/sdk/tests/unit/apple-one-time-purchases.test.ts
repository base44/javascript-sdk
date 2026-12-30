import { describe, expect, it, vi } from "vitest";
import { appAccountTokenFor, createApplePurchaseVerifier } from "../../src/modules/payments/iap/index.js";
import { purchase, signedSample, trustFixtures } from "./fixtures/apple.js";
import fixture from "./fixtures/apple-one-time-purchases.json";
import restores from "./fixtures/apple-notifications.json";

const account = fixture.claims.appAccountToken;
const config = {
  bundleId: "com.example.store",
  environment: "Sandbox",
  products: { "com.example.credits": "Consumable", "com.example.unlock": "Non-Consumable" },
} as const;

const verifyWithAppleRoots = createApplePurchaseVerifier(config);
trustFixtures(fixture.header, restores.header);
const verifyPurchase = createApplePurchaseVerifier(config);

function proof(sample: keyof typeof fixture.samples = "paid") {
  return {
    signedTransaction: signedSample(fixture.header, fixture.samples[sample], fixture.claims),
    appAccountToken: account,
  };
}

describe("one-time iOS purchase verification", () => {
  it("loads Apple's library during verification so the factory can run at Worker startup", async ({ onTestFinished }) => {
    vi.resetModules();
    let appleLoaded = false;
    vi.doMock(import("@apple/app-store-server-library"), async importOriginal => {
      appleLoaded = true;
      return importOriginal();
    });
    onTestFinished(() => {
      vi.doUnmock("@apple/app-store-server-library");
      vi.resetModules();
    });
    const sdk = await import("../../src/modules/payments/iap/index.js");
    const verify = sdk.createApplePurchaseVerifier(config);
    expect(appleLoaded).toBe(false);
    await expect(verify(proof())).rejects.toThrow();
    expect(appleLoaded).toBe(true);
  });

  it("keeps the existing UUIDv5 mapping for the exact app user ID", () => {
    expect(appAccountTokenFor("example-iap-member")).toBe("315ebeec-72fd-5cd6-a94d-995bf45120a5");
    expect(appAccountTokenFor("Example-Iap-Member")).not.toBe(account);
  });

  it.each(["Xcode", "LocalTesting"])("rejects unsigned Apple test environment %s", environment => {
    // @ts-expect-error JavaScript callers can supply an unsupported environment.
    expect(() => createApplePurchaseVerifier({ ...config, environment })).toThrow();
  });

  it("returns the same signed transaction and quantity on recovery", async () => {
    const request = { ...proof(), appAccountToken: account.toUpperCase() };
    const expected = {
      transactionId: "2000000123456789", originalTransactionId: "2000000123456789", productId: "com.example.credits", quantity: 3,
      type: "Consumable", environment: "Sandbox",
    };
    await expect(verifyPurchase(request)).resolves.toEqual(expected);
    await expect(verifyPurchase(request)).resolves.toEqual(expected);
  });

  it("keeps the original purchase ID and the current transaction ID on restore", async () => {
    const { claims } = restores.device.restore;
    const verify = createApplePurchaseVerifier({
      ...config, bundleId: restores.app.bundleId, products: { [claims.productId]: "Non-Consumable" },
    });
    await expect(verify({ ...purchase("restore"), appAccountToken: claims.appAccountToken })).resolves.toMatchObject({
      transactionId: claims.transactionId, originalTransactionId: claims.originalTransactionId,
    });
  });

  it("requires the original ID to correlate permanent unlocks with later refunds", async () => {
    await expect(verifyPurchase(proof("permanent"))).rejects.toThrow("original Apple transaction ID");
  });

  it("rejects another account's purchase and a catalog type mismatch", async () => {
    await expect(verifyPurchase({
      ...proof(), appAccountToken: appAccountTokenFor("another-member"),
    })).rejects.toThrow();

    const wrongType = createApplePurchaseVerifier({
      ...config, products: { "com.example.credits": "Non-Consumable" },
    });
    await expect(wrongType(proof())).rejects.toThrow();
  });

  it("requires the configured bundle, environment, and product", async () => {
    for (const other of [
      { ...config, bundleId: "com.example.other" },
      { ...config, environment: "Production" as const, appAppleId: 123456789 },
      { ...config, products: { "com.example.other": "Consumable" as const } },
    ]) {
      await expect(createApplePurchaseVerifier(other)(proof())).rejects.toThrow();
    }
  });

  it.each(["revoked", "familyShared", "noUnits", "fractional", "missingId", "subscription"] as const)(
    "rejects the signed %s transaction",
    async (sample) => { await expect(verifyPurchase(proof(sample))).rejects.toThrow(); },
  );

  it("verifies the signature and pins Apple's trust roots in the public entry point", async () => {
    const request = proof();
    const [header, payload] = request.signedTransaction.split(".");
    await expect(verifyPurchase({
      ...request, signedTransaction: [header, payload, fixture.samples.revoked.signature].join("."),
    })).rejects.toThrow();
    await expect(verifyWithAppleRoots(request)).rejects.toThrow();
  });
});
