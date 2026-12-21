import type { Base44Client } from "@base44/sdk";
import { createAppleSubscriptionService, withIap } from "@base44/sdk/iap";

declare const base44: Base44Client;

const store = withIap(base44, {
  bundleId: "com.example.shop",
  appAppleId: 123456789,
  products: { unlock: { type: "Non-Consumable" }, monthly: { type: "Auto-Renewable Subscription" } },
});
store.payments.iap.getAccountToken() satisfies Promise<string>;
store.payments.iap.fulfillPurchase({ signedTransaction: "signed" });
store.payments.iap.getEntitlements();
store.payments.iap.getEntitlements({ environment: "Sandbox" });
store.payments.iap.handleNotification({ signedPayload: "notification" });
store.payments.listPurchases();
store.asServiceRole.payments.listPurchases();

const plan = { environment: "Sandbox", bundleId: "com.example.shop", productIds: ["monthly"] } as const;
createAppleSubscriptionService(plan).verifyPurchase({ signedTransaction: "signed", appAccountToken: "buyer" });
// @ts-expect-error Configure the complete key or omit it for signed transactions.
createAppleSubscriptionService({ ...plan, issuerId: "incomplete" });

// @ts-expect-error Only the client returned by withIap has IAP.
base44.payments.iap;
// @ts-expect-error The buyer must come from the request, not from a service role.
store.asServiceRole.payments.iap;
// @ts-expect-error Enabling IAP does not expose service-role checkout methods.
store.payments.refund;
