import { describe, expect, it } from "vitest";
import { verifyNotification } from "../../src/modules/payments/iap/notifications.js";
import { createAppleVerification } from "../../src/modules/payments/iap/verifier.js";
import { signedNotification as payload, trustFixtures } from "./fixtures/apple.js";
import fixture from "./fixtures/apple-notifications.json";

const identity = { bundleId: fixture.app.bundleId, environment: "Sandbox" } as const;
trustFixtures(fixture.header);
const apple = createAppleVerification(identity);
const verify = (payload: string) => verifyNotification(apple, payload);

describe("App Store Server Notifications", () => {
  it("identifies the refunded credits and uses the notification signing time for ordering", async () => {
    await expect(verify(payload("refund"))).resolves.toEqual({
      notificationUUID: fixture.samples.refund.notification.notificationUUID,
      notificationType: "REFUND", signedDate: 1767225601000,
      transactionId: "2000000123456790", originalTransactionId: "2000000123456790",
      productId: "store.credits",
    });
  });

  it("preserves the original purchase across revocation and reversal of a restored unlock", async () => {
    const purchase = { originalTransactionId: "2000000123456789", transactionId: "2000000123456790" };
    await expect(verify(payload("revoked"))).resolves.toMatchObject({ ...purchase, notificationType: "REVOKE" });
    await expect(verify(payload("reversal"))).resolves.toMatchObject({
      ...purchase, notificationType: "REFUND_REVERSED", signedDate: 1767225650000,
    });
  });

  it("accepts a reversal for a consumable", async () => {
    await expect(verify(payload("consumableReversal"))).resolves.toMatchObject({
      notificationType: "REFUND_REVERSED", productId: "store.credits",
    });
  });

  it("identifies a subscription refund without an account token by its signed transaction", async () => {
    await expect(verify(payload("subscription"))).resolves.toMatchObject({
      notificationType: "REFUND", originalTransactionId: "2000000123456788",
    });
  });

  it.each(["test", "renewal", "family", "nonRenewing"] as const)("ignores a verified %s notification", async key => {
    await expect(verify(payload(key))).resolves.toBeNull();
  });

  it("checks the signature and app identity even for an Apple test notification", async () => {
    const test = payload("test");
    const other = createAppleVerification({ ...identity, bundleId: "com.example.other" });
    await expect(verifyNotification(other, test)).rejects.toThrow();
    await expect(verify(test.replace(fixture.samples.test.signature, fixture.samples.refund.signature))).rejects.toThrow();
  });

  it.each([
    "missingTransaction", "badSignature", "wrongBundle", "wrongEnvironment", "stillRevoked", "noRevocation",
    "invalidDate", "missingId", "unknownOwnership",
  ] as const)("rejects a signed notification with invalid data (%s)", async key => {
    await expect(verify(payload(key))).rejects.toThrow();
  });
});
