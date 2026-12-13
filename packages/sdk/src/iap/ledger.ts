import type { EntitiesModule, EntityFilterQuery, EntityHandler, EntityPage } from "../modules/entities.types.js";
import type { VerifiedAppleEvent } from "./notifications.js";
import type { AppleAppIdentity, AppleSubscriptionService } from "./types.js";
import type { AppleEntitlements, AppleProduct } from "./purchases.types.js";

type Scope = Pick<AppleAppIdentity, "bundleId" | "environment">;
type Purchase = Scope & { transactionId: string; originalTransactionId: string; productId: string };
type Grant = Purchase & { appUserId: string; type: AppleProduct["type"]; quantity: number; credits: number };
type Refund = Purchase & Pick<VerifiedAppleEvent, "notificationUUID" | "notificationType" | "signedDate">;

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
  // A restore or renewal can have a new transaction ID for the same original purchase.
  const incomplete = fields.some(field => typeof saved[field] !== typeof record[field]);
  if (incomplete || (!items.length && fields.some(field => saved[field] !== record[field]))) {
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
      const { transactionId, originalTransactionId, type, appUserId } = purchase;
      const key = type === "Consumable" ? { transactionId } : { originalTransactionId };
      await append(grants, { ...scope, appUserId, ...key }, { ...scope, ...purchase });
    },

    async record(event: VerifiedAppleEvent) {
      const { notificationUUID, notificationType, signedDate, transactionId, originalTransactionId, productId } = event;
      await append(events, { ...scope, notificationUUID }, {
        ...scope, notificationUUID, notificationType, signedDate, transactionId, originalTransactionId, productId,
      });
    },

    async access(appUserId: string, appAccountToken: string, service?: AppleSubscriptionService): Promise<AppleEntitlements> {
      // Concurrent deliveries can both insert. Only distinct signed purchases contribute to access.
      const purchases = new Map<string, Grant>();
      const subscriptions = new Set<string>();
      for await (const row of records(grants, { ...scope, appUserId })) {
        if (row.type === "Auto-Renewable Subscription") {
          subscriptions.add(row.originalTransactionId);
        } else {
          const key = row.type === "Consumable" ? row.transactionId : row.originalTransactionId;
          if (!purchases.has(key)) purchases.set(key, row);
        }
      }
      const eventsById = await refunds(events, scope, [...purchases.values()].map(row => row.originalTransactionId));
      const unlocks = new Set<string>();
      const access: AppleEntitlements = { environment, credits: 0, unlocks: [], subscriptions: [] };
      for (const row of purchases.values()) {
        const event = eventsById.get(row.originalTransactionId);
        if (event && event.notificationType !== "REFUND_REVERSED") continue;
        if (row.type === "Non-Consumable") {
          unlocks.add(row.productId);
        } else if (row.type === "Consumable" && Number.isSafeInteger(row.credits) && row.credits > 0) {
          access.credits += row.credits;
        } else {
          throw new Error("Invalid Apple purchase grant. Check the ApplePurchaseGrant schema.");
        }
      }
      access.unlocks = [...unlocks];
      // A refund of a previous period must not revoke a later paid renewal.
      for (const originalTransactionId of subscriptions) {
        if (!service) throw new Error("Configure Apple subscription products and credentials for existing plans.");
        access.subscriptions.push(await service.getStatus({ originalTransactionId, appAccountToken }));
      }
      return access;
    },
  };
}
