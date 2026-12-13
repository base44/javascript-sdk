import type { Base44Client } from "../client.types.js";
import type { AppleAppIdentity, AppleSubscriptionAccess, AppleSubscriptionConfig } from "./types.js";

/** A server-defined product. Each unit of a consumable adds the specified number of credits. */
export type AppleProduct =
  | { type: "Consumable"; credits: number }
  | { type: "Non-Consumable" }
  | { type: "Auto-Renewable Subscription" };

/** Server configuration for one branded app. Keep all credentials in backend secrets. */
export interface IapClientConfig {
  /** The request's Base44 client, with user and service role access. */
  base44: Base44Client;
  /** The app's iOS bundle identifier. */
  bundleId: string;
  /** The app's numeric Apple ID. */
  appAppleId: number;
  /** Product IDs and grants, including products still owned by existing customers. */
  products: Readonly<Record<string, AppleProduct>>;
  /** Dedicated test and review app user IDs. These accounts use Sandbox exclusively. Defaults to none. */
  sandboxUserIds?: readonly string[];
  /** App Store Connect In-App Purchase key. Required for auto-renewable products. */
  subscriptionKey?: Pick<AppleSubscriptionConfig, "issuerId" | "keyId" | "signingKey">;
}

/** An acknowledgment that the server recorded a purchase or a subscription enrollment. */
export interface ApplePurchaseAcknowledgment {
  fulfilled: true;
  /** Finish this exact StoreKit transaction after delivery. */
  transactionId: string;
  environment: AppleAppIdentity["environment"];
}

/** Current access for one app user in one Apple environment. */
export interface AppleEntitlements {
  environment: AppleAppIdentity["environment"];
  /** Total purchased credits less refunded packs. Subtract app-managed spending separately. */
  credits: number;
  /** Product IDs of permanent unlocks the current user owns. */
  unlocks: string[];
  /** Live Apple decisions for enrolled subscriptions. Check both active and productId. */
  subscriptions: AppleSubscriptionAccess[];
}

/**
 * Verifies [StoreKit purchases](https://developer.apple.com/documentation/storekit/in-app-purchase) and records delivery.
 *
 * - Recover unfinished purchases without granting the same purchase twice.
 * - Apply refund notifications and check subscription access with Apple.
 *
 * ## Authentication modes
 *
 * Use the current user's authentication for purchase operations and reads. Apple signs webhook
 * requests separately. The backend requires service role access for the two protected entities.
 */
export interface IapClient {
  /**
   * Derives the current user's stable account token for checkout.
   * @returns Promise resolving to the UUID to pass to StoreKit.
   * @throws When there is no authenticated app user.
   * @example
   * ```typescript
   * // Supply a token to the hosted checkout
   * const appAccountToken = await iap.getAccountToken();
   * ```
   */
  getAccountToken(): Promise<string>;
  /**
   * Verifies and records a signed purchase, restore, or renewal for the current user.
   * Repeating delivery returns an acknowledgment for the submitted transaction.
   * Use the entitlement result to decide access, including after a refund.
   * @param input - The signed transaction from the branded iOS bridge.
   * @returns Promise resolving to the acknowledgment after durable delivery or enrollment.
   * @throws When authentication, verification, or recording fails. Leave the transaction unfinished.
   * @example
   * ```typescript
   * // Return the acknowledgment from the backend
   * const acknowledgment = await iap.fulfillPurchase({ signedTransaction: jws });
   * ```
   */
  fulfillPurchase(input: { signedTransaction: string }): Promise<ApplePurchaseAcknowledgment>;
  /**
   * Reads purchased credits and unlocks, applies signed refunds, and refreshes subscriptions with Apple.
   * @returns Promise resolving to the current user's access in their assigned environment.
   * @throws When a read or verification fails. Retry without granting or extending access.
   * @example
   * ```typescript
   * // Check access before returning protected content
   * const access = await iap.getEntitlements();
   * const pro = access.subscriptions.some(plan => plan.active && plan.productId === "shop.pro");
   * ```
   */
  getEntitlements(): Promise<AppleEntitlements>;
  /**
   * Verifies [App Store Server Notifications V2](https://developer.apple.com/documentation/appstoreservernotifications)
   * and records direct purchase refunds, reversals, and revocations. Other valid events need no write.
   * @param input - The signed payload from Apple's webhook request body.
   * @returns Promise resolving when the server can acknowledge the notification.
   * @throws When signature verification or storage fails. Return a failure to Apple.
   * @example
   * ```typescript
   * // Process a notification before acknowledging it
   * const { signedPayload } = await request.json();
   * await iap.handleNotification({ signedPayload });
   * ```
   */
  handleNotification(input: { signedPayload: string }): Promise<void>;
}
