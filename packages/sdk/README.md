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

- **[`agents`](https://docs.base44.com/developers/references/sdk/docs/interfaces/agents)**: Interact with AI agents and manage conversations.
- **[`analytics`](https://docs.base44.com/developers/references/sdk/docs/interfaces/analytics)**: Track custom events in your app.
- **[`app-logs`](https://docs.base44.com/developers/references/sdk/docs/interfaces/app-logs)**: Access and query app logs.
- **[`auth`](https://docs.base44.com/developers/references/sdk/docs/interfaces/auth)**: Manage user authentication, registration, and session handling.
- **[`connectors`](https://docs.base44.com/developers/references/sdk/docs/interfaces/connectors)**: Manage OAuth connections and access tokens for third-party services.
- **[`entities`](https://docs.base44.com/developers/references/sdk/docs/interfaces/entities)**: Work with your app's data entities using CRUD operations.
- **[`functions`](https://docs.base44.com/developers/references/sdk/docs/interfaces/functions)**: Execute backend functions.
- **[`integrations`](https://docs.base44.com/developers/references/sdk/docs/type-aliases/integrations)**: Access pre-built and third-party integrations.
- **[`payments`](https://docs.base44.com/developers/references/sdk/docs/interfaces/payments)**: Embed checkouts, look up purchases, and handle refunds and subscriptions with the service role.

## iOS in-app purchases

Use `window.base44NativeBridge.iap` for checkout in a branded iOS app. Import the SDK's
`@base44/sdk/iap` entry in backend code only. Use direct purchases with Family Sharing off.

### Set up the app

Configure the app's products in App Store Connect. To create drafts programmatically, run
`createAppleProductCatalog({appAppleId, issuerId, keyId, signingKey})` in an owner-authorized
setup operation with a separate App Store Connect team API key. Use `createProduct` for a credit
pack or permanent unlock. Use `createSubscriptionGroup` and `createSubscription` for plans.
Check App Store Connect before retrying an uncertain creation. The owner completes prices,
availability, localizations and review there. Keep the team key out of the checkout flow.

Save each object exported in `APPLE_PURCHASE_SCHEMAS` as `base44/entities/<name>.jsonc`.
Deploy both `ApplePurchaseGrant` and `ApplePurchaseEvent` with their service-only permissions
before accepting payments. Create a client for each request using server configuration.

```typescript
import { createClientFromRequest } from "@base44/sdk";
import { createIapClient } from "@base44/sdk/iap";

const iap = createIapClient({
  base44: createClientFromRequest(request),
  bundleId: "com.example.shop",
  appAppleId: 123456789,
  products: {
    "shop.credits.10": { type: "Consumable", credits: 10 },
    "shop.unlock": { type: "Non-Consumable" },
    "shop.pro.monthly": { type: "Auto-Renewable Subscription" },
  },
  sandboxUserIds: ["dedicated-test-account"],
  subscriptionKey: { issuerId, keyId, signingKey },
});
```

Use an App Store Connect In-App Purchase key from backend secrets for subscriptions.
Omit `subscriptionKey` for one-time purchases alone. Keep retired products in the server
catalog for restores and unfinished purchases. Use dedicated app user IDs for TestFlight
and App Review. Only listed users receive Sandbox grants. All others use Production.

### Deliver purchases and check access

1. Return `{appAccountToken: await iap.getAccountToken()}` to the signed-in buyer.
   Pass that UUID to the bridge's `purchase` method with the chosen product ID.
2. Send each completed, outstanding or restored transaction's `jws` to the authenticated
   backend. Return `await iap.fulfillPurchase({signedTransaction: jws})`. The SDK checks
   Apple's signature, app, environment, buyer, product and quantity before recording delivery.
3. Call `finishTransaction` only when `fulfilled === true` and the returned `transactionId`
   matches that transaction. Retry unfinished deliveries after sign-in or relaunch.
4. Use `await iap.getEntitlements()` on the server before granting access. Check `unlocks`
   for a product ID or `subscriptions` for an active plan with the expected product ID.
   Apple determines current subscription access, including grace and paid-through cancellation.
   If verification fails, retry without extending access.

`credits` counts each signed purchase once, even if simultaneous deliveries inserted duplicate
records. It is the total purchased after refunds. Track and subtract spending separately for
the same user and `environment`. Never increment a second credit balance on acknowledgment.

### Handle notifications

Configure [App Store Server Notifications V2](https://developer.apple.com/documentation/appstoreservernotifications)
for Sandbox and Production. In a dedicated public backend function, read `signedPayload` from
Apple's POST body and call `await iap.handleNotification({signedPayload})`. Apple authenticates
this request with its signature. Respond with success only after the call resolves. A failed
write must let Apple retry. A refund or revocation removes the entire one-time grant,
even if Apple notifies the app before delivery. This includes partial refunds. A later signed
reversal restores the grant. Apps that prorate credits need their own reconciliation policy.

Apps with their own purchase storage can use `appAccountTokenFor`, `createApplePurchaseVerifier`
and `createAppleSubscriptionService` directly. Those lower-level helpers leave delivery,
deduplication and reconciliation to the app.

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
