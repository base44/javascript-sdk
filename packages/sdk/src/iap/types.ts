/** StoreKit product types that can be delivered as a one-time purchase. */
export type AppleOneTimeProductType = "Consumable" | "Non-Consumable";

/** Server-owned app identity and product catalog for one App Store environment. */
export type ApplePurchaseConfig = {
  /** Bundle identifier of the branded iOS app. */
  bundleId: string;
  /** App Store Connect product IDs mapped to their expected product types. */
  products: Readonly<Record<string, AppleOneTimeProductType>>;
} & (
  | { environment: "Production"; appAppleId: number }
  | { environment: "Sandbox"; appAppleId?: never }
);

/** Input for verifying one StoreKit transaction on the server. */
export interface ApplePurchaseInput {
  /** Signed transaction JWS received from the branded iOS shell. */
  signedTransaction: string;
  /** Expected UUID obtained on the server for the current user. */
  appAccountToken: string;
}

/** Verified transaction fields used to identify and deliver a one-time purchase. */
export interface VerifiedApplePurchase {
  /** Apple transaction ID. Use it as the delivery key within this app and environment. */
  transactionId: string;
  productId: string;
  quantity: number;
  type: AppleOneTimeProductType;
  environment: ApplePurchaseConfig["environment"];
}
