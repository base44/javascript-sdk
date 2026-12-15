import type { JWSTransactionDecodedPayload, SignedDataVerifier } from "@apple/app-store-server-library";
import { validate as isUuid, v5 as uuidv5 } from "uuid";
import { appleTrust } from "./apple-roots.js";
import type { AppleAppIdentity, AppleProduct, ApplePurchaseConfig, ApplePurchaseInput, VerifiedApplePurchase } from "./types.js";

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

/** @internal */
export function isRevoked(tx: JWSTransactionDecodedPayload): boolean {
  return tx.revocationDate !== undefined || tx.revocationReason !== undefined ||
    tx.revocationType !== undefined || (tx.revocationPercentage ?? 0) > 0;
}

/** @internal */
export function createAppleVerification(identity: AppleAppIdentity) {
  const { bundleId, environment, appAppleId } = identity;
  if (!bundleId || (environment !== "Production" && environment !== "Sandbox")) {
    throw new TypeError("Configure a bundle ID and a Production or Sandbox environment.");
  }
  if (environment === "Production" && (!Number.isSafeInteger(appAppleId) || appAppleId <= 0)) {
    throw new TypeError("Configure a positive numeric App Store app ID for Production.");
  }
  const { roots, online } = appleTrust();
  let verifier: SignedDataVerifier | undefined;
  async function getVerifier() {
    if (!verifier) {
      // Apple's crypto library needs an active request to initialize in Cloudflare Workers.
      const apple = await import("@apple/app-store-server-library");
      verifier ??= new apple.SignedDataVerifier(
        roots, online, environment === "Production" ? apple.Environment.PRODUCTION : apple.Environment.SANDBOX,
        bundleId, appAppleId,
      );
    }
    return verifier;
  }

  async function accountTransaction({ signedTransaction, appAccountToken }: ApplePurchaseInput) {
    if (!isUuid(appAccountToken) || typeof signedTransaction !== "string" || !signedTransaction) {
      throw new TypeError("A signed transaction and the current user's account UUID are required.");
    }
    const tx = await (await getVerifier()).verifyAndDecodeTransaction(signedTransaction);
    if (tx.appAccountToken?.toLowerCase() !== appAccountToken.toLowerCase() || tx.inAppOwnershipType !== "PURCHASED") {
      throw new Error("The Apple purchase does not belong to the current user.");
    }
    return tx;
  }
  return { bundleId, environment, appAppleId, accountTransaction, getVerifier };
}

/** @internal */
export type AppleVerification = ReturnType<typeof createAppleVerification>;

/** @internal */
export function verifiedPurchase<T extends AppleProduct["type"]>(tx: JWSTransactionDecodedPayload, type: T | undefined) {
  const { productId, transactionId } = tx;
  if (!productId || !transactionId || !type || tx.type !== type || isRevoked(tx)) {
    throw new Error("The transaction is not an eligible purchase for this app.");
  }
  const originalTransactionId = tx.originalTransactionId ?? (type === "Consumable" ? transactionId : undefined);
  if (!originalTransactionId) throw new Error("Missing original Apple transaction ID.");
  const quantity = type === "Auto-Renewable Subscription" ? 1 : tx.quantity;
  if (quantity === undefined || !Number.isSafeInteger(quantity) || quantity < 1 || (type !== "Consumable" && quantity !== 1)) {
    throw new Error("Invalid Apple purchase quantity.");
  }
  return { transactionId, originalTransactionId, productId, quantity, type };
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
