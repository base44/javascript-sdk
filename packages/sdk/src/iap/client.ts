import type { Base44Client } from "../client.types.js";
import type { PaymentsWithIap } from "../modules/payments.types.js";
import { appAccountTokenFor } from "./apple.js";
import { purchaseLedger } from "./ledger.js";
import { notificationEnvironment, verifyNotification } from "./notifications.js";
import { subscriptionStatus } from "./subscriptions.js";
import type { AppleAppIdentity, IapConfig, IapModule } from "./types.js";
import { createAppleVerification, verifiedPurchase } from "./verifier.js";

/**
 * Adds iOS in-app purchases to the request's payments module in backend code.
 * Configure both protected entities from `APPLE_PURCHASE_SCHEMAS` before accepting payments.
 * Keep product settings and credentials on the server.
 *
 * @param base44 - The current request's Base44 client with service role access.
 * @param config - App identity, products, Sandbox users, and any subscription key.
 * @returns A new client with `base44.payments.iap`. The original client is unchanged.
 * @throws {Error} When the client lacks service role access.
 * @throws {TypeError} When the app, products, or subscription credentials are missing or invalid.
 *
 * @example
 * ```typescript
 * // Deliver an authenticated purchase
 * import { createClientFromRequest } from "@base44/sdk";
 * import { withIap } from "@base44/sdk/iap";
 * const base44 = withIap(createClientFromRequest(request), {
 *   bundleId: "com.example.shop", appAppleId: 123456789,
 *   products: { "shop.credits": { type: "Consumable", credits: 10 } },
 * });
 * const { signedTransaction } = await request.json();
 * const acknowledgment = await base44.payments.iap.fulfillPurchase({ signedTransaction });
 * ```
 */
export function withIap(base44: Base44Client, config: IapConfig): Base44Client & { payments: PaymentsWithIap } {
  const { asServiceRole, ...client } = base44;
  const { bundleId, appAppleId, subscriptionKey, sandboxUserIds = [] } = config;
  const products = new Map(Object.entries(config.products));
  if (!products.size || !Array.isArray(sandboxUserIds)) throw new TypeError("Configure products and a sandbox user list.");
  const plans = new Set<string>();
  for (const [id, product] of products) {
    if (!id) throw new TypeError("A product ID is required.");
    switch (product.type) {
      case "Consumable":
        if (!Number.isSafeInteger(product.credits) || product.credits < 1) throw new TypeError("Configure positive credits per pack.");
        break;
      case "Non-Consumable": break;
      case "Auto-Renewable Subscription": plans.add(id); break;
      default: throw new TypeError("Unsupported Apple product type.");
    }
  }

  function services(identity: AppleAppIdentity) {
    const apple = createAppleVerification(identity);
    const getStatus = plans.size ? subscriptionStatus(apple, plans, subscriptionKey) : undefined;
    const ledger = purchaseLedger(asServiceRole.entities, identity);
    return { apple, getStatus, ledger };
  }

  const stores = {
    Production: services({ bundleId, appAppleId, environment: "Production" }),
    Sandbox: services({ bundleId, environment: "Sandbox" }),
  };

  async function currentAccount() {
    const { id } = await client.auth.me();
    const appAccountToken = appAccountTokenFor(id);
    const store = sandboxUserIds.includes(id) ? stores.Sandbox : stores.Production;
    return { appUserId: id, appAccountToken, store };
  }

  const iap: IapModule = {
    async getAccountToken() {
      return (await currentAccount()).appAccountToken;
    },

    async fulfillPurchase({ signedTransaction }) {
      const { appUserId, appAccountToken, store } = await currentAccount();
      const { apple, ledger } = store;
      const tx = await apple.accountTransaction({ signedTransaction, appAccountToken });
      const product = products.get(tx.productId ?? "");
      if (!product) throw new Error("Unknown Apple product.");
      const purchase = verifiedPurchase(tx, product.type);
      const credits = product.type === "Consumable" ? product.credits * purchase.quantity : 0;
      if (!Number.isSafeInteger(credits)) throw new Error("Invalid Apple credit grant.");
      await ledger.grant({ appUserId, ...purchase, credits });
      return { fulfilled: true, transactionId: purchase.transactionId, environment: apple.environment };
    },

    async getEntitlements() {
      const { appUserId, appAccountToken, store } = await currentAccount();
      const { credits, unlocks, subscriptionIds } = await store.ledger.read(appUserId);
      const subscriptions = [];
      // A refund of a previous period must not revoke a later paid renewal.
      for (const originalTransactionId of subscriptionIds) {
        if (!store.getStatus) throw new Error("Configure Apple subscription products and credentials for existing plans.");
        subscriptions.push(await store.getStatus({ originalTransactionId, appAccountToken }));
      }
      return { environment: store.apple.environment, credits, unlocks, subscriptions };
    },

    async handleNotification({ signedPayload }) {
      const store = stores[notificationEnvironment(signedPayload)];
      const event = await verifyNotification(store.apple, signedPayload);
      if (event) await store.ledger.record(event);
    },
  };

  return { ...client, asServiceRole, payments: { ...client.payments, iap } };
}
