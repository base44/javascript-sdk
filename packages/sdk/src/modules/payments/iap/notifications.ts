import { validate as isUuid } from "uuid";
import { isRevoked, isTimestamp, verifiedSubscription, type AppleVerification } from "./verifier.js";

/** @internal */
export interface VerifiedAppleEvent {
  notificationUUID: string;
  notificationType: "REFUND" | "REFUND_REVERSED" | "REVOKE";
  signedDate: number;
  originalTransactionId: string;
  transactionId: string;
  productId: string;
}

/** @internal */
export async function verifyNotification(apple: AppleVerification, signedPayload: string, plans?: ReadonlySet<string>) {
  const verifier = await apple.getVerifier();
  const { notificationType, notificationUUID, signedDate, data, subtype } = await verifier.verifyAndDecodeNotification(signedPayload);
  if (!notificationType || !notificationUUID || !isUuid(notificationUUID) || !isTimestamp(signedDate)) {
    throw new Error("Invalid Apple notification metadata.");
  }
  const renewal = notificationType === "DID_RENEW" || notificationType === "SUBSCRIBED" ||
    notificationType === "OFFER_REDEEMED" || notificationType === "RENEWAL_EXTENDED" ||
    (notificationType === "DID_CHANGE_RENEWAL_PREF" && subtype === "UPGRADE");
  const refund = notificationType === "REFUND" || notificationType === "REFUND_REVERSED" || notificationType === "REVOKE";
  if (!renewal && !refund) return null;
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
  if (!refund) {
    if (!appAccountToken || !plans?.has(productId)) return null;
    return { period: verifiedSubscription(tx, plans), appAccountToken: appAccountToken.toLowerCase() };
  }
  if (notificationType === "REFUND_REVERSED" ? isRevoked(tx) : !isTimestamp(tx.revocationDate)) {
    throw new Error("The Apple notification and transaction disagree about revocation.");
  }

  return { notificationUUID, notificationType, signedDate, originalTransactionId, transactionId, productId } satisfies VerifiedAppleEvent;
}
