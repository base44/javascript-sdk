import { Buffer } from "node:buffer";
import type { AppleOneTimeProductType } from "./types.js";

/** Server-side credentials for managing one app in [App Store Connect](https://developer.apple.com/documentation/appstoreconnectapi). */
export interface AppleProductCatalogConfig {
  /** Numeric Apple ID of the branded app. */
  appAppleId: number;
  /** Issuer ID for the App Store Connect team API key. */
  issuerId: string;
  /** Key ID for a team API key with permission to manage purchases. */
  keyId: string;
  /** Private key in PEM format from the team's .p8 file. Keep this separate from the In-App Purchase key. */
  signingKey: string;
}

/** Billing intervals for auto-renewable subscriptions in App Store Connect. */
export type AppleSubscriptionPeriod = "ONE_WEEK" | "ONE_MONTH" | "TWO_MONTHS" | "THREE_MONTHS" | "SIX_MONTHS" | "ONE_YEAR";

/**
 * Creates product records in [App Store Connect](https://developer.apple.com/documentation/appstoreconnectapi).
 *
 * - Create consumables and permanent unlocks.
 * - Create subscription groups and auto-renewable subscriptions.
 *
 * Complete pricing, availability, localization, and review in App Store Connect.
 * Each operation times out after 15 seconds. After a timeout or conflict, check the catalog before retrying.
 */
export interface AppleProductCatalog {
  /**
   * Creates a one-time purchase with Family Sharing off. Apple reserves the product ID for this app.
   * @param product - The one-time purchase to create.
   * @returns Promise resolving to Apple's resource ID and the [StoreKit product ID](https://developer.apple.com/documentation/storekit/product/id).
   * @throws When the product is invalid, Apple rejects the request, or creation cannot be confirmed.
   * @example
   * ```typescript
   * // Create a credit pack
   * const credits = await catalog.createProduct({ productId: "shop.credits.10", name: "Ten credits", type: "Consumable" });
   * ```
   */
  createProduct(product: {
    /** StoreKit product ID, up to 100 letters, digits, hyphens, periods, or underscores. */
    productId: string;
    /** Internal reference name shown in App Store Connect, up to 64 characters. */
    name: string;
    /** Kind of one-time purchase. */
    type: AppleOneTimeProductType;
  }): Promise<{
    /** Apple's resource ID for the new product. */
    id: string;
    /** StoreKit product ID of the new product. */
    productId: string;
  }>;
  /**
   * Creates a group for plans that customers can switch between.
   * @param group - The subscription group to create.
   * @returns Promise resolving to the group ID to use when creating subscriptions.
   * @throws When the name is invalid, Apple rejects the request, or creation cannot be confirmed.
   * @example
   * ```typescript
   * // Create a group for membership plans
   * const group = await catalog.createSubscriptionGroup({ name: "Membership" });
   * ```
   */
  createSubscriptionGroup(group: {
    /** Internal reference name shown in App Store Connect. */
    name: string;
  }): Promise<{
    /** ID of the new group. Pass it as `groupId` to [`createSubscription()`](#createsubscription). */
    id: string;
  }>;
  /**
   * Creates an auto-renewable subscription with Family Sharing off. Checks up to 10,000 groups belonging to this app.
   * @param subscription - The subscription to create.
   * @returns Promise resolving to Apple's resource ID and the StoreKit product ID.
   * @throws When the group cannot be verified, the subscription is invalid, Apple rejects the request, or creation cannot be confirmed.
   * @example
   * ```typescript
   * // Create a monthly membership
   * const plan = await catalog.createSubscription({
   *   productId: "shop.monthly", name: "Monthly membership", groupId: group.id, period: "ONE_MONTH",
   * });
   * ```
   */
  createSubscription(subscription: {
    /** StoreKit product ID, up to 100 letters, digits, hyphens, periods, or underscores. */
    productId: string;
    /** Internal reference name shown in App Store Connect, up to 64 characters. */
    name: string;
    /** ID of the subscription group, from [`createSubscriptionGroup()`](#createsubscriptiongroup). */
    groupId: string;
    /** Billing interval. */
    period: AppleSubscriptionPeriod;
  }): Promise<{
    /** Apple's resource ID for the new subscription. */
    id: string;
    /** StoreKit product ID of the new subscription. */
    productId: string;
  }>;
}

const periods = new Set<AppleSubscriptionPeriod>([
  "ONE_WEEK", "ONE_MONTH", "TWO_MONTHS", "THREE_MONTHS", "SIX_MONTHS", "ONE_YEAR",
]);
const origin = "https://api.appstoreconnect.apple.com";
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
type Resource = { type: string; id: string };
type Groups = { data: Resource[]; links?: { next?: string } };

async function token({ keyId, issuerId, signingKey }: AppleProductCatalogConfig) {
  const iat = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "ES256", kid: keyId, typ: "JWT" });
  const claims = encode({ iss: issuerId, iat, exp: iat + 120, aud: "appstoreconnect-v1" });
  const message = header + "." + claims;
  const der = Buffer.from(signingKey.replace("-----BEGIN PRIVATE KEY-----", "").replace("-----END PRIVATE KEY-----", ""), "base64");
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(message));
  return message + "." + Buffer.from(signature).toString("base64url");
}

async function request<T>(path: string, options: RequestInit, body?: object): Promise<T> {
  const response = await fetch(origin + path, {
    ...options, method: body ? "POST" : "GET", redirect: "error", body: body && JSON.stringify(body),
  });
  if (response.status === 409) throw new Error("App Store Connect reported a conflict. Check for an existing record before retrying.");
  if (!response.ok) throw new Error(`App Store Connect request failed (${response.status}).`);
  return response.json();
}

async function checkGroup(appId: number, id: string, options: RequestInit) {
  const query = new URLSearchParams({ limit: "200" });
  for (let page = 0; page < 50; page++) {
    const { data, links } = await request<Groups>(`/v1/apps/${appId}/subscriptionGroups?${query}`, options);
    if (data.some(group => group.type === "subscriptionGroups" && group.id === id)) return;
    const cursor = links?.next && new URL(links.next, origin).searchParams.get("cursor");
    if (!cursor) break;
    query.set("cursor", cursor);
  }
  throw new Error("Could not verify this subscription group for the configured app.");
}

function validateProduct(productId: string, name: string) {
  if (typeof productId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(productId) || typeof name !== "string" || !name.trim()) {
    throw new TypeError("Supply a valid product ID and reference name.");
  }
}

/**
 * Creates a server-side client to register products in [App Store Connect](https://developer.apple.com/documentation/appstoreconnectapi/post-v2-inapppurchases).
 * Use it to create products from code, such as in a setup script, in place of creating them by
 * hand in App Store Connect.
 * Restrict setup to the app owner. Use a server-configured app ID and owner-approved product definitions.
 * Keep the team API key on the server, and don't use it in checkout.
 * @param config - App identifier and App Store Connect team API credentials from server secrets.
 * @returns A catalog client scoped to the configured app.
 * @throws When the app ID is invalid or team credentials are missing.
 * @example
 * ```typescript
 * // Configure the catalog in an owner-only setup script
 * import { createAppleProductCatalog } from "@base44/sdk/iap";
 * const catalog = createAppleProductCatalog({ appAppleId: 123456789, issuerId, keyId, signingKey });
 * ```
 */
export function createAppleProductCatalog(config: AppleProductCatalogConfig): AppleProductCatalog {
  const { appAppleId, issuerId, keyId, signingKey } = config;
  if (!Number.isSafeInteger(appAppleId) || appAppleId <= 0 || !issuerId || !keyId || !signingKey) {
    throw new TypeError("Configure the app's Apple ID and App Store Connect team API credentials.");
  }
  const credentials = { appAppleId, issuerId, keyId, signingKey };

  async function create(type: "inAppPurchases" | "subscriptionGroups" | "subscriptions", attributes: object, groupId?: string) {
    const options = {
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + await token(credentials), "Content-Type": "application/json" },
    };
    if (groupId) await checkGroup(appAppleId, groupId, options);
    const relationships = groupId
      ? { group: { data: { type: "subscriptionGroups", id: groupId } } }
      : { app: { data: { type: "apps", id: String(appAppleId) } } };
    const version = type === "inAppPurchases" ? "v2" : "v1";
    const { data } = await request<{ data: Resource }>(`/${version}/${type}`, options, {
      data: { type, attributes, relationships },
    });
    if (data?.type !== type || typeof data.id !== "string" || !data.id) throw new Error("Invalid App Store Connect response.");
    return { id: data.id };
  }

  return {
    async createProduct({ productId, name, type }) {
      validateProduct(productId, name);
      if (type !== "Consumable" && type !== "Non-Consumable") throw new TypeError("Invalid one-time product type.");
      const attributes = type === "Consumable"
        ? { productId, name, inAppPurchaseType: "CONSUMABLE" }
        : { productId, name, inAppPurchaseType: "NON_CONSUMABLE", familySharable: false };
      const product = await create("inAppPurchases", attributes);
      return { ...product, productId };
    },
    async createSubscriptionGroup({ name }) {
      if (typeof name !== "string" || !name.trim()) throw new TypeError("Supply a subscription group reference name.");
      return create("subscriptionGroups", { referenceName: name });
    },
    async createSubscription({ productId, name, groupId, period }) {
      validateProduct(productId, name);
      if (!groupId || !periods.has(period)) throw new TypeError("Supply a subscription group ID and billing period.");
      const product = await create("subscriptions", { productId, name, subscriptionPeriod: period, familySharable: false }, groupId);
      return { ...product, productId };
    },
  };
}
