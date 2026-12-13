import { v5 as uuidv5 } from "uuid";

/**
 * Derives a stable StoreKit account token from a Base44 app user ID.
 *
 * @param userId - The current user's ID from an authenticated backend request.
 * @returns The UUID to supply to StoreKit and compare during verification.
 * @throws {TypeError} When the user ID is empty.
 * @example
 * ```typescript
 * // Get an account token for the current user
 * import { appAccountTokenFor } from "@base44/sdk/iap";
 * const user = await base44.auth.me();
 * const appAccountToken = appAccountTokenFor(user.id);
 * ```
 */
export function appAccountTokenFor(userId: string): string {
  if (typeof userId !== "string" || !userId) throw new TypeError("A Base44 app user ID is required.");
  return uuidv5(userId, "8f2b6a1e-4c5d-4e7a-9b3f-6d1a2c8e5f04");
}
