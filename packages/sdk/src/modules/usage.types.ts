/**
 * What to group usage by in {@linkcode UsageModule.query | query()}.
 *
 * - `'user'`: One item per app user, plus one each for visitors and background work.
 * - `'tool'`: One item per tool, such as `'invoke_llm'`.
 * - `'day'`: One item per UTC day.
 */
export type UsageGroupBy = "user" | "tool" | "day";

/**
 * Parameters for {@linkcode UsageModule.query | query()}.
 */
export interface UsageQueryParams {
  /** Start of the range, inclusive, as a `Date` or an ISO 8601 string. A string with no offset is read as UTC. */
  since: Date | string;
  /** End of the range, exclusive, as a `Date` or an ISO 8601 string. Defaults to now. */
  until?: Date | string;
  /** Only this app user's usage. */
  user_id?: string;
  /** Only this tool's usage, such as `'invoke_llm'`. */
  tool?: string;
  /** Group items by up to two of `'user'`, `'tool'`, and `'day'`. Without it, the result has the total only. */
  group_by?: UsageGroupBy[];
  /** Items per page, from `1` to `500`. Defaults to `50`. */
  limit?: number;
  /** The `next_cursor` of the previous page. Pass the same other parameters with it. */
  cursor?: string;
}

/**
 * Credits and calls, in total or for one item of a {@linkcode UsageResult}.
 */
export interface UsageAmount {
  /** Credits spent, in the result's `unit`. */
  credits: number;
  /** Number of charged calls, failed ones included. */
  calls: number;
}

/**
 * One group of a {@linkcode UsageResult}. It carries the keys it's grouped by.
 */
export interface UsageItem extends UsageAmount {
  /** The app user's ID, or `null` with a `reason` when no app user caused the usage. Set when grouped by `'user'`. */
  user_id?: string | null;
  /**
   * Why `user_id` is `null`.
   *
   * - `'visitor'`: Someone used the app without signing in.
   * - `'background'`: Work no app user started, such as service role calls, workflows, and automations.
   */
  reason?: "visitor" | "background" | null;
  /** The tool, such as `'invoke_llm'`, `'generate_image'`, `'email_sent'`, or `'file_upload'`. Set when grouped by `'tool'`. */
  tool?: string | null;
  /** The UTC day, as `YYYY-MM-DD`. Set when grouped by `'day'`. */
  date?: string | null;
}

/**
 * The result of {@linkcode UsageModule.query | query()}.
 */
export interface UsageResult {
  /** Start of the range, inclusive, as an ISO 8601 timestamp. */
  since: string;
  /** End of the range, exclusive, as an ISO 8601 timestamp. */
  until: string;
  /** The unit of every `credits` value, which is the unit the app's workspace is billed in. */
  unit: "integration_credits" | "unified_credits";
  /**
   * The first UTC day (`YYYY-MM-DD`) whose figures are complete, when the range starts earlier. Days before it are
   * missing some per-user spend and read low. `null` when the whole range is complete.
   */
  complete_since: string | null;
  /** Everything the app used in the range, with the filters applied. */
  total: UsageAmount;
  /** One page of groups, largest first. Grouped by `'day'` alone, oldest day first. `null` without `group_by`. */
  items: UsageItem[] | null;
  /** Cursor for the next page, or `null` on the last page. */
  next_cursor: string | null;
}

/**
 * Usage module for reading what your app spends in credits.
 *
 * Shows how many credits your app used and how many calls it made, in total or per app user, tool, or UTC day. Use it to cap a heavy user, bill your own customers, or show users their usage. Items carry user IDs only. To show a user's name or email, read them from the `User` entity. An ID that isn't there belongs to a deleted user, or to a workspace member who tried the app in the builder.
 *
 * ## Authentication modes
 *
 * This module is only available to use with a client in [service role authentication mode](/developers/references/sdk/getting-started/client#service-role) (`base44.asServiceRole.usage`), which means it can only be used in backend environments.
 */
export interface UsageModule {
  /**
   * Reads the app's usage between two times.
   *
   * The range is exact to the second. Items add up to the total. With `group_by`, results come in pages of up to `limit` items, so pass `next_cursor` back as `cursor` until it's `null`. Usage is kept for 13 months.
   *
   * @param params - The range, filters, and grouping.
   * @returns Promise resolving to the usage in the range. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws).
   * @throws `invalid_time_range`: The `since` time isn't before `until`.
   * @throws `invalid_group_by`: More than two groups, or a repeated or unknown one.
   * @throws `invalid_limit`: The `limit` is out of range.
   * @throws `invalid_cursor`: The cursor is invalid, expired, or from another query.
   * @throws `server_credentials_required`: The client isn't in service role authentication mode.
   * @throws `account_usage_unavailable`: The app has accounts, and usage can't be split by account yet.
   * @throws `billing_unit_unavailable`: The workspace's billing unit couldn't be read. Try again.
   * @throws `rate_limited`: You made more than 60 queries in the last minute.
   *
   * @example
   * ```typescript
   * // Credits each user spent this month
   * const since = new Date();
   * since.setUTCDate(1);
   * since.setUTCHours(0, 0, 0, 0);
   * const usage = await base44.asServiceRole.usage.query({ since, group_by: ['user'] });
   * for (const item of usage.items ?? []) {
   *   console.log(item.user_id ?? item.reason, item.credits);
   * }
   * ```
   *
   * @example
   * ```typescript
   * // Read every page of one user's usage per tool and day
   * let cursor: string | undefined;
   * do {
   *   const page = await base44.asServiceRole.usage.query({
   *     since: '2026-12-01T00:00:00Z',
   *     user_id: userId,
   *     group_by: ['tool', 'day'],
   *     cursor,
   *   });
   *   console.log(page.items);
   *   cursor = page.next_cursor ?? undefined;
   * } while (cursor);
   * ```
   */
  query(params: UsageQueryParams): Promise<UsageResult>;
}
