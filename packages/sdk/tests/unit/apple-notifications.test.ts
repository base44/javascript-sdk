import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { createNotificationVerifier } from "../../src/iap/notifications.js";
import fixture from "./fixtures/apple-notifications.json";

const identity = { bundleId: fixture.app.bundleId, environment: "Sandbox" } as const;
const roots = [Buffer.from(fixture.header.x5c[2], "base64")];
const verify = createNotificationVerifier(identity, roots, false);
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jws = (claims: object, signature: string) => [encode(fixture.header), encode(claims), signature].join(".");

function payload(key: keyof typeof fixture.samples) {
  const sample = fixture.samples[key];
  const signedTransactionInfo = "transaction" in sample
    ? jws({ ...fixture.transaction, ...sample.transaction }, sample.transactionSignature)
    : undefined;
  return jws({ ...sample.notification, version: "2.0", data: { ...fixture.app, signedTransactionInfo } }, sample.signature);
}

describe("App Store Server Notifications", () => {
  it("identifies the refunded credits and uses the notification signing time for ordering", async () => {
    await expect(verify(payload("refund"))).resolves.toEqual({
      notificationUUID: fixture.samples.refund.notification.notificationUUID,
      notificationType: "REFUND", signedDate: 1767225601000, environment: "Sandbox",
      transactionId: "2000000123456790", originalTransactionId: "2000000123456790",
      productId: "store.credits", type: "Consumable", appAccountToken: "315ebeec-72fd-5cd6-a94d-995bf45120a5",
    });
  });

  it("preserves the original purchase across revocation and reversal of a restored unlock", async () => {
    const purchase = { originalTransactionId: "2000000123456789", transactionId: "2000000123456790", type: "Non-Consumable" };
    await expect(verify(payload("revoked"))).resolves.toMatchObject({ ...purchase, notificationType: "REVOKE" });
    await expect(verify(payload("reversal"))).resolves.toMatchObject({
      ...purchase, notificationType: "REFUND_REVERSED", signedDate: 1767225650000,
    });
  });

  it("accepts a reversal for a consumable", async () => {
    await expect(verify(payload("consumableReversal"))).resolves.toMatchObject({
      notificationType: "REFUND_REVERSED", productId: "store.credits", type: "Consumable",
    });
  });

  it("identifies a subscription refund without an account token by its signed transaction", async () => {
    await expect(verify(payload("subscription"))).resolves.toMatchObject({
      notificationType: "REFUND", type: "Auto-Renewable Subscription", originalTransactionId: "2000000123456788",
    });
  });

  it.each(["test", "renewal", "family", "nonRenewing"] as const)("ignores a verified %s notification", async key => {
    await expect(verify(payload(key))).resolves.toBeNull();
  });

  it("checks the signature and app identity even for an Apple test notification", async () => {
    const test = payload("test");
    const other = createNotificationVerifier({ ...identity, bundleId: "com.example.other" }, roots, false);
    await expect(other(test)).rejects.toThrow();
    await expect(verify(test.replace(fixture.samples.test.signature, fixture.samples.refund.signature))).rejects.toThrow();
  });

  it.each([
    "missingTransaction", "badSignature", "wrongBundle", "wrongEnvironment", "stillRevoked", "noRevocation",
    "invalidDate", "missingId", "unknownOwnership",
  ] as const)("rejects a signed notification with invalid data (%s)", async key => {
    await expect(verify(payload(key))).rejects.toThrow();
  });
});
