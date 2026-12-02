import { Environment, SignedDataVerifier } from "@apple/app-store-server-library";
import { validate as isUuid } from "uuid";
import type { ApplePurchaseConfig, ApplePurchaseInput, VerifiedApplePurchase } from "./types.js";

/** @internal */
export function createVerifier(config: ApplePurchaseConfig, roots: Buffer[], enableOnlineChecks: boolean) {
  const { bundleId, environment } = config;
  if (!bundleId || (environment !== "Production" && environment !== "Sandbox")) {
    throw new TypeError("Configure a bundle ID and a Production or Sandbox environment.");
  }
  if (environment === "Production" && (!Number.isSafeInteger(config.appAppleId) || config.appAppleId <= 0)) {
    throw new TypeError("Configure a positive numeric App Store app ID for Production.");
  }
  const products = new Map(Object.entries(config.products));
  if (!products.size || [...products].some(([id, type]) => !id || (type !== "Consumable" && type !== "Non-Consumable"))) {
    throw new TypeError("Configure at least one valid one-time product.");
  }
  const verifier = new SignedDataVerifier(
    roots, enableOnlineChecks, environment === "Production" ? Environment.PRODUCTION : Environment.SANDBOX,
    bundleId, config.appAppleId,
  );

  return async ({ signedTransaction, appAccountToken }: ApplePurchaseInput): Promise<VerifiedApplePurchase> => {
    if (!isUuid(appAccountToken) || typeof signedTransaction !== "string" || !signedTransaction) {
      throw new TypeError("A signed transaction and the current user's account UUID are required.");
    }
    const tx = await verifier.verifyAndDecodeTransaction(signedTransaction);
    if (tx.appAccountToken?.toLowerCase() !== appAccountToken.toLowerCase() || tx.inAppOwnershipType !== "PURCHASED") {
      throw new Error("The Apple purchase does not belong to the current user.");
    }
    const { productId, transactionId, quantity } = tx;
    const type = productId && products.get(productId);
    if (!productId || !type || tx.type !== type) {
      throw new Error("The Apple transaction does not match a configured one-time product.");
    }
    if (!transactionId || quantity === undefined || !Number.isSafeInteger(quantity) || quantity < 1 ||
        (type === "Non-Consumable" && quantity !== 1)) {
      throw new Error("The Apple transaction is missing a valid identifier or quantity.");
    }
    if (tx.revocationDate !== undefined || tx.revocationReason !== undefined || tx.revocationType !== undefined ||
        (tx.revocationPercentage ?? 0) > 0) {
      throw new Error("The Apple transaction contains a revocation.");
    }
    return { transactionId, productId, quantity, type, environment };
  };
}
