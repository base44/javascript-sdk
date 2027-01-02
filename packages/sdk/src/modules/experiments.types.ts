/** A stable, read-only view of the browser's current feature flags. */
export interface ExperimentsSnapshot {
  /** Resolved flags. Empty when the runtime is absent or identity is unresolved. */
  readonly flags: Readonly<Record<string, boolean>>;
  /** Whether the SDK is resolving the current user's identity. */
  readonly isLoading: boolean;
}

/**
 * Evaluates feature flags locally from platform-provided configuration and identity.
 *
 * - Reads flags and reports experiment exposures when a flag is used.
 * - Synchronizes assignments with this client's SDK login, token changes, and logout.
 * - Provides readiness and subscriptions without requiring React.
 *
 * Use one client for the app whose runtime is on the page.
 * Browsers read the platform bootstrap. Servers and Workers use the request-scoped
 * context passed by {@linkcode createClientFromRequest | createClientFromRequest()}, or
 * explicit {@linkcode createClient | createClient()} options.
 * Missing context returns fallbacks. For authenticated first render, the platform's
 * common auth bootstrap must supply a resolved identity before mounting the app.
 * Goal conversions use the existing {@link AnalyticsModule | analytics module}.
 * Visitor-keyed conversions share the injected runtime's visitor ID. When browser
 * storage is blocked, the platform must supply a unique per-page ID; attribution
 * then lasts for that page only, not across reloads or tabs.
 *
 * ## Authentication modes
 *
 * This module is available in anonymous and user authentication modes (`base44.experiments`).
 */
export interface ExperimentsModule {
  /**
   * Reads a flag and queues a best-effort exposure for its current assignment.
   *
   * Never starts an authentication request. Reads return the fallback while the
   * app's normal auth initialization is pending or failed. Supply trusted bootstrap
   * identity or let the app's existing auth.me()/login flow resolve it.
   *
   * Call only where the feature is used. A read counts as exposure, not proof of
   * visibility. Preview overrides and flags without an assignment are not tracked.
   * Exposures respect the client's analytics setting and the visitor's analytics
   * consent, and are deduplicated per client, experiment run, variant, and identity. Network and server failures retry up to
   * three attempts within five seconds of batch delivery, preserving the event ID,
   * timestamp and credentials. HTTP successes (including rejected measurements) and client errors
   * are terminal. On servers, exposures share the Analytics batch with compatible
   * ordinary events. Credentials and user/visitor identities are captured when tracking.
   * Only exposures are retried; ordinary goals retain single-attempt delivery.
   * On servers, use the runtime's background lifetime mechanism.
   *
   * @param flagKey - Feature flag key defined in your app.
   * @param fallback - Value for an unavailable flag or unresolved identity. Defaults to `false`.
   * @returns The evaluated boolean, or the fallback when unavailable.
   * @example
   * ```typescript
   * await base44.experiments.ready();
   * const showNewCheckout = base44.experiments.isEnabled('new_checkout');
   * ```
   */
  isEnabled(flagKey: string, fallback?: boolean): boolean;

  /**
   * Returns the current flags and identity-loading state without tracking exposures.
   *
   * Observes identity resolution without starting it. The returned object retains its
   * reference until its values change, for use with external-store subscriptions.
   * Use {@link ExperimentsModule.isEnabled | isEnabled()} at the feature boundary
   * to record exposure rather than displaying a variant directly from this snapshot.
   *
   * @returns A stable, read-only snapshot.
   * @example
   * ```typescript
   * const { isLoading } = base44.experiments.getSnapshot();
   * ```
   */
  getSnapshot(): ExperimentsSnapshot;

  /**
   * Returns the immutable initial platform snapshot for matching server render and hydration.
   *
   * @returns The snapshot the page was first rendered with.
   * @example
   * ```typescript
   * const snapshot = useSyncExternalStore(
   *   base44.experiments.subscribe,
   *   base44.experiments.getSnapshot,
   *   base44.experiments.getServerSnapshot
   * );
   * ```
   */
  getServerSnapshot(): ExperimentsSnapshot;

  /**
   * Listens for flag or loading-state changes caused by this client's SDK auth flows.
   *
   * Does not poll for platform configuration changes or observe token writes outside
   * the SDK. {@link Base44Client.cleanup | cleanup()} removes all listeners.
   *
   * @param listener - Callback invoked when the snapshot changes.
   * @returns A function that removes the listener.
   * @example
   * ```typescript
   * const unsubscribe = base44.experiments.subscribe(() => {
   *   renderCheckout(base44.experiments.isEnabled('new_checkout'));
   * });
   * unsubscribe();
   * ```
   */
  subscribe(listener: () => void): () => void;

  /**
   * Waits for the app's common auth initialization, including a token change.
   *
   * Resolves with empty flags after an identity lookup failure. Retrying authentication
   * belongs to the normal auth flow. Missing runtimes resolve immediately. This does not wait for a future
   * runtime injection or for exposure delivery, and never records an exposure itself.
   *
   * @returns A snapshot after the current identity lookup settles.
   * @example
   * ```typescript
   * await base44.experiments.ready();
   * renderCheckout(base44.experiments.isEnabled('new_checkout'));
   * ```
   */
  ready(): Promise<ExperimentsSnapshot>;

  /**
   * Flushes this client's queued Analytics goals and exposures without rejecting.
   * The flush settles within five seconds. Exhausted or rejected events are
   * dropped and are not retried by later reads or flushes. Settlement is not proof
   * of ingestion, and raw storage is not exactly-once. No new exposures are created.
   * Worker handlers should use `ctx.waitUntil(client.experiments.flush())` instead
   * of awaiting Analytics on the application response path. Other runtimes must use
   * their supported background lifetime mechanism; fire-and-forget alone may be cut off.
   * Base44's legacy Cloudflare runtime exposes `globalThis.Base44.waitUntil(...)`;
   * the newer runtime exports `waitUntil` from `base44:runtime`. Use the API provided
   * by your deployed runtime. Deno without a background lifetime API must await flush.
   *
   * @returns A promise that resolves when the current batch deliveries settle.
   * @example
   * ```typescript
   * // In a Worker handler with an execution context:
   * ctx.waitUntil(base44.experiments.flush());
   * ```
   */
  flush(): Promise<void>;
}
