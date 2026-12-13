import { validate as isUuid } from "uuid";
import { createAppleVerification, isRevoked } from "./signed-data.js";
import type { AppleAppIdentity, AppleOneTimeProductType } from "./types.js";

/** @internal */
export interface VerifiedAppleEvent {
  notificationUUID: string;
  notificationType: "REFUND" | "REFUND_REVERSED" | "REVOKE";
  signedDate: number;
  originalTransactionId: string;
  transactionId: string;
  productId: string;
  type: AppleOneTimeProductType | "Auto-Renewable Subscription";
  environment: AppleAppIdentity["environment"];
  appAccountToken?: string;
}

function isTimestamp(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

/** @internal */
export function createNotificationVerifier(identity: AppleAppIdentity, roots: Buffer[], enableOnlineChecks: boolean) {
  const { environment } = identity;
  const apple = createAppleVerification(identity, roots, enableOnlineChecks || environment === "Production");

  return async (signedPayload: string): Promise<VerifiedAppleEvent | null> => {
    if (typeof signedPayload !== "string" || !signedPayload) throw new TypeError("A signed Apple notification is required.");
    const verifier = await apple.getVerifier();
    const { notificationType, notificationUUID, signedDate, data } = await verifier.verifyAndDecodeNotification(signedPayload);
    if (!notificationType || !notificationUUID || !isUuid(notificationUUID) || !isTimestamp(signedDate)) {
      throw new Error("Invalid Apple notification metadata.");
    }
    if (notificationType !== "REFUND" && notificationType !== "REFUND_REVERSED" && notificationType !== "REVOKE") {
      return null;
    }
    if (!data?.signedTransactionInfo) throw new Error("Missing signed Apple notification transaction.");

    const tx = await verifier.verifyAndDecodeTransaction(data.signedTransactionInfo);
    const { originalTransactionId, transactionId, productId, type, appAccountToken } = tx;
    if (tx.inAppOwnershipType === "FAMILY_SHARED" || type === "Non-Renewing Subscription") return null;
    if (tx.inAppOwnershipType !== "PURCHASED" || tx.revocationType === "FAMILY_REVOKE" ||
        !originalTransactionId || !transactionId || !productId || !isTimestamp(tx.signedDate) ||
        (appAccountToken !== undefined && !isUuid(appAccountToken)) ||
        (type !== "Consumable" && type !== "Non-Consumable" && type !== "Auto-Renewable Subscription")) {
      throw new Error("Invalid purchase in Apple notification.");
    }
    if (notificationType === "REFUND_REVERSED" ? isRevoked(tx) : !isTimestamp(tx.revocationDate)) {
      throw new Error("The Apple notification and transaction disagree about revocation.");
    }

    return {
      notificationUUID, notificationType, signedDate, originalTransactionId, transactionId,
      productId, type, environment, appAccountToken: appAccountToken?.toLowerCase(),
    };
  };
}
