import { Buffer } from "node:buffer";
import { appAccountTokenFor } from "./account-token.js";
import { purchaseLedger } from "./ledger.js";
import { createNotificationVerifier } from "./notifications.js";
import type { IapClient, IapClientConfig } from "./purchases.types.js";
import { createAppleVerification } from "./signed-data.js";
import { createSubscriptionService, verifiedSubscription } from "./subscriptions.js";
import type { AppleAppIdentity } from "./types.js";
import { verifiedOneTime } from "./verifier.js";

// This hint only selects a verifier. Apple must sign the same environment in both payloads.
function notificationEnvironment(payload: string) {
  if (typeof payload !== "string") throw new TypeError("Supply a signed Apple notification.");
  const body = JSON.parse(Buffer.from(payload.split(".")[1], "base64url").toString("utf8"));
  const environment = body?.data?.environment ?? body?.summary?.environment ?? body?.appData?.environment;
  return environment === "Sandbox" || body?.externalPurchaseToken?.externalPurchaseId?.startsWith("SANDBOX")
    ? "Sandbox" : "Production";
}

/** @internal */
export function createPurchaseClient(config: IapClientConfig, roots: Buffer[], online: boolean): IapClient {
  const { base44, bundleId, appAppleId, subscriptionKey, sandboxUserIds = [] } = config;
  const products = new Map(Object.entries(config.products));
  if (!products.size || !Array.isArray(sandboxUserIds)) throw new TypeError("Configure products and a sandbox user list.");
  const plans = new Set<string>();
  for (const [id, product] of products) {
    if (!id) throw new TypeError("A product ID is required.");
    switch (product.type) {
      case "Consumable":
        if (!Number.isSafeInteger(product.credits) || product.credits < 1) throw new TypeError("Configure positive credits per pack.");
        break;
      case "Non-Consumable": break;
      case "Auto-Renewable Subscription": plans.add(id); break;
      default: throw new TypeError("Unsupported Apple product type.");
    }
  }

  function services(identity: AppleAppIdentity) {
    const apple = createAppleVerification(identity, roots, online);
    const verifyEvent = createNotificationVerifier(identity, roots, online);
    const subscriptions = plans.size ? createSubscriptionService({
      issuerId: subscriptionKey?.issuerId ?? "", keyId: subscriptionKey?.keyId ?? "",
      signingKey: subscriptionKey?.signingKey ?? "", productIds: [...plans], ...identity,
    }, roots, online) : undefined;
    const ledger = () => purchaseLedger(base44.asServiceRole.entities, identity);
    return { apple, verifyEvent, subscriptions, ledger, environment: identity.environment };
  }
  const production = services({ bundleId, appAppleId, environment: "Production" });
  const sandbox = services({ bundleId, environment: "Sandbox" });

  async function currentAccount() {
    const { id } = await base44.auth.me();
    const appAccountToken = appAccountTokenFor(id);
    const store = sandboxUserIds.includes(id) ? sandbox : production;
    return { appUserId: id, appAccountToken, store };
  }

  return {
    async getAccountToken() {
      return (await currentAccount()).appAccountToken;
    },

    async fulfillPurchase({ signedTransaction }) {
      const { appUserId, appAccountToken, store } = await currentAccount();
      const { apple, environment, ledger } = store;
      const tx = await apple.accountTransaction({ signedTransaction, appAccountToken });
      const product = products.get(tx.productId ?? "");
      if (!product) throw new Error("Unknown Apple product.");
      if (product.type === "Auto-Renewable Subscription") {
        const { transactionId, originalTransactionId, productId } = verifiedSubscription(tx, plans, environment);
        await ledger().grant({ appUserId, transactionId, originalTransactionId, productId, type: product.type, quantity: 1, credits: 0 });
        return { fulfilled: true, transactionId, environment };
      }

      const { transactionId, originalTransactionId, productId, quantity, type } = verifiedOneTime(tx, product.type, environment);
      const credits = product.type === "Consumable" ? product.credits * quantity : 0;
      if (!Number.isSafeInteger(credits)) throw new Error("Invalid Apple credit grant.");
      await ledger().grant({ appUserId, transactionId, originalTransactionId, productId, quantity, type, credits });
      return { fulfilled: true, transactionId, environment };
    },

    async getEntitlements() {
      const { appUserId, appAccountToken, store } = await currentAccount();
      return store.ledger().access(appUserId, appAccountToken, store.subscriptions);
    },

    async handleNotification({ signedPayload }) {
      const store = notificationEnvironment(signedPayload) === "Sandbox" ? sandbox : production;
      const event = await store.verifyEvent(signedPayload);
      if (event) await store.ledger().record(event);
    },
  };
}
