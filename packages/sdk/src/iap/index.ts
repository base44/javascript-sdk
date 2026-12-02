import { v5 as uuidv5 } from "uuid";
import { appleRoots } from "./apple-roots.js";
import type { ApplePurchaseConfig, ApplePurchaseInput, VerifiedApplePurchase } from "./types.js";
import { createVerifier } from "./verifier.js";

export type { AppleOneTimeProductType, ApplePurchaseConfig, ApplePurchaseInput, VerifiedApplePurchase } from "./types.js";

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
  return createVerifier(config, appleRoots(), true);
}
