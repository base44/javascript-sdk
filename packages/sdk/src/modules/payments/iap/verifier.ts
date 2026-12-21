import type { JWSTransactionDecodedPayload, SignedDataVerifier } from "@apple/app-store-server-library";
import { Buffer } from "node:buffer";
import { validate as isUuid } from "uuid";
import { appleTrust } from "./apple-roots.js";
import type { AppleAppIdentity, AppleOneTimeProductType, ApplePurchaseInput } from "./types.js";

// The untrusted payload selects a verifier. Apple must sign the same environment before any write.
/** @internal */
export function appleEnvironmentHint(payload: string) {
  if (typeof payload !== "string") throw new TypeError("Supply a signed Apple payload.");
  const body = JSON.parse(Buffer.from(payload.split(".")[1], "base64url").toString("utf8"));
  const environment = body?.environment ?? body?.data?.environment ?? body?.summary?.environment ?? body?.appData?.environment;
  return environment === "Sandbox" || body?.externalPurchaseToken?.externalPurchaseId?.startsWith("SANDBOX")
    ? "Sandbox" : "Production";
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
export function verifiedPurchase(tx: JWSTransactionDecodedPayload, type: AppleOneTimeProductType | undefined) {
  const { productId, transactionId } = tx;
  if (!productId || !transactionId || !type || tx.type !== type || isRevoked(tx)) {
    throw new Error("The transaction is not an eligible purchase for this app.");
  }
  const originalTransactionId = tx.originalTransactionId ?? (type === "Consumable" ? transactionId : undefined);
  if (!originalTransactionId) throw new Error("Missing original Apple transaction ID.");
  const quantity = tx.quantity;
  if (quantity === undefined || !Number.isSafeInteger(quantity) || quantity < 1 || (type !== "Consumable" && quantity !== 1)) {
    throw new Error("Invalid Apple purchase quantity.");
  }
  return { transactionId, originalTransactionId, productId, quantity, type };
}

/** @internal */
export function verifiedSubscription(tx: JWSTransactionDecodedPayload, products: ReadonlySet<string>) {
  const { productId, transactionId, originalTransactionId, purchaseDate, expiresDate, signedDate } = tx;
  if (tx.type !== "Auto-Renewable Subscription" || !productId || !products.has(productId) ||
      !transactionId || !originalTransactionId || !isTimestamp(purchaseDate) || !isTimestamp(signedDate) ||
      !isTimestamp(expiresDate) || expiresDate <= purchaseDate) {
    throw new Error("Invalid Apple subscription period.");
  }
  return {
    transactionId, originalTransactionId, productId, purchaseDate, expiresDate, signedDate,
    revoked: isRevoked(tx), isUpgraded: tx.isUpgraded === true,
  };
}

/** @internal */
export function isTimestamp(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}
