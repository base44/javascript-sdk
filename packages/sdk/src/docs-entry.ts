// Entry point for the reference generator only. It's never built or bundled.
//
// The IAP runtime is server-only, so index.ts exports its functions and constants as types, and
// TypeDoc would document them as type aliases. Exporting them as values here documents them as
// what they are. These explicit exports take precedence over the type exports from index.ts.
export * from "./index.js";
export {
  withIap,
  APPLE_PURCHASE_SCHEMAS,
  appAccountTokenFor,
  createApplePurchaseVerifier,
  createAppleSubscriptionService,
  createAppleProductCatalog,
} from "./modules/payments/iap/index.js";
