/** StoreKit product types that can be delivered as a one-time purchase. */
export type AppleOneTimeProductType = "Consumable" | "Non-Consumable";

/** App Store identity shared by server-side purchase verification and subscription lookups. */
export type AppleAppIdentity = {
  /** The app's iOS bundle identifier. */
  bundleId: string;
} & (
  | {
      /** App Store environment the transactions come from, `"Production"` or `"Sandbox"`. */
      environment: "Production";
      /** The app's numeric Apple ID. Required in Production. Leave it out in Sandbox. */
      appAppleId: number;
    }
  | {
      /** App Store environment the transactions come from, `"Production"` or `"Sandbox"`. */
      environment: "Sandbox";
      /** The app's numeric Apple ID. Required in Production. Leave it out in Sandbox. */
      appAppleId?: never;
    }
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
  /** App Store Connect product ID of the purchase. */
  productId: string;
  /** Number of units bought in this transaction. */
  quantity: number;
  /** Kind of product bought. */
  type: AppleOneTimeProductType;
  /** App Store environment the transaction comes from, `"Production"` or `"Sandbox"`. */
  environment: ApplePurchaseConfig["environment"];
}

/** Supply `issuerId`, `keyId` and `signingKey` together only for live App Store Server API lookups. */
export type AppleSubscriptionConfig = AppleAppIdentity & {
  /** Auto-renewable product IDs that grant access to this app's plans. */
  productIds: readonly string[];
} & (NonNullable<IapConfig["subscriptionKey"]> | { issuerId?: never; keyId?: never; signingKey?: never });

/** An Apple-signed subscription period. All dates are in epoch milliseconds. */
export interface VerifiedAppleSubscription {
  /** ID of the transaction for this period. Finish this transaction after you record it. */
  transactionId: string;
  /** ID of the subscription's first transaction. It stays the same across renewals, so store it to check status later. */
  originalTransactionId: string;
  /** App Store Connect product ID of the subscription plan. */
  productId: string;
  /** App Store environment the transaction comes from, `"Production"` or `"Sandbox"`. */
  environment: AppleAppIdentity["environment"];
  /** When the period started. */
  purchaseDate: number;
  /** When the period ends. */
  expiresDate: number;
  /** When Apple signed the transaction. */
  signedDate: number;
  /** Whether Apple revoked the period, such as after a refund. A revoked period no longer grants access. */
  revoked: boolean;
  /** Whether the user upgraded to another plan in the same group. An upgraded period no longer grants access. */
  isUpgraded: boolean;
}

/** A subscription that currently grants access. */
export interface AppleActiveSubscriptionAccess {
  /** Whether the subscription grants access. */
  active: true;
  /**
   * Why the subscription grants access. An `"active"` subscription is in a paid period, including
   * one whose renewal was cancelled, until that period ends. A `"gracePeriod"` subscription failed
   * to renew, and the user keeps access while Apple retries the payment. Only a client with a
   * `subscriptionKey` gets `"gracePeriod"`.
   */
  status: "active" | "gracePeriod";
  /** Product ID of the subscription. */
  productId: string;
  /** When access ends, as an Apple-signed timestamp in epoch milliseconds. */
  accessUntil: number;
}

/** A subscription that grants no access. */
export interface AppleInactiveSubscriptionAccess {
  /** Whether the subscription grants access. */
  active: false;
  /**
   * Why the subscription grants no access. An `"expired"` subscription's paid period or grace
   * period ended. A `"revoked"` subscription was refunded or revoked by Apple. A `"billingRetry"`
   * subscription failed to renew, and Apple is still retrying the payment. An `"inactive"`
   * subscription isn't one of the app's configured products, was upgraded to another plan, hasn't
   * started yet, or has no record at Apple. Only a client with a `subscriptionKey` gets
   * `"billingRetry"`.
   */
  status: "expired" | "revoked" | "billingRetry" | "inactive";
  /**
   * Product ID of the subscription. It's `null` when a live status check finds no record at Apple,
   * or finds a product that isn't one of the app's configured products.
   */
  productId: string | null;
  /** Always `null`, because there's no access. */
  accessUntil: null;
}

/** A server-side entitlement decision. Active access ends at an Apple-signed timestamp in epoch milliseconds. */
export type AppleSubscriptionAccess = AppleActiveSubscriptionAccess | AppleInactiveSubscriptionAccess;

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
   * @returns Current product, access status, and the signed access deadline when active, as an [`AppleSubscriptionAccess`](/developers/references/sdk/docs/interfaces/iap#applesubscriptionaccess).
   * @throws When the In-App Purchase key is missing, Apple is unavailable, or verification fails.
   * @example
   * ```typescript
   * // Check access to a protected feature
   * const access = await subscriptions.getStatus({ originalTransactionId, appAccountToken });
   * if (access.active) await openMemberArea();
   * ```
   */
  getStatus(subscription: {
    /** Original transaction ID you stored from [`verifyPurchase()`](#verifypurchase). */
    originalTransactionId: string;
    /** Account token of the current user, from [`appAccountTokenFor()`](/developers/references/sdk/docs/functions/appAccountTokenFor). */
    appAccountToken: string;
  }): Promise<AppleSubscriptionAccess>;
}

/** A credit pack the user can buy again and again. */
export interface AppleConsumableProduct {
  /** Kind of product, always `"Consumable"`. */
  type: "Consumable";
  /** Credits the user gets for each pack they buy. */
  credits: number;
}

/** A permanent unlock. */
export interface AppleNonConsumableProduct {
  /** Kind of product, always `"Non-Consumable"`. */
  type: "Non-Consumable";
}

/** A subscription plan that renews automatically. */
export interface AppleSubscriptionProduct {
  /** Kind of product, always `"Auto-Renewable Subscription"`. */
  type: "Auto-Renewable Subscription";
}

/** A server-defined product. Each unit of a consumable adds the specified number of credits. */
export type AppleProduct = AppleConsumableProduct | AppleNonConsumableProduct | AppleSubscriptionProduct;

/** Server configuration for one branded app. Keep all credentials in backend secrets. */
export interface IapConfig {
  /** The app's iOS bundle identifier. */
  bundleId: string;
  /** The app's numeric Apple ID. */
  appAppleId: number;
  /** Product IDs mapped to their [`AppleProduct`](#appleproduct) settings, including products still owned by existing customers. */
  products: Readonly<Record<string, AppleProduct>>;
  /** Optional In-App Purchase key for live status and billing grace. Keep the signing key PEM on the server. */
  subscriptionKey?: {
    /** Issuer ID of the In-App Purchase key. */
    issuerId: string;
    /** Key ID of the In-App Purchase key. */
    keyId: string;
    /** Private key of the In-App Purchase key, in PEM format. */
    signingKey: string;
  };
}

/** An acknowledgment that the server recorded a purchase or a subscription enrollment. */
export interface ApplePurchaseAcknowledgment {
  /** Always `true`. The purchase is recorded, so the iOS app can finish the transaction. */
  fulfilled: true;
  /** Finish this exact StoreKit transaction after delivery. */
  transactionId: string;
  /** App Store environment the transaction comes from, `"Production"` or `"Sandbox"`. */
  environment: AppleAppIdentity["environment"];
}

/** Current access for one app user in one Apple environment. */
export interface AppleEntitlements {
  /** App Store environment the access applies to, `"Production"` or `"Sandbox"`. */
  environment: AppleAppIdentity["environment"];
  /** Total purchased credits less refunded packs. Subtract app-managed spending separately. */
  credits: number;
  /** Product IDs of permanent unlocks the current user owns. */
  unlocks: string[];
  /** An [`AppleSubscriptionAccess`](#applesubscriptionaccess) for each of the current user's subscriptions, from signed periods or configured live lookups. Check both `active` and `productId`. */
  subscriptions: AppleSubscriptionAccess[];
}

/**
 * Sells digital content in your app's iOS app with [Apple In-App Purchase](https://developer.apple.com/in-app-purchase/),
 * and verifies and records each purchase on the server.
 *
 * Apple requires In-App Purchase for digital content an iOS app sells, such as credits, unlocked
 * features, or subscriptions. Your iOS app runs Apple's checkout with StoreKit, and your backend
 * uses this module to tie each purchase to the current user, check Apple's signature, and record
 * what the user gets. For setting up products and prices in App Store Connect, see
 * [Adding in-app purchases](/documentation/building-your-app/preparing-your-app-for-app-stores#adding-in-app-purchases).
 *
 * This module isn't on the client by default. In backend code, wrap
 * [the request's client](/developers/references/sdk/getting-started/client#backend-functions) with
 * [`withIap()`](/developers/references/sdk/docs/functions/withIap), which adds `base44.payments.iap`.
 * Before you take payments, save the entity files from
 * [`APPLE_PURCHASE_SCHEMAS`](/developers/references/sdk/docs/functions/withIap#purchase-entities).
 *
 * ```typescript
 * import { createClientFromRequest } from "@base44/sdk";
 * import { withIap } from "@base44/sdk/iap";
 *
 * const base44 = withIap(createClientFromRequest(request), {
 *   bundleId: "com.example.shop",
 *   appAppleId: 123456789,
 *   products: { "shop.credits.10": { type: "Consumable", credits: 10 } },
 * });
 * ```
 *
 * A purchase goes through these steps:
 * 1. Before checkout, your backend returns the user's token from [`getAccountToken()`](#getaccounttoken),
 *    and your iOS app passes it to StoreKit.
 * 2. After checkout, your backend passes Apple's signed transaction to
 *    [`fulfillPurchase()`](#fulfillpurchase), which verifies it and records what the user gets.
 * 3. Before serving paid content, your backend checks [`getEntitlements()`](#getentitlements).
 * 4. Apple sends renewals and refunds to a webhook that calls [`handleNotification()`](#handlenotification).
 *
 * ## Setup functions
 *
 * These functions are imported from `@base44/sdk/iap`, not called on the client:
 * - [`withIap()`](/developers/references/sdk/docs/functions/withIap): Adds this module to the request's client. Start here.
 * - [`createAppleProductCatalog()`](/developers/references/sdk/docs/functions/createAppleProductCatalog): Creates products and
 *   subscriptions in App Store Connect from server code, such as a setup script.
 * - [`appAccountTokenFor()`](/developers/references/sdk/docs/functions/appAccountTokenFor), [`createApplePurchaseVerifier()`](/developers/references/sdk/docs/functions/createApplePurchaseVerifier),
 *   and [`createAppleSubscriptionService()`](/developers/references/sdk/docs/functions/createAppleSubscriptionService): Lower-level parts for an
 *   app that already stores purchases its own way. Use them in place of `withIap()`, not together with it.
 *
 * ## Authentication modes
 *
 * This module is only available in backend code, on a client from `withIap()` that has service
 * role access, such as one from `createClientFromRequest()` (`base44.payments.iap`).
 * `getAccountToken()`, `fulfillPurchase()`, and `getEntitlements()` act for the current user.
 * `handleNotification()` needs no user, because Apple signs each notification.
 */
export interface IapModule {
  /**
   * Derives the current user's stable account token for checkout.
   * @returns Promise resolving to the UUID to pass to StoreKit.
   * @throws When there is no authenticated app user.
   * @example
   * ```typescript
   * // Return the user's token before checkout
   * const base44 = withIap(createClientFromRequest(request), iapConfig);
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
   * const base44 = withIap(createClientFromRequest(request), iapConfig);
   * const acknowledgment = await base44.payments.iap.fulfillPurchase({ signedTransaction: jws });
   * ```
   */
  fulfillPurchase(input: {
    /** Signed transaction JWS that StoreKit returned to the iOS app after checkout. */
    signedTransaction: string;
  }): Promise<ApplePurchaseAcknowledgment>;
  /**
   * Reads credits, unlocks, and subscription access after signed refunds. By default, access ends
   * at the latest verified period's expiry. A configured subscription key enables live status checks.
   * @param options - Select the environment on the server. Defaults to Production.
   * @returns Promise resolving to the current user's access in the selected environment.
   * @throws When a read or verification fails. Retry without granting or extending access.
   * @example
   * ```typescript
   * // Check access before returning protected content
   * const base44 = withIap(createClientFromRequest(request), iapConfig);
   * const access = await base44.payments.iap.getEntitlements();
   * const pro = access.subscriptions.some(plan => plan.active && plan.productId === "shop.pro");
   * ```
   */
  getEntitlements(options?: {
    /** App Store environment to read access from, `"Production"` or `"Sandbox"`. Defaults to `"Production"`. */
    environment: "Production" | "Sandbox";
  }): Promise<AppleEntitlements>;
  /**
   * Verifies [App Store Server Notifications V2](https://developer.apple.com/documentation/appstoreservernotifications)
   * and records renewals for enrolled buyers, refunds, reversals, and revocations.
   * @param input - The signed payload from Apple's webhook request body.
   * @returns Promise resolving when the server can acknowledge the notification.
   * @throws When signature verification or storage fails. Return a failure to Apple.
   * @example
   * ```typescript
   * // Process a notification before acknowledging it
   * const base44 = withIap(createClientFromRequest(request), iapConfig);
   * const { signedPayload } = await request.json();
   * await base44.payments.iap.handleNotification({ signedPayload });
   * ```
   */
  handleNotification(input: {
    /** The `signedPayload` field from the body of Apple's notification request. */
    signedPayload: string;
  }): Promise<void>;
}
