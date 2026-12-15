function schema(name: string, strings: string[], numbers: string[]) {
  const properties: Record<string, { type: "string" | "number" }> = {};
  for (const field of strings) properties[field] = { type: "string" };
  for (const field of numbers) properties[field] = { type: "number" };
  return {
    name, type: "object", properties, required: Object.keys(properties),
    rls: { read: false, create: false, update: false, delete: false },
  };
}

const purchase = ["bundleId", "environment", "transactionId", "originalTransactionId", "productId"];

/**
 * App entity definitions for purchase grants and signed refund events. Save each definition
 * in the app's entities directory under its name before deploying the backend.
 * Only the service role can read or write these records.
 */
export const APPLE_PURCHASE_SCHEMAS = [
  schema("ApplePurchaseGrant", [...purchase, "appUserId", "type"], ["quantity", "credits"]),
  schema("ApplePurchaseEvent", [...purchase, "notificationUUID", "notificationType"], ["signedDate"]),
];
