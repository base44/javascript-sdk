import type { AppStoreServerAPIClient, JWSTransactionDecodedPayload, StatusResponse } from "@apple/app-store-server-library";
import { validate as isUuid } from "uuid";
import { createAppleVerification, isRevoked } from "./signed-data.js";
import type { AppleSubscriptionAccess, AppleSubscriptionConfig, AppleSubscriptionService } from "./types.js";

function denied(status: "billingRetry" | "expired" | "revoked" | "inactive", productId: string | null): AppleSubscriptionAccess {
  return { active: false, status, productId, accessUntil: null };
}

function through(status: "active" | "gracePeriod", productId: string, deadline: number | undefined): AppleSubscriptionAccess {
  if (deadline === undefined || !Number.isSafeInteger(deadline)) throw new Error("Missing Apple access deadline.");
  return deadline > Date.now() ? { active: true, status, productId, accessUntil: deadline } : denied("expired", productId);
}

/** @internal */
export function verifiedSubscription(
  tx: JWSTransactionDecodedPayload, products: ReadonlySet<string>, environment: AppleSubscriptionConfig["environment"],
) {
  const { transactionId, originalTransactionId, productId } = tx;
  if (!transactionId || !originalTransactionId || !productId || !products.has(productId) ||
      tx.type !== "Auto-Renewable Subscription" || isRevoked(tx)) {
    throw new Error("The transaction is not an eligible subscription for this app.");
  }
  return { transactionId, originalTransactionId, productId, environment };
}

/** @internal */
export function createSubscriptionService(
  config: AppleSubscriptionConfig, roots: Buffer[], enableOnlineChecks: boolean,
  lookup?: (originalTransactionId: string) => Promise<StatusResponse>,
): AppleSubscriptionService {
  const apple = createAppleVerification(config, roots, enableOnlineChecks);
  const { signingKey, issuerId, keyId, bundleId, environment, appAppleId } = config;
  const products = new Set(config.productIds);
  if (!signingKey || !issuerId || !keyId || !products.size || [...products].some(id => !id)) {
    throw new TypeError("Configure the App Store In-App Purchase key, issuer, key ID, and subscription products.");
  }
  let client: AppStoreServerAPIClient | undefined;
  async function fetchStatuses(originalTransactionId: string) {
    if (lookup) return lookup(originalTransactionId);
    if (!client) {
      const api = await import("@apple/app-store-server-library");
      client ??= new api.AppStoreServerAPIClient(signingKey, keyId, issuerId, bundleId,
        environment === "Production" ? api.Environment.PRODUCTION : api.Environment.SANDBOX);
    }
    return client.getAllSubscriptionStatuses(originalTransactionId);
  }

  return {
    async verifyPurchase(input) {
      const tx = await apple.accountTransaction(input);
      return verifiedSubscription(tx, products, environment);
    },

    async getStatus({ originalTransactionId, appAccountToken }) {
      if (typeof originalTransactionId !== "string" || !/^[0-9]+$/.test(originalTransactionId) || !isUuid(appAccountToken)) {
        throw new TypeError("Supply the stored Apple original transaction ID and the current user's account UUID.");
      }
      const response = await fetchStatuses(originalTransactionId);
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
      const { Status } = await import("@apple/app-store-server-library");
      if (isRevoked(tx) || item.status === Status.REVOKED) return denied("revoked", product);
      if (tx.isUpgraded) return denied("inactive", product);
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
    },
  };
}
