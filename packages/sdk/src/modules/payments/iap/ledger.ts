import type { EntitiesModule, EntityFilterQuery, EntityHandler, EntityPage } from "../../entities.types.js";
import { appAccountTokenFor } from "./apple.js";
import type { VerifiedAppleEvent } from "./notifications.js";
import type { AppleAppIdentity, AppleProduct } from "./types.js";
import type { verifiedSubscription } from "./verifier.js";

type Scope = Pick<AppleAppIdentity, "bundleId" | "environment">;
type Period = ReturnType<typeof verifiedSubscription>;
/** @internal */
export type Grant = Scope & Omit<Period, "revoked" | "isUpgraded"> & {
  appUserId: string;
  type: AppleProduct["type"];
  quantity: number;
  credits: number;
  status: "purchased" | "revoked" | "upgraded";
};
type Refund = Scope & VerifiedAppleEvent;

// Restores of a permanent unlock share one grant. Renewals have distinct paid periods.
function grantKey(type: Grant["type"]) {
  return type === "Non-Consumable" ? "originalTransactionId" : "transactionId";
}

// A renewal can arrive before its start, or an earlier period can be re-signed after a refund.
function replacesPeriod(next: Grant, current: Grant | undefined, now: number) {
  if (!current || !current.purchaseDate) return true;
  if (next.purchaseDate > now) return false;
  if (current.purchaseDate > now) return true;
  if (next.purchaseDate !== current.purchaseDate) return next.purchaseDate > current.purchaseDate;
  if (next.signedDate !== current.signedDate) return next.signedDate > current.signedDate;
  return next.status !== "purchased";
}

async function* records<T>(entity: EntityHandler<T>, query: EntityFilterQuery<T>) {
  let cursor: string | null = null;
  do {
    const page: EntityPage<T> = await entity.filter(query, { limit: 500, cursor });
    yield* page.items;
    cursor = page.next_cursor;
  } while (cursor);
}

async function append<T extends object>(
  entity: EntityHandler<T>, key: EntityFilterQuery<T>, record: T, requiredOnReplay: Partial<T> = record,
) {
  const { items } = await entity.filter(key, { limit: 1 });
  const saved = items[0] ?? await entity.create(record);
  const fields = Object.keys(items.length ? requiredOnReplay : record) as (keyof T)[];
  const intact = items.length
    ? fields.every(field => typeof saved[field] === typeof record[field])
    : fields.every(field => saved[field] === record[field]);
  if (!intact) {
    throw new Error("Purchase record was not saved intact. Check the Apple purchase entity schemas.");
  }
}

async function refunds(entity: EntityHandler<Refund>, scope: Scope, purchases: Grant[]) {
  const latest = new Map<string, Refund>();
  const byOriginal = new Map(purchases.map(row => [row.originalTransactionId, row]));
  const originals = [...byOriginal.keys()];
  // The filter travels in the URL. Keep each batch of Apple IDs small.
  for (let i = 0; i < originals.length; i += 50) {
    const query = { ...scope, originalTransactionId: { $in: originals.slice(i, i + 50) } };
    for await (const event of records(entity, query)) {
      const purchase = byOriginal.get(event.originalTransactionId);
      if (purchase?.type === "Auto-Renewable Subscription" && event.transactionId !== purchase.transactionId) continue;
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

  async function enroll(appUserId: string, { revoked, isUpgraded, ...period }: Period) {
    const status = isUpgraded ? "upgraded" : revoked ? "revoked" : "purchased";
    await append(grants, { ...scope, appUserId, transactionId: period.transactionId, status, expiresDate: period.expiresDate }, {
      ...scope, appUserId, ...period, type: "Auto-Renewable Subscription", status, quantity: 1, credits: 0,
    });
  }

  return {
    enroll,

    async renew(period: Period, appAccountToken: string) {
      const query = { ...scope, originalTransactionId: period.originalTransactionId, type: "Auto-Renewable Subscription" } as const;
      const { items: [owner] } = await grants.filter(query, { limit: 1 });
      if (!owner) return;
      if (appAccountTokenFor(owner.appUserId) !== appAccountToken) throw new Error("Subscription owner mismatch.");
      await enroll(owner.appUserId, period);
    },

    async grant({ purchaseDate, signedDate, ...purchase }: Omit<Grant, keyof Scope | "expiresDate" | "status">) {
      const key = grantKey(purchase.type);
      const grant = { ...scope, ...purchase };
      await append(grants, { ...scope, appUserId: purchase.appUserId, [key]: purchase[key] }, {
        ...grant, purchaseDate, signedDate, expiresDate: 0, status: "purchased",
      }, grant);
    },

    async record(event: VerifiedAppleEvent) {
      await append(events, { ...scope, notificationUUID: event.notificationUUID }, { ...scope, ...event });
    },

    async read(appUserId: string) {
      // Concurrent deliveries can both insert. Only distinct signed purchases contribute to access.
      const purchases = new Map<string, Grant>();
      const periods = new Map<string, Grant>();
      const now = Date.now();
      for await (const row of records(grants, { ...scope, appUserId })) {
        if (row.type === "Auto-Renewable Subscription") {
          if (replacesPeriod(row, periods.get(row.originalTransactionId), now)) {
            periods.set(row.originalTransactionId, row);
          }
        } else {
          const key = row[grantKey(row.type)];
          if (!purchases.has(key)) purchases.set(key, row);
        }
      }
      const eventsById = await refunds(events, scope, [...purchases.values(), ...periods.values()]);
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
      for (const period of periods.values()) {
        const event = eventsById.get(period.originalTransactionId);
        if (period.status === "upgraded" || !event) continue;
        if (event.notificationType !== "REFUND_REVERSED") period.status = "revoked";
        else if (event.signedDate > period.signedDate) period.status = "purchased";
      }
      return { credits, unlocks: [...unlocks], periods };
    },
  };
}
