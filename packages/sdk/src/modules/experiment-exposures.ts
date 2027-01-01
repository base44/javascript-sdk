import type { AxiosInstance } from "axios";
import { v4 as uuid } from "uuid";
import { getClientAnalyticsQueue, isAnalyticsAllowed, isAnalyticsEnabled, onConsentChange } from "./analytics.js";

/** @internal */
export function createExposureTracker({
  axiosClient, appId, enabled, source = "browser", pageUrl,
}: {
  axiosClient: AxiosInstance;
  appId: string;
  enabled: boolean;
  source?: "browser" | "backend";
  pageUrl?: string;
}) {
  const queue = getClientAnalyticsQueue(axiosClient, appId);
  const tracked = new Set<string>();
  // A page reads its flags once, often before its banner repeats the visitor's earlier consent.
  const waiting = new Map<string, () => void>();
  let stopWatchingConsent: (() => void) | undefined;

  function sendOnConsent(key: string, send: () => void) {
    if (!waiting.has(key)) waiting.set(key, send);
    stopWatchingConsent ??= onConsentChange((granted) => {
      if (!granted) return;
      for (const sendWaiting of waiting.values()) sendWaiting();
      waiting.clear();
    });
  }

  return {
    track(
      assignment: { experiment_id: string; run_version: number; variant_key: string },
      identity: { visitorId: string; userId: string | null },
    ): void {
      if ((source === "browser" && typeof window === "undefined") || !isAnalyticsEnabled(enabled)) return;
      const { experiment_id, run_version, variant_key } = assignment;
      const key = JSON.stringify([experiment_id, run_version, variant_key, identity.userId, identity.visitorId]);
      if (tracked.has(key)) return;
      const authorization = identity.userId ? axiosClient.defaults.headers.common.Authorization : null;
      const event = {
        event_id: uuid(),
        event_name: "__experiment_exposure__",
        timestamp: new Date().toISOString(),
        session_id: identity.visitorId,
        page_url: pageUrl ?? (typeof window === "undefined" ? "/" : window.location.pathname),
        properties: { experiment_id, run_version, variant_key, source },
      };
      const { userId } = identity;
      const send = () => {
        const queued = queue.enqueue(event, typeof authorization === "string" ? authorization : null, userId, () => tracked.delete(key));
        if (queued) tracked.add(key);
      };
      if (isAnalyticsAllowed()) send();
      else sendOnConsent(key, send);
    },
    flush: queue.flush,
    cleanup: () => stopWatchingConsent?.(),
  };
}
