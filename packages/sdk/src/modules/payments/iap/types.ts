/** StoreKit product types that can be delivered as a one-time purchase. */
export type AppleOneTimeProductType = "Consumable" | "Non-Consumable";

/** App Store identity shared by server-side purchase verification and subscription lookups. */
export type AppleAppIdentity = {
  bundleId: string;
} & (
  | { environment: "Production"; appAppleId: number }
  | { environment: "Sandbox"; appAppleId?: never }
);

/** Server-owned app identity and catalog of one-time products. */
export type ApplePurchaseConfig = AppleAppIdentity & {
  /** App Store Connect product IDs mapped to their expected product types. */
  products: Readonly<Record<string, AppleOneTimeProductType>>;
};

/** Input for verifying one StoreKit transaction on the server. */
export interface ApplePurchaseInput {
  /** Signed transaction JWS received from the branded iOS shell. */
  signedTransaction: string;
  /** Expected UUID obtained on the server for the current user. */
  appAccountToken: string;
}

/** Verified transaction fields used to identify and deliver a one-time purchase. */
export interface VerifiedApplePurchase {
  /** Finish this transaction ID after delivery. Use it to deduplicate consumables. */
  transactionId: string;
  /** Use this verified ID to match a permanent unlock with restores and refunds. */
  originalTransactionId: string;
  productId: string;
  quantity: number;
  type: AppleOneTimeProductType;
  environment: ApplePurchaseConfig["environment"];
}

/** Supply `issuerId`, `keyId` and `signingKey` together only for live App Store Server API lookups. */
export type AppleSubscriptionConfig = AppleAppIdentity & {
  /** Auto-renewable product IDs that grant access to this app's plans. */
  productIds: readonly string[];
} & (NonNullable<IapConfig["subscriptionKey"]> | { issuerId?: never; keyId?: never; signingKey?: never });

/** An Apple-signed subscription period. All dates are in epoch milliseconds. */
export interface VerifiedAppleSubscription {
  transactionId: string;
  originalTransactionId: string;
  productId: string;
  environment: AppleAppIdentity["environment"];
  purchaseDate: number;
  expiresDate: number;
  signedDate: number;
  /** A revoked or upgraded period no longer grants access. */
  revoked: boolean;
  isUpgraded: boolean;
}

/** A server-side entitlement decision. Active access ends at an Apple-signed timestamp in epoch milliseconds. */
export type AppleSubscriptionAccess =
  | { active: true; status: "active" | "gracePeriod"; productId: string; accessUntil: number }
  | { active: false; status: "expired" | "revoked" | "billingRetry" | "inactive"; productId: string | null; accessUntil: null };

/** Verifies subscription enrollment and refreshes a user's current access from Apple. */
export interface AppleSubscriptionService {
  /**
   * Verifies the signed purchase against the current user and product catalog before binding the subscription.
   * @param purchase - StoreKit transaction JWS and the account token derived by the authenticated backend.
   * @returns The verified period, including its dates and revocation and upgrade flags. Check these before granting access.
   * @throws When Apple verification fails or the signed transaction does not match the user and catalog.
   * @example
   * ```typescript
   * // Bind a new subscription to the current user
   * const enrollment = await subscriptions.verifyPurchase({ signedTransaction, appAccountToken });
   * ```
   */
  verifyPurchase(purchase: ApplePurchaseInput): Promise<VerifiedAppleSubscription>;
  /**
   * Gets the latest status for the stored original transaction and verifies the signed evidence from Apple.
   * @param subscription - Server-stored original transaction ID and the current user's expected account token.
   * @returns Current product, access status, and the signed access deadline when active.
   * @throws When the In-App Purchase key is missing, Apple is unavailable, or verification fails.
   * @example
   * ```typescript
   * // Check access to a protected feature
   * const access = await subscriptions.getStatus({ originalTransactionId, appAccountToken });
   * if (access.active) await openMemberArea();
   * ```
   */
  getStatus(subscription: { originalTransactionId: string; appAccountToken: string }): Promise<AppleSubscriptionAccess>;
}

/** A server-defined product. Each unit of a consumable adds the specified number of credits. */
export type AppleProduct =
  | { type: "Consumable"; credits: number }
  | { type: "Non-Consumable" }
  | { type: "Auto-Renewable Subscription" };

/** Server configuration for one branded app. Keep all credentials in backend secrets. */
export interface IapConfig {
  /** The app's iOS bundle identifier. */
  bundleId: string;
  /** The app's numeric Apple ID. */
  appAppleId: number;
  /** Product IDs and grants, including products still owned by existing customers. */
  products: Readonly<Record<string, AppleProduct>>;
  /** Optional In-App Purchase key for live status and billing grace. Keep the signing key PEM on the server. */
  subscriptionKey?: { issuerId: string; keyId: string; signingKey: string };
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
  /** Access from signed periods or configured live lookups. Check both active and productId. */
  subscriptions: AppleSubscriptionAccess[];
}

/**
 * Verifies [StoreKit purchases](https://developer.apple.com/documentation/storekit/in-app-purchase) and records delivery.
 *
 * - Recover unfinished purchases without granting the same purchase twice.
 * - Apply signed renewals and refunds. Optionally refresh subscription status with Apple.
 *
 * ## Authentication modes
 *
 * Use `base44.payments.iap` on the server. Purchases and access checks require the current user.
 * Apple signs webhook requests separately. Both protected entities require service role access.
 */
export interface IapModule {
  /**
   * Derives the current user's stable account token for checkout.
   * @returns Promise resolving to the UUID to pass to StoreKit.
   * @throws When there is no authenticated app user.
   * @example
   * ```typescript
   * // Supply a token to the hosted checkout
   * const appAccountToken = await base44.payments.iap.getAccountToken();
   * ```
   */
  getAccountToken(): Promise<string>;
  /**
   * Verifies and records a signed purchase, restore, or renewal for the current user.
   * The signed transaction determines whether the grant belongs to Sandbox or Production.
   * Repeating delivery returns an acknowledgment for the submitted transaction.
   * Use the entitlement result to decide access, including after a refund.
   * @param input - The signed transaction from the branded iOS bridge.
   * @returns Promise resolving to the acknowledgment after durable delivery or enrollment.
   * @throws When authentication, verification, or recording fails. Leave the transaction unfinished.
   * @example
   * ```typescript
   * // Return the acknowledgment from the backend
   * const acknowledgment = await base44.payments.iap.fulfillPurchase({ signedTransaction: jws });
   * ```
   */
  fulfillPurchase(input: { signedTransaction: string }): Promise<ApplePurchaseAcknowledgment>;
  /**
   * Reads credits, unlocks, and subscription access after signed refunds. By default, access ends
   * at the latest verified period's expiry. A configured subscription key enables live status checks.
   * @param options - Select the environment on the server. Defaults to Production.
   * @returns Promise resolving to the current user's access in the selected environment.
   * @throws When a read or verification fails. Retry without granting or extending access.
   * @example
   * ```typescript
   * // Check access before returning protected content
   * const access = await base44.payments.iap.getEntitlements();
   * const pro = access.subscriptions.some(plan => plan.active && plan.productId === "shop.pro");
   * ```
   */
  getEntitlements(options?: { environment: AppleAppIdentity["environment"] }): Promise<AppleEntitlements>;
  /**
   * Verifies [App Store Server Notifications V2](https://developer.apple.com/documentation/appstoreservernotifications)
   * and records renewals for enrolled buyers, refunds, reversals, and revocations.
   * @param input - The signed payload from Apple's webhook request body.
   * @returns Promise resolving when the server can acknowledge the notification.
   * @throws When signature verification or storage fails. Return a failure to Apple.
   * @example
   * ```typescript
   * // Process a notification before acknowledging it
   * const { signedPayload } = await request.json();
   * await base44.payments.iap.handleNotification({ signedPayload });
   * ```
   */
  handleNotification(input: { signedPayload: string }): Promise<void>;
}
