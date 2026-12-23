# Base44 JavaScript SDK

The Base44 SDK provides a JavaScript interface for building apps on the Base44 platform. 

You can use it in two ways:

- **Inside Base44 apps**: When Base44 generates your app, the SDK is already set up and ready to use.
- **External apps**: Use the SDK to build your own frontend or backend that uses Base44 as a backend service.

## Installation

**Inside Base44 apps**: The SDK is already available. No installation needed.

**External apps**: Install the SDK via npm:

```bash
npm install @base44/sdk
```

## Modules

The SDK provides access to Base44's functionality through the following modules:

- **[`actors`](https://docs.base44.com/developers/references/sdk/docs/type-aliases/actors)**: Connect to actor sessions, exchange messages, and call an actor's methods.
- **[`agents`](https://docs.base44.com/developers/references/sdk/docs/interfaces/agents)**: Interact with AI agents and manage conversations.
- **[`ai-gateway`](https://docs.base44.com/developers/references/sdk/docs/interfaces/ai-gateway)**: Call Base44's managed AI models from your own code with any OpenAI-compatible client.
- **[`analytics`](https://docs.base44.com/developers/references/sdk/docs/interfaces/analytics)**: Track custom events in your app.
- **[`app`](https://docs.base44.com/developers/references/sdk/docs/interfaces/app)**: Read the app's own public settings.
- **[`app-logs`](https://docs.base44.com/developers/references/sdk/docs/interfaces/app-logs)**: Access and query app logs.
- **[`auth`](https://docs.base44.com/developers/references/sdk/docs/interfaces/auth)**: Manage user authentication, registration, and session handling.
- **[`connectors`](https://docs.base44.com/developers/references/sdk/docs/interfaces/connectors)**: Manage OAuth connections and access tokens for third-party services.
- **[`entities`](https://docs.base44.com/developers/references/sdk/docs/interfaces/entities)**: Work with your app's data entities using CRUD operations.
- **[`functions`](https://docs.base44.com/developers/references/sdk/docs/interfaces/functions)**: Execute backend functions.
- **[`integrations`](https://docs.base44.com/developers/references/sdk/docs/type-aliases/integrations)**: Access pre-built and third-party integrations.
- **[`payments`](https://docs.base44.com/developers/references/sdk/docs/interfaces/payments)**: Embed checkouts, look up purchases, and handle refunds and subscriptions with the service role.

## iOS in-app purchases

The hosted paywall uses `window.base44NativeBridge.iap` for checkout in a branded iOS app.
In backend code, use `withIap` from `@base44/sdk/iap` to extend the request client with
`base44.payments.iap`. The original client and web checkout stay unchanged.
Configure direct purchases with Family Sharing off.

### Setup

1. Configure products in App Store Connect. For owner-approved draft creation, call
   `createAppleProductCatalog({appAppleId, issuerId, keyId, signingKey})` in a separate setup
   operation with an App Store Connect team API key. Use `createProduct` for credit packs and
   permanent unlocks, or `createSubscriptionGroup` and `createSubscription` for plans.
   Check the catalog before retrying. The owner completes pricing, localization, availability, and review.
2. Save each definition from `APPLE_PURCHASE_SCHEMAS` as `base44/entities/<name>.jsonc`.
   Deploy both entities with service-only access before accepting payments. When upgrading
   from an earlier preview, add `status`, `purchaseDate`, `expiresDate`, and `signedDate` to
   the existing grant schema. Keep the records and sync current signed transactions again.
3. Create a client per request with server-defined products. Keep retired products available
   for restores. Existing products and subscriptions use Apple-signed transactions by default.
   This works in Sandbox and Production without an App Store Server API key.

```typescript
import { createClientFromRequest } from "@base44/sdk";
import { withIap } from "@base44/sdk/iap";

const base44 = withIap(createClientFromRequest(request), {
  bundleId: "com.example.shop",
  appAppleId: 123456789,
  products: {
    "shop.credits.10": { type: "Consumable", credits: 10 },
    "shop.unlock": { type: "Non-Consumable" },
    "shop.pro.monthly": { type: "Auto-Renewable Subscription" },
  },
});
```

### Purchase flow

| When | Call on the server |
| --- | --- |
| Before checkout | Pass the current user's `await base44.payments.iap.getAccountToken()` to the bridge as `appAccountToken`. |
| Completed, restored, or unfinished purchase | Return `await base44.payments.iap.fulfillPurchase({signedTransaction: jws})`. Call `finishTransaction` on the device only for a matching transaction ID with `fulfilled === true`. Retry unfinished deliveries on sign-in or relaunch. |
| On launch, foreground, or restore | Send each signed subscription transaction from the device to the same fulfillment handler. The SDK checks the buyer and the paid period. |
| Before granting access | Call `await base44.payments.iap.getEntitlements()`. Check `unlocks` or match an active subscription's product ID. Retry failed checks without extending access. |
| Apple webhook | Configure [App Store Server Notifications V2](https://developer.apple.com/documentation/appstoreservernotifications) for both environments. In a dedicated public handler, acknowledge Apple's POST only after `await base44.payments.iap.handleNotification({signedPayload})` verifies and records the event. |

Apple's signed transaction determines the environment for every buyer. The same account can
hold separate Sandbox and Production purchases. The default entitlement read returns Production.
Use `await base44.payments.iap.getEntitlements({ environment: "Sandbox" })` for test access.
Keep that choice on the server and keep test benefits separate from paid access.

### Subscriptions

By default, the SDK uses the latest verified period that has started. Access ends at
its signed expiry, even if auto-renewal was enabled. Canceling renewal preserves paid time.
Device transactions and verified notifications for an enrolled buyer supply updates.
A refund affects its own period. Without a fresh transaction or notification, the SDK
can't detect changes before expiry or extend access past it.

For live status and billing grace, add `subscriptionKey: { issuerId, keyId, signingKey }`
to the server config using an [In-App Purchase key](https://developer.apple.com/documentation/appstoreserverapi/creating-api-keys-to-authorize-api-requests).
When configured, the SDK asks Apple for each enrolled subscription during entitlement
reads. An unavailable or invalid response fails the read. Retry in the same mode.

### One-time purchases

The `credits` total counts each purchase once. Subtract server-recorded spending per user and
environment. Never credit a second balance on acknowledgment. Refunds, including partial refunds,
and revocations remove the entire one-time grant even if received before delivery. A signed
reversal restores it. Apps that prorate credits need their own reconciliation policy.

Apps with custom delivery and storage can use `appAccountTokenFor`, `createApplePurchaseVerifier`,
and `createAppleSubscriptionService` directly and handle deduplication and reconciliation themselves.
For subscriptions, `verifyPurchase` returns the signed purchase, expiry, and signing dates
in epoch milliseconds. Check the most recent period, excluding revoked or upgraded access.
Only the live `getStatus` call requires an In-App Purchase key.

## Quickstarts

How you get started depends on whether you're working inside a Base44-generated app or building your own.

### Inside Base44 apps

In Base44-generated apps, the client is pre-configured. Just import and use it:

```typescript
import { base44 } from "@/api/base44Client";

// Create a new task
const newTask = await base44.entities.Task.create({
  title: "Complete project documentation",
  status: "pending",
  dueDate: "2024-12-31",
});

// Update the task
await base44.entities.Task.update(newTask.id, {
  status: "in-progress",
});

// List all tasks
const tasks = await base44.entities.Task.list();
```

### External apps

When using Base44 as a backend for your own app, install the SDK and create the client yourself:

```typescript
import { createClient } from "@base44/sdk";

// Create a client for your Base44 app
const base44 = createClient({
  appId: "your-app-id", // Find this in the Base44 editor URL
});

// Read public data
const products = await base44.entities.Products.list();

// Authenticate a user (token is automatically set)
await base44.auth.loginViaEmailPassword("user@example.com", "password");

// Access user's data
const userOrders = await base44.entities.Orders.list();
```

### Service role

By default, the client operates with user-level permissions, limiting access to what the current user can see and do. The service role provides elevated permissions for backend operations and is only available in Base44-hosted backend functions. External backends can't use service role permissions.

```typescript
import { createClientFromRequest } from "npm:@base44/sdk";

Deno.serve(async (req) => {
  const base44 = createClientFromRequest(req);

  // Access all data with admin-level permissions
  const allOrders = await base44.asServiceRole.entities.Orders.list();

  return Response.json({ orders: allOrders });
});
```

## Learn more

The best way to get started with the JavaScript SDK is to have Base44 build an app for you. Once you have an app, you can explore the generated code and experiment with the SDK to see how it works in practice. You can also ask Base44 to demonstrate specific features of the SDK.

For a deeper understanding, check out these guides:

1. [Base44 client](https://docs.base44.com/developers/references/sdk/getting-started/client) - Work with the client in frontend, backend, and external app contexts.
2. [Work with data](https://docs.base44.com/developers/references/sdk/getting-started/work-with-data) - Create, read, update, and delete data.
3. [Common SDK patterns](https://docs.base44.com/developers/references/sdk/getting-started/work-with-sdk) - Authentication, integrations, functions, and error handling.

For the complete documentation and API reference, visit the **[Base44 Developer Docs](https://docs.base44.com/developers/home)**.

## Development

### Build the SDK

Build the SDK from source:

```bash
npm install
npm run build
```

### Run tests

Run the test suite:

```bash
# Run all tests
npm test

# Run unit tests only
npm run test:unit

# Run with coverage
npm run test:coverage
```

For E2E tests, create a `tests/.env` file with:

```
BASE44_APP_ID=your_app_id
BASE44_AUTH_TOKEN=your_auth_token
```

### Generate documentation

Generate API documentation locally:

```bash
# Process and preview locally
npm run create-docs
cd docs
mintlify dev
```
