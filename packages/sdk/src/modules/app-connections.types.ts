/**
 * Uses resources that another app in the same workspace has shared with this app.
 *
 * - Read, create, update, and delete records with independent permissions.
 * - Call a shared function or send a message to a shared agent.
 *
 * The connection acts as your app. Check the current user's permissions in your
 * backend function before making a call or returning data. The provider's record
 * access rules don't filter results for the current user.
 *
 * ## Authentication modes
 *
 * Requires [service role authentication](/developers/references/sdk/getting-started/client#service-role)
 * in a backend function (`base44.asServiceRole.appConnections`).
 */
export interface AppConnectionsModule {
  /**
   * Gets a client for another app. Creating the client doesn't grant access.
   * Each call checks the current grant.
   *
   * @param providerId - The other app's ID. Renaming the app doesn't change its ID.
   * @returns A client scoped to the other app.
   * @throws {Error} If the app ID is invalid.
   * @example
   * ```ts
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * const { id } = await crm.create("Lead", { name: "Alice" });
   * ```
   */
  forApp(providerId: string): AppConnection;
}

/** Calls the selected provider as the current app. */
export interface AppConnection {
  /**
   * Reads a page of records with optional equality filters.
   * @param entity - Shared table name.
   * @param options - Filter, cursor from the previous page, and page size from 1 to 100. Defaults to 50.
   * @returns Records and the next cursor, or null at the end.
   * @throws {Base44Error} If the app lacks read access.
   * @example
   * ```ts
   * const user = await base44.auth.me();
   * if (!user?.id) throw new Error("Sign in first");
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * const page = await crm.list("Deal", { filter: { customer_id: user.id } });
   * ```
   */
  list(entity: string, options?: {
    filter?: Record<string, string | number | boolean | null>;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: Record<string, unknown>[]; next_cursor: string | null }>;

  /**
   * Creates one record in the other app.
   * @param entity - Shared table name.
   * @param data - Fields to save.
   * @returns Only the new record ID.
   * @throws {Base44Error} If the app lacks create access.
   * @example
   * ```ts
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * const lead = await crm.create("Lead", { name: "Alice" });
   * ```
   */
  create(entity: string, data: Record<string, unknown>): Promise<{ id: string }>;

  /**
   * Updates one record after your backend verifies the caller can edit it.
   * @param entity - Shared table name.
   * @param id - Record ID.
   * @param data - Fields to change.
   * @returns The updated record ID.
   * @throws {Base44Error} If the app lacks update access.
   * @example
   * ```ts
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * await crm.update("Lead", "6820f3a4e7b91d003c45a1fa", { status: "new" });
   * ```
   */
  update(entity: string, id: string, data: Record<string, unknown>): Promise<{ id: string }>;

  /**
   * Deletes one record after your backend verifies the caller can delete it.
   * @param entity - Shared table name.
   * @param id - Record ID.
   * @returns A success confirmation.
   * @throws {Base44Error} If the app lacks delete access.
   * @example
   * ```ts
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * await crm.delete("Lead", "6820f3a4e7b91d003c45a1fa");
   * ```
   */
  delete(entity: string, id: string): Promise<{ success: boolean }>;

  /**
   * Calls a shared function without a current user in the provider app.
   * @param name - Shared function name.
   * @param data - Function arguments.
   * @returns The function result.
   * @throws {Base44Error} If invocation is denied or the function requires a user.
   * @example
   * ```ts
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * const quote = await crm.invoke("calculateQuote", { productId: "123" });
   * ```
   */
  invoke(name: string, data: Record<string, unknown>): Promise<unknown>;

  /**
   * Starts a new conversation with a shared agent.
   * @param name - Shared agent name.
   * @param message - Message text.
   * @returns The agent's reply.
   * @throws {Base44Error} If the app lacks access to this agent.
   * @example
   * ```ts
   * const crm = base44.asServiceRole.appConnections.forApp("6820f3a4e7b91d003c45a1f9");
   * const reply = await crm.sendMessage("salesAssistant", "Help prepare a quote");
   * ```
   */
  sendMessage(name: string, message: string): Promise<{ message: string }>;
}
