import { v5 as uuidv5 } from "uuid";
import { subscriptionStatus } from "./subscriptions.js";
import type {
  ApplePurchaseConfig, ApplePurchaseInput, AppleSubscriptionConfig, AppleSubscriptionService, VerifiedApplePurchase,
} from "./types.js";
import { createAppleVerification, verifiedPurchase } from "./verifier.js";

/**
 * Derives a stable StoreKit account token from a Base44 app user ID.
 *
 * @param userId - The current user's ID from an authenticated backend request.
 * @returns The UUID to supply to StoreKit and compare during verification.
 * @throws {TypeError} When the user ID is empty.
 * @example
 * ```typescript
 * // Get an account token for the current user
 * import { appAccountTokenFor } from "@base44/sdk/iap";
 * const user = await base44.auth.me();
 * const appAccountToken = appAccountTokenFor(user.id);
 * ```
 */
export function appAccountTokenFor(userId: string): string {
  if (typeof userId !== "string" || !userId) throw new TypeError("A Base44 app user ID is required.");
  return uuidv5(userId, "8f2b6a1e-4c5d-4e7a-9b3f-6d1a2c8e5f04");
}

/**
 * Creates a server-side verifier for one-time purchases using the [App Store Server Library](https://github.com/apple/app-store-server-library-node).
 * Configure it once per app and environment. Apple checks the certificate chain, signature,
 * bundle ID, and environment, including online certificate revocation checks. A verification
 * error leaves the purchase unfinished. A signed transaction reflects its state when issued.
 * Use App Store Server Notifications for later refunds or revocations.
 *
 * @param config - Trusted app identity, environment, and allowed product IDs and types.
 * @returns An async function that checks a signed transaction against the current user's account token and returns its verified delivery fields.
 * @throws {TypeError} When the app or product configuration is invalid.
 * @example
 * ```typescript
 * // Verify a credit purchase in an authenticated backend function
 * import { appAccountTokenFor, createApplePurchaseVerifier } from "@base44/sdk/iap";
 * const verifyPurchase = createApplePurchaseVerifier({
 *   environment: "Production", bundleId: "com.example.shop", appAppleId: 123456789,
 *   products: { "shop.credits.10": "Consumable" },
 * });
 * const user = await base44.auth.me();
 * const purchase = await verifyPurchase({ signedTransaction, appAccountToken: appAccountTokenFor(user.id) });
 * ```
 */
export function createApplePurchaseVerifier(
  config: ApplePurchaseConfig,
): (purchase: ApplePurchaseInput) => Promise<VerifiedApplePurchase> {
  const apple = createAppleVerification(config);
  const { environment } = config;
  const products = new Map(Object.entries(config.products));
  if (!products.size || [...products].some(([id, type]) => !id || (type !== "Consumable" && type !== "Non-Consumable"))) {
    throw new TypeError("Configure at least one valid one-time product.");
  }
  return async purchase => {
    const tx = await apple.accountTransaction(purchase);
    return { ...verifiedPurchase(tx, products.get(tx.productId ?? "")), environment };
  };
}

/**
 * Creates a server-side service for verifying auto-renewable purchases and checking
 * current access with [Get All Subscription Statuses](https://developer.apple.com/documentation/appstoreserverapi/get-all-subscription-statuses).
 * Keep the In-App Purchase signing key in your backend secrets. Use a separate service and store for Sandbox.
 *
 * @param config - Trusted app identity, allowed subscription products, and App Store Server API credentials.
 * @returns A service for verifying enrollment and retrieving current access for a stored subscription.
 * @throws {TypeError} When the identity, product catalog, or App Store credentials are missing.
 * @example
 * ```typescript
 * // Check a subscription in an authenticated backend function
 * import { appAccountTokenFor, createAppleSubscriptionService } from "@base44/sdk/iap";
 * const subscriptions = createAppleSubscriptionService({
 *   bundleId: "com.example.shop", environment: "Production", appAppleId: 123456789,
 *   productIds: ["shop.pro.monthly"], issuerId, keyId, signingKey,
 * });
 * const user = await base44.auth.me();
 * const access = await subscriptions.getStatus({ originalTransactionId, appAccountToken: appAccountTokenFor(user.id) });
 * ```
 */
export function createAppleSubscriptionService(config: AppleSubscriptionConfig): AppleSubscriptionService {
  const apple = createAppleVerification(config);
  const products = new Set(config.productIds);
  if (!products.size || [...products].some(id => !id)) throw new TypeError("Configure subscription products.");
  return {
    getStatus: subscriptionStatus(apple, products, config),
    async verifyPurchase(input) {
      const tx = await apple.accountTransaction(input);
      const { transactionId, originalTransactionId, productId } = verifiedPurchase(tx, "Auto-Renewable Subscription");
      if (!products.has(productId)) throw new Error("Unknown subscription product.");
      return { transactionId, originalTransactionId, productId, environment: apple.environment };
    },
  };
}
