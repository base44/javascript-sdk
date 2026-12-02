import type { JWSTransactionDecodedPayload, SignedDataVerifier } from "@apple/app-store-server-library";
import { validate as isUuid } from "uuid";
import type { AppleAppIdentity, ApplePurchaseInput } from "./types.js";

/** @internal */
export function isRevoked(tx: JWSTransactionDecodedPayload): boolean {
  return tx.revocationDate !== undefined || tx.revocationReason !== undefined ||
    tx.revocationType !== undefined || (tx.revocationPercentage ?? 0) > 0;
}

/** @internal */
export function createAppleVerification(identity: AppleAppIdentity, roots: Buffer[], enableOnlineChecks: boolean) {
  const { bundleId, environment, appAppleId } = identity;
  if (!bundleId || (environment !== "Production" && environment !== "Sandbox")) {
    throw new TypeError("Configure a bundle ID and a Production or Sandbox environment.");
  }
  if (environment === "Production" && (!Number.isSafeInteger(appAppleId) || appAppleId <= 0)) {
    throw new TypeError("Configure a positive numeric App Store app ID for Production.");
  }
  let verifier: SignedDataVerifier | undefined;
  async function getVerifier() {
    if (!verifier) {
      // Apple's crypto library needs an active request to initialize in Cloudflare Workers.
      const apple = await import("@apple/app-store-server-library");
      verifier ??= new apple.SignedDataVerifier(
        roots, enableOnlineChecks, environment === "Production" ? apple.Environment.PRODUCTION : apple.Environment.SANDBOX,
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
  return { accountTransaction, getVerifier };
}
