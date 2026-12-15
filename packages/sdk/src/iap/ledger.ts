import type { EntitiesModule, EntityFilterQuery, EntityHandler, EntityPage } from "../modules/entities.types.js";
import type { VerifiedAppleEvent } from "./notifications.js";
import type { AppleAppIdentity } from "./types.js";
import type { verifiedPurchase } from "./verifier.js";

type Scope = Pick<AppleAppIdentity, "bundleId" | "environment">;
type Grant = Scope & ReturnType<typeof verifiedPurchase> & { appUserId: string; credits: number };
type Refund = Scope & VerifiedAppleEvent;

// StoreKit can assign a new transaction ID to a restore or a renewal.
function grantKey(type: Grant["type"]) {
  return type === "Consumable" ? "transactionId" : "originalTransactionId";
}

async function* records<T>(entity: EntityHandler<T>, query: EntityFilterQuery<T>) {
  let cursor: string | null = null;
  do {
    const page: EntityPage<T> = await entity.filter(query, { limit: 500, cursor });
    yield* page.items;
    cursor = page.next_cursor;
  } while (cursor);
}

async function append<T extends object>(entity: EntityHandler<T>, key: EntityFilterQuery<T>, record: T) {
  const { items } = await entity.filter(key, { limit: 1 });
  const saved = items[0] ?? await entity.create(record);
  const fields = Object.keys(record) as (keyof T)[];
  const intact = items.length
    ? fields.every(field => typeof saved[field] === typeof record[field])
    : fields.every(field => saved[field] === record[field]);
  if (!intact) {
    throw new Error("Purchase record was not saved intact. Check the Apple purchase entity schemas.");
  }
}

async function refunds(entity: EntityHandler<Refund>, scope: Scope, originals: string[]) {
  const latest = new Map<string, Refund>();
  // The filter travels in the URL. Keep each batch of Apple IDs small.
  for (let i = 0; i < originals.length; i += 50) {
    const query = { ...scope, originalTransactionId: { $in: originals.slice(i, i + 50) } };
    for await (const event of records(entity, query)) {
      const previous = latest.get(event.originalTransactionId);
      if (!previous || event.signedDate > previous.signedDate ||
          (event.signedDate === previous.signedDate && event.notificationType !== "REFUND_REVERSED")) {
        latest.set(event.originalTransactionId, event);
      }
    }
  }
  return latest;
}

/** @internal */
export function purchaseLedger(entities: EntitiesModule, identity: AppleAppIdentity) {
  const { bundleId, environment } = identity;
  const scope = { bundleId, environment };
  const grants: EntityHandler<Grant> = entities.ApplePurchaseGrant;
  const events: EntityHandler<Refund> = entities.ApplePurchaseEvent;

  return {
    async grant(purchase: Omit<Grant, keyof Scope>) {
      const key = grantKey(purchase.type);
      await append(grants, { ...scope, appUserId: purchase.appUserId, [key]: purchase[key] }, { ...scope, ...purchase });
    },

    async record(event: VerifiedAppleEvent) {
      await append(events, { ...scope, notificationUUID: event.notificationUUID }, { ...scope, ...event });
    },

    async read(appUserId: string) {
      // Concurrent deliveries can both insert. Only distinct signed purchases contribute to access.
      const purchases = new Map<string, Grant>();
      const subscriptionIds = new Set<string>();
      for await (const row of records(grants, { ...scope, appUserId })) {
        if (row.type === "Auto-Renewable Subscription") {
          subscriptionIds.add(row.originalTransactionId);
        } else {
          const key = row[grantKey(row.type)];
          if (!purchases.has(key)) purchases.set(key, row);
        }
      }
      const eventsById = await refunds(events, scope, [...purchases.values()].map(row => row.originalTransactionId));
      const unlocks = new Set<string>();
      let credits = 0;
      for (const row of purchases.values()) {
        const event = eventsById.get(row.originalTransactionId);
        if (event && event.notificationType !== "REFUND_REVERSED") continue;
        if (row.type === "Non-Consumable") {
          unlocks.add(row.productId);
        } else if (row.type === "Consumable" && Number.isSafeInteger(row.credits) && row.credits > 0) {
          credits += row.credits;
        } else {
          throw new Error("Invalid Apple purchase grant. Check the ApplePurchaseGrant schema.");
        }
      }
      return { credits, unlocks: [...unlocks], subscriptionIds };
    },
  };
}
