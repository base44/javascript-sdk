import { createAppleVerification, isRevoked } from "./signed-data.js";
import type { ApplePurchaseConfig, ApplePurchaseInput, VerifiedApplePurchase } from "./types.js";

/** @internal */
export function createVerifier(config: ApplePurchaseConfig, roots: Buffer[], enableOnlineChecks: boolean) {
  const { environment } = config;
  const apple = createAppleVerification(config, roots, enableOnlineChecks);
  const products = new Map(Object.entries(config.products));
  if (!products.size || [...products].some(([id, type]) => !id || (type !== "Consumable" && type !== "Non-Consumable"))) {
    throw new TypeError("Configure at least one valid one-time product.");
  }
  return async (purchase: ApplePurchaseInput): Promise<VerifiedApplePurchase> => {
    const tx = await apple.accountTransaction(purchase);
    const { productId, transactionId, quantity } = tx;
    const type = productId && products.get(productId);
    if (!productId || !type || tx.type !== type) {
      throw new Error("The Apple transaction does not match a configured one-time product.");
    }
    if (!transactionId || quantity === undefined || !Number.isSafeInteger(quantity) || quantity < 1 ||
        (type === "Non-Consumable" && quantity !== 1)) {
      throw new Error("The Apple transaction is missing a valid identifier or quantity.");
    }
    if (isRevoked(tx)) {
      throw new Error("The Apple transaction contains a revocation.");
    }
    return { transactionId, productId, quantity, type, environment };
  };
}
