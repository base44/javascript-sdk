import { Buffer } from "node:buffer";
import { validate as isUuid } from "uuid";
import { isRevoked, type AppleVerification } from "./verifier.js";

/** @internal */
export interface VerifiedAppleEvent {
  notificationUUID: string;
  notificationType: "REFUND" | "REFUND_REVERSED" | "REVOKE";
  signedDate: number;
  originalTransactionId: string;
  transactionId: string;
  productId: string;
}

function isTimestamp(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

// This hint only selects a verifier. Apple must sign the same environment in both payloads.
/** @internal */
export function notificationEnvironment(payload: string) {
  if (typeof payload !== "string") throw new TypeError("Supply a signed Apple notification.");
  const body = JSON.parse(Buffer.from(payload.split(".")[1], "base64url").toString("utf8"));
  const environment = body?.data?.environment ?? body?.summary?.environment ?? body?.appData?.environment;
  return environment === "Sandbox" || body?.externalPurchaseToken?.externalPurchaseId?.startsWith("SANDBOX")
    ? "Sandbox" : "Production";
}

/** @internal */
export async function verifyNotification(apple: AppleVerification, signedPayload: string): Promise<VerifiedAppleEvent | null> {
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

  return { notificationUUID, notificationType, signedDate, originalTransactionId, transactionId, productId };
}
