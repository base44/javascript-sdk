import { appleRoots } from "./apple-roots.js";
import { createPurchaseClient } from "./client.js";
import type { IapClient, IapClientConfig } from "./purchases.types.js";
import type { ApplePurchaseConfig, ApplePurchaseInput, AppleSubscriptionConfig, AppleSubscriptionService, VerifiedApplePurchase } from "./types.js";
import { createSubscriptionService } from "./subscriptions.js";
import { createVerifier } from "./verifier.js";

export type { AppleAppIdentity, AppleOneTimeProductType, ApplePurchaseConfig, ApplePurchaseInput, AppleSubscriptionAccess, AppleSubscriptionConfig, AppleSubscriptionService, VerifiedApplePurchase, VerifiedAppleSubscription } from "./types.js";

export { appAccountTokenFor } from "./account-token.js";
export { APPLE_PURCHASE_SCHEMAS } from "./schemas.js";
export { createAppleProductCatalog } from "./catalog.js";
export type { AppleProductCatalog, AppleProductCatalogConfig, AppleSubscriptionPeriod } from "./catalog.js";
export type { AppleProduct, ApplePurchaseAcknowledgment, AppleEntitlements, IapClient, IapClientConfig } from "./purchases.types.js";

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
  return createVerifier(config, appleRoots(), true);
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
  return createSubscriptionService(config, appleRoots(), true);
}

/**
 * Creates a server-side client for a branded iOS app. Configure both protected entities
 * from `APPLE_PURCHASE_SCHEMAS` before accepting payments. Create one client per request.
 * @param config - Request client, app identity, server product catalog, test accounts, and any subscription key.
 * @returns A client for checkout, delivery, current access, and App Store notifications.
 * @throws {TypeError} When the app, products, or subscription credentials are missing or invalid.
 * @example
 * ```typescript
 * // Deliver an authenticated purchase
 * import { createClientFromRequest } from "@base44/sdk";
 * import { createIapClient } from "@base44/sdk/iap";
 * const iap = createIapClient({
 *   base44: createClientFromRequest(request),
 *   bundleId: "com.example.shop", appAppleId: 123456789,
 *   products: { "shop.credits": { type: "Consumable", credits: 10 } },
 * });
 * const { signedTransaction } = await request.json();
 * const acknowledgment = await iap.fulfillPurchase({ signedTransaction });
 * ```
 */
export function createIapClient(config: IapClientConfig): IapClient {
  return createPurchaseClient(config, appleRoots(), true);
}
