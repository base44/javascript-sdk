import type { JWSTransactionDecodedPayload } from "@apple/app-store-server-library";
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
  return async (purchase: ApplePurchaseInput) => {
    const tx = await apple.accountTransaction(purchase);
    return verifiedOneTime(tx, products.get(tx.productId ?? ""), environment);
  };
}

/** @internal */
export function verifiedOneTime(
  tx: JWSTransactionDecodedPayload, type: VerifiedApplePurchase["type"] | undefined,
  environment: VerifiedApplePurchase["environment"],
): VerifiedApplePurchase {
  const { productId, transactionId, quantity } = tx;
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
  const originalTransactionId = tx.originalTransactionId ?? (type === "Consumable" ? transactionId : undefined);
  if (!originalTransactionId) throw new Error("Missing original Apple transaction ID.");
  return { transactionId, originalTransactionId, productId, quantity, type, environment };
}
