import type { Base44Client } from "../../../client.types.js";
import type { PaymentsWithIap } from "../../payments.types.js";
import { appAccountTokenFor } from "./apple.js";
import { purchaseLedger } from "./ledger.js";
import { verifyNotification } from "./notifications.js";
import { signedAccess, subscriptionStatus } from "./subscriptions.js";
import type { AppleAppIdentity, IapConfig, IapModule } from "./types.js";
import { appleEnvironmentHint, createAppleVerification, verifiedPurchase, verifiedSubscription } from "./verifier.js";

export type * from "./types.js";
export { appAccountTokenFor, createApplePurchaseVerifier, createAppleSubscriptionService } from "./apple.js";
export { createAppleProductCatalog } from "./catalog.js";
export type { AppleProductCatalog, AppleProductCatalogConfig, AppleSubscriptionPeriod } from "./catalog.js";

function schema(name: string, strings: string[], numbers: string[]) {
  const properties: Record<string, { type: "string" | "number" }> = {};
  for (const field of strings) properties[field] = { type: "string" };
  for (const field of numbers) properties[field] = { type: "number" };
  return {
    name, type: "object", properties, required: Object.keys(properties),
    rls: { read: false, create: false, update: false, delete: false },
  };
}

const purchaseFields = ["bundleId", "environment", "transactionId", "originalTransactionId", "productId"];

/**
 * Definitions of the entities that `withIap()` keeps its records in. Save each one in your app's
 * `base44/entities` folder as `<name>.jsonc` before you deploy the backend that uses `withIap()`.
 * For more about entity files, see [Entity schemas](/developers/backend/resources/entities/entity-schemas).
 *
 * - **`ApplePurchaseGrant`**: One record for each credit pack, unlock, or subscription period
 *   delivered to a user. Its fields are `bundleId`, `environment`, `appUserId`, `transactionId`,
 *   `originalTransactionId`, `productId`, `type`, `status`, `quantity`, `credits`, `purchaseDate`,
 *   `expiresDate`, and `signedDate`. Dates are in epoch milliseconds.
 * - **`ApplePurchaseEvent`**: One record for each signed refund or revocation from Apple. Its
 *   fields are `bundleId`, `environment`, `notificationUUID`, `notificationType`, `transactionId`,
 *   `originalTransactionId`, `productId`, and `signedDate`.
 *
 * Every field is required, and only the service role can read or write the records. `withIap()`
 * uses the service role internally, so the app's users never access them directly.
 */
export const APPLE_PURCHASE_SCHEMAS = [
  schema("ApplePurchaseGrant", [...purchaseFields, "appUserId", "type", "status"],
    ["quantity", "credits", "purchaseDate", "expiresDate", "signedDate"]),
  schema("ApplePurchaseEvent", [...purchaseFields, "notificationUUID", "notificationType"], ["signedDate"]),
];

/**
 * Adds iOS in-app purchases to the request's payments module in backend code.
 * Configure both protected entities from `APPLE_PURCHASE_SCHEMAS` before accepting payments.
 * Keep product settings and credentials on the server.
 * This is the usual way to add in-app purchases to a backend.
 *
 * @param base44 - The current request's Base44 client with service role access.
 * @param config - App identity, products, and an optional In-App Purchase key for live status.
 * @returns A new client with `base44.payments.iap`. The original client is unchanged.
 * @throws {Error} When the client lacks service role access.
 * @throws {TypeError} When the app or products are invalid or supplied credentials are incomplete.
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
  const { bundleId, appAppleId, subscriptionKey } = config;
  const products = new Map(Object.entries(config.products));
  if (!products.size) throw new TypeError("Configure at least one product.");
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
    const getStatus = subscriptionKey === undefined ? undefined : subscriptionStatus(apple, plans, subscriptionKey);
    const ledger = purchaseLedger(asServiceRole.entities, identity);
    return { apple, getStatus, ledger };
  }

  const stores = {
    Production: services({ bundleId, appAppleId, environment: "Production" }),
    Sandbox: services({ bundleId, environment: "Sandbox" }),
  };

  async function currentAccount() {
    const { id } = await client.auth.me();
    return { appUserId: id, appAccountToken: appAccountTokenFor(id) };
  }

  const iap: IapModule = {
    async getAccountToken() {
      return (await currentAccount()).appAccountToken;
    },

    async fulfillPurchase({ signedTransaction }) {
      const { appUserId, appAccountToken } = await currentAccount();
      const { apple, ledger } = stores[appleEnvironmentHint(signedTransaction)];
      const tx = await apple.accountTransaction({ signedTransaction, appAccountToken });
      const product = products.get(tx.productId ?? "");
      if (!product) throw new Error("Unknown Apple product.");
      if (product.type === "Auto-Renewable Subscription") {
        await ledger.enroll(appUserId, verifiedSubscription(tx, plans));
      } else {
        const purchase = verifiedPurchase(tx, product.type);
        const credits = product.type === "Consumable" ? product.credits * purchase.quantity : 0;
        if (!Number.isSafeInteger(credits)) throw new Error("Invalid Apple credit grant.");
        await ledger.grant({
          appUserId, ...purchase, credits, purchaseDate: tx.purchaseDate ?? 0, signedDate: tx.signedDate ?? 0,
        });
      }
      return { fulfilled: true, transactionId: tx.transactionId!, environment: apple.environment };
    },

    async getEntitlements({ environment } = { environment: "Production" }) {
      if (environment !== "Production" && environment !== "Sandbox") throw new TypeError("Invalid Apple environment.");
      const { appUserId, appAccountToken } = await currentAccount();
      const store = stores[environment];
      const { credits, unlocks, periods } = await store.ledger.read(appUserId);
      const subscriptions = [];
      for (const [originalTransactionId, period] of periods) {
        subscriptions.push(store.getStatus
          ? await store.getStatus({ originalTransactionId, appAccountToken })
          : signedAccess(period, plans));
      }
      return { environment, credits, unlocks, subscriptions };
    },

    async handleNotification({ signedPayload }) {
      const store = stores[appleEnvironmentHint(signedPayload)];
      const event = await verifyNotification(store.apple, signedPayload, plans);
      if (!event) return;
      if (event.period) await store.ledger.renew(event.period, event.appAccountToken);
      else await store.ledger.record(event);
    },
  };

  return { ...client, asServiceRole, payments: { ...client.payments, iap } };
}
