import type { AppStoreServerAPIClient } from "@apple/app-store-server-library";
import { validate as isUuid } from "uuid";
import type { Grant } from "./ledger.js";
import { isRevoked, isTimestamp, type AppleVerification } from "./verifier.js";
import type { AppleSubscriptionAccess, AppleSubscriptionService, IapConfig } from "./types.js";

function denied(status: "billingRetry" | "expired" | "revoked" | "inactive", productId: string | null): AppleSubscriptionAccess {
  return { active: false, status, productId, accessUntil: null };
}

function through(status: "active" | "gracePeriod", productId: string, deadline: number | undefined): AppleSubscriptionAccess {
  if (deadline === undefined || !Number.isSafeInteger(deadline)) throw new Error("Missing Apple access deadline.");
  return deadline > Date.now() ? { active: true, status, productId, accessUntil: deadline } : denied("expired", productId);
}

/** @internal */
export function signedAccess(period: Grant, products: ReadonlySet<string>): AppleSubscriptionAccess {
  const { status, productId, purchaseDate, expiresDate, signedDate } = period;
  if (status === "revoked") return denied("revoked", productId);
  if (status !== "purchased" || !products.has(productId) || !isTimestamp(purchaseDate) || !isTimestamp(signedDate) ||
      !isTimestamp(expiresDate) || purchaseDate > Date.now()) return denied("inactive", productId);
  return through("active", productId, expiresDate);
}

/** @internal */
export function subscriptionStatus(
  apple: AppleVerification, products: ReadonlySet<string>, key: Partial<IapConfig["subscriptionKey"]>,
): AppleSubscriptionService["getStatus"] {
  if (key === undefined) {
    return async () => { throw new TypeError("Live status requires an In-App Purchase key."); };
  }
  if (!key?.signingKey || !key.issuerId || !key.keyId) {
    throw new TypeError("Configure the App Store In-App Purchase key, issuer, and key ID.");
  }
  const { signingKey, issuerId, keyId } = key;
  const { bundleId, environment, appAppleId } = apple;
  let client: AppStoreServerAPIClient | undefined;
  return async ({ originalTransactionId, appAccountToken }) => {
    if (typeof originalTransactionId !== "string" || !/^[0-9]+$/.test(originalTransactionId) || !isUuid(appAccountToken)) {
      throw new TypeError("Supply the stored Apple original transaction ID and the current user's account UUID.");
    }
    const api = await import("@apple/app-store-server-library");
    client ??= new api.AppStoreServerAPIClient(signingKey, keyId, issuerId, bundleId,
      environment === "Production" ? api.Environment.PRODUCTION : api.Environment.SANDBOX);
    const response = await client.getAllSubscriptionStatuses(originalTransactionId);
    if (response.bundleId !== bundleId || response.environment !== environment ||
        (environment === "Production" && response.appAppleId !== appAppleId) || !Array.isArray(response.data)) {
      throw new Error("Unexpected App Store subscription status response.");
    }
    const item = response.data.flatMap(group => group.lastTransactions ?? [])
      .find(last => last.originalTransactionId === originalTransactionId);
    if (!item) return denied("inactive", null);
    if (!item.signedTransactionInfo) throw new Error("Missing signed subscription transaction.");
    const tx = await apple.accountTransaction({ signedTransaction: item.signedTransactionInfo, appAccountToken });
    if (tx.originalTransactionId !== originalTransactionId || tx.type !== "Auto-Renewable Subscription" || !tx.productId) {
      throw new Error("The signed transaction does not match this subscription.");
    }
    const product = tx.productId;
    if (!products.has(product)) return denied("inactive", null);
    const { Status } = api;
    if (isRevoked(tx) || item.status === Status.REVOKED) return denied("revoked", product);
    if (tx.isUpgraded || !isTimestamp(tx.purchaseDate) || tx.purchaseDate > Date.now()) return denied("inactive", product);
    switch (item.status) {
      case Status.ACTIVE: return through("active", product, tx.expiresDate);
      case Status.EXPIRED: return denied("expired", product);
      case Status.BILLING_RETRY: return denied("billingRetry", product);
      case Status.BILLING_GRACE_PERIOD: {
        if (!item.signedRenewalInfo) throw new Error("Missing signed billing grace period.");
        const renewal = await (await apple.getVerifier()).verifyAndDecodeRenewalInfo(item.signedRenewalInfo);
        if (renewal.originalTransactionId !== originalTransactionId || renewal.productId !== product ||
            (renewal.appAccountToken !== undefined && renewal.appAccountToken.toLowerCase() !== appAccountToken.toLowerCase())) {
          throw new Error("The signed renewal does not match this subscription.");
        }
        return through("gracePeriod", product, renewal.gracePeriodExpiresDate);
      }
      default: throw new Error("Unknown App Store subscription status.");
    }
  };
}
