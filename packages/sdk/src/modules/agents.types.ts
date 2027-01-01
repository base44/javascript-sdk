import { AxiosInstance } from "axios";
import { RoomsSocket } from "../utils/socket-utils.js";
import { ModelFilterParams } from "../types.js";

/**
 * Registry of agent names. The [`types generate`](/developers/references/cli/commands/types-generate) command fills this registry, then [`AgentName`](#agentname) resolves to a union of the keys.
 */
export interface AgentNameRegistry {}

/**
 * Union of all agent names from the [`AgentNameRegistry`](#agentnameregistry). Defaults to `string` when no types have been generated.
 *
 * @example
 * ```typescript
 * // Using generated agent name types
 * // With generated types, you get autocomplete on agent names
 * const conversation = await base44.agents.createConversation({ agent_name: 'SupportBot' });
 * ```
 */
export type AgentName = keyof AgentNameRegistry extends never
  ? string
  : keyof AgentNameRegistry;

/**
 * Reasoning information for an agent message.
 *
 * Contains details about the agent's reasoning process when generating a response.
 */
export interface AgentMessageReasoning {
  /** When reasoning started. */
  start_date: string;
  /** When reasoning ended. */
  end_date?: string;
  /** Reasoning content. */
  content: string;
}

/**
 * A tool call made by the agent.
 *
 * Represents a function or tool that the agent invoked during message generation.
 */
export interface AgentMessageToolCall {
  /** Tool call ID. */
  id: string;
  /** Name of the tool called. */
  name: string;
  /** Arguments passed to the tool as JSON string. */
  arguments_string: string;
  /** Status of the tool call. */
  status: "running" | "success" | "error" | "stopped" | "waiting_for_user_input";
  /** Results from the tool call. */
  results?: string;
}

/**
 * Token usage statistics for an agent message.
 *
 * Tracks the number of tokens consumed when generating the message.
 */
export interface AgentMessageUsage {
  /** Number of tokens in the prompt. */
  prompt_tokens?: number;
  /** Number of tokens in the completion. */
  completion_tokens?: number;
}

/**
 * Custom context provided with an agent message.
 *
 * Additional contextual information that can be passed to the agent.
 */
export interface AgentMessageCustomContext {
  /** Context message. */
  message: string;
  /** Associated data for the context. */
  data: Record<string, any>;
  /** Type of context. */
  type: string;
}

/**
 * Metadata about when and by whom a message was created.
 */
export interface AgentMessageMetadata {
  /** When the message was created. */
  created_date: string;
  /** Email of the user who created the message. */
  created_by_email: string;
  /** Full name of the user who created the message. */
  created_by_full_name: string;
}

/**
 * An agent conversation containing messages exchanged with an AI agent.
 */
export interface AgentConversation {
  /** Unique identifier for the conversation. */
  id: string;
  /** App ID. */
  app_id: string;
  /** Name of the agent in this conversation. */
  agent_name: string;
  /** ID of the user who created the conversation. */
  created_by_id: string;
  /** When the conversation was created. */
  created_date: string;
  /** When the conversation was last updated. */
  updated_date: string;
  /** Array of messages in the conversation. */
  messages: AgentMessage[];
  /** Optional metadata associated with the conversation. */
  metadata?: Record<string, any>;
}

/**
 * A message in an agent conversation.
 */
export interface AgentMessage {
  /** Unique identifier for the message. */
  id: string;
  /** Role of the message sender. */
  role: "user" | "assistant" | "system";
  /** When the message was created. */
  created_date: string;
  /** When the message was last updated. */
  updated_date: string;
  /** Optional reasoning information for the message. */
  reasoning?: AgentMessageReasoning | null;
  /** Message content. */
  content?: string | Record<string, any>;
  /** URLs to files attached to the message. */
  file_urls?: string[];
  /** Tool calls made by the agent. */
  tool_calls?: AgentMessageToolCall[];
  /** Token usage statistics. */
  usage?: AgentMessageUsage;
  /** Whether the message is hidden from the user. */
  hidden?: boolean;
  /** Custom context provided with the message. */
  custom_context?: AgentMessageCustomContext[];
  /** Model used to generate the message. */
  model?: string;
  /** Checkpoint ID for the message. */
  checkpoint_id?: string;
  /** Metadata about when and by whom the message was created. */
  metadata?: AgentMessageMetadata;
  /** Additional custom parameters for the message. */
  additional_message_params?: Record<string, any>;
}

/**
 * Parameters for creating a new conversation.
 */
export interface CreateConversationParams {
  /** The name of the agent to create a conversation with. */
  agent_name: AgentName;
  /** Optional metadata to attach to the conversation. */
  metadata?: Record<string, any>;
}

/**
 * Parameters for {@linkcode AgentsModule.sendAgentMessage | sendAgentMessage()} and {@linkcode AgentsModule.sendSystemMessage | sendSystemMessage()}.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentAppMessageParams {
  /** The text, up to 4,000 characters. With `sendAgentMessage()` it's the message the user sees. With `sendSystemMessage()` it's the instruction for the agent, which the user never sees. */
  content: string;
  /** A key for retrying the call safely, 1 to 128 characters. For 24 hours, a repeat with the same key and content returns the first result without sending again or running the agent again. */
  idempotencyKey?: string;
}

/**
 * A place where a message that the app sent as the agent can go: the app's own chat, or the user's linked WhatsApp or Telegram chat.
 *
 * @internal
 * @alpha Developer preview.
 */
export type AgentAppMessageChannel = "app_chat" | "whatsapp" | "telegram";

/**
 * The user that {@linkcode AgentsModule.sendAgentMessage | sendAgentMessage()} and {@linkcode AgentsModule.sendSystemMessage | sendSystemMessage()} reach, and the agent that messages them.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentAppMessageRecipient {
  /** The name of the agent. */
  agentName: AgentName;
  /** ID of the app user, such as the `created_by_id` of a record they created or the `user_id` that a sign-up workflow gets. */
  userId: string;
  /** The only place to send the message. If the user didn't link that channel or turned its messages off, or the send fails, the message goes to the app's chat instead. Defaults to the app's chat and the messaging channel the user linked to the agent. If they linked more than one, it's the one they use most. */
  channel?: AgentAppMessageChannel;
}

/**
 * Where a message that the app sent as the agent was delivered.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentAppMessageDelivery {
  /** Where the message went. The value is `'app_chat'` for a conversation in the app, or `'whatsapp'` or `'telegram'` for the user's linked chat there. */
  channel: AgentAppMessageChannel;
  /** The value is `'delivered'` when the message is in the conversation in the app, and `'sent'` when WhatsApp or Telegram accepted it. WhatsApp can hold a message until the user writes back if they haven't written for 24 hours, or fail to deliver it later. A message that fails later goes to the app's chat if it isn't there already. */
  status: "delivered" | "sent";
}

/**
 * Result of {@linkcode AgentsModule.sendAgentMessage | sendAgentMessage()} and {@linkcode AgentsModule.sendSystemMessage | sendSystemMessage()}.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentAppMessageResult {
  /** The agent's new message in the conversation. */
  message: {
    /** Unique identifier of the message. */
    id: string;
    /** The message as the user sees it. */
    content: string;
    /** ISO 8601 timestamp of when the message was written. */
    created_date: string;
  };
  /** ID of the conversation the message is in. It's the one in the app, or the channel's own conversation when the message went only there. Returned when you pass a user instead of a conversation ID. */
  conversation_id?: string;
  /** Every place the message went. A messaging channel is listed only if it took the message. */
  deliveries: AgentAppMessageDelivery[];
}

/**
 * When a credit limit starts again.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentCreditLimitCycle {
  /** The kind of cycle. With `monthly`, the credits start again on the first of each month, in UTC. */
  type: "monthly";
}

/**
 * The credits a user can use with an agent in each cycle.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentCreditLimit {
  /** Credits the user can use in each cycle. */
  credits: number;
  /** When the credits start again. */
  cycle: AgentCreditLimitCycle;
}

/**
 * Limit to set with {@linkcode AgentsModule.setUserBudget | setUserBudget()}.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentCreditLimitParams {
  /** Whole credits the user can use in each cycle, from `0` to `1000000`. */
  credits: number;
  /** When the credits start again. Defaults to a monthly cycle. */
  cycle?: AgentCreditLimitCycle;
}

/**
 * A user's credit limit with an agent and what they've used of it.
 *
 * @internal
 * @alpha Developer preview.
 */
export interface AgentUserBudget {
  /** The user's own limit, or `null` when they have the limit that the agent gives every user. */
  limit: AgentCreditLimit | null;
  /** The limit that applies to the user, which is their own or else the agent's limit for every user. The value is `null` when no limit applies, as for the app's owner and editors. */
  applied_limit: AgentCreditLimit | null;
  /** Credits used for the user in the current cycle. Includes the agent's replies, what a running reply holds, and what the agent's tools and functions were charged. Counted only while a limit applies to the user. */
  credits_used: number;
  /** ISO 8601 timestamp of when the next cycle starts and `credits_used` goes back to `0`. */
  resets_at: string;
}

/**
 * Configuration for creating the agents module.
 * @internal
 */
export interface AgentsModuleConfig {
  /** Axios instance for HTTP requests */
  axios: AxiosInstance;
  /** Function to get WebSocket instance for realtime updates (lazy initialization) */
  getSocket: () => ReturnType<typeof RoomsSocket>;
  /** App ID */
  appId: string;
  /** Server URL */
  serverUrl?: string;
  /** Authentication token */
  token?: string;
}

/**
 * Agents module for managing AI agent conversations.
 *
 * This module provides methods to create and manage conversations with AI agents,
 * send messages, and subscribe to realtime updates. Conversations can be used
 * for chat interfaces, support systems, or any interactive AI app.
 *
 * ## Key Features
 *
 * The agents module enables you to:
 *
 * - **Create conversations** with agents defined in the app.
 * - **Send messages** from users to agents and receive AI-generated responses.
 * - **Retrieve conversations** individually or as filtered lists with sorting and pagination.
 * - **Subscribe to realtime updates** using WebSocket connections to receive instant notifications when new messages arrive.
 * - **Attach metadata** to conversations for tracking context, categories, priorities, or linking to external systems.
 * - **Generate WhatsApp connection URLs** for users to interact with agents through WhatsApp.
 *
 * ## Conversation Structure
 *
 * The agents module operates with a two-level hierarchy:
 *
 * 1. **Conversations**: Top-level containers that represent a dialogue with a specific agent. Each conversation has a unique ID, is associated with an agent by name, and belongs to the user who created it. Conversations can include optional metadata for tracking app-specific context like ticket IDs, categories, or custom fields.
 *
 * 2. **Messages**: Individual exchanges within a conversation. Each message has a role, content, and optional metadata like token usage, tool calls, file attachments, and reasoning information. Messages are stored as an array within their parent conversation.
 *
 * ## Authentication Modes
 *
 * This module is available to use with a client in all authentication modes:
 *
 * - **Anonymous or User authentication** (`base44.agents`): Access is scoped to the current user's permissions. Users must be authenticated to create and access conversations. Each user can read and add messages only to conversations they created, even if the user is an admin.
 * - **Service role authentication** (`base44.asServiceRole.agents`): Operations are invoked with the service role for backend code that needs elevated permissions.
 *
 * ## Generated Types
 *
 * If you're working in a TypeScript project, you can generate types from your agents to get autocomplete on agent names when creating conversations or subscribing to updates. See the [Dynamic Types](/developers/references/sdk/getting-started/dynamic-types) guide to get started.
 */
export interface AgentsModule {
  /**
   * Gets the current user's conversations with all agents in the app.
   *
   * Retrieves every conversation the current user started, across all agents. Conversations that other users started aren't included, even if the user is an admin. Use {@linkcode listConversations | listConversations()} to filter which conversations are returned, apply sorting, or paginate results. Use {@linkcode getConversation | getConversation()} to retrieve a specific conversation by ID.
   *
   * @returns Promise resolving to an array of conversations.
   *
   * @example
   * ```typescript
   * // Get the current user's conversations
   * const conversations = await base44.agents.getConversations();
   * console.log(`Total conversations: ${conversations.length}`);
   * ```
   *
   * @see {@linkcode listConversations | listConversations()} for filtering, sorting, and pagination
   * @see {@linkcode getConversation | getConversation()} for retrieving a specific conversation by ID
   */
  getConversations(): Promise<AgentConversation[]>;

  /**
   * Gets a specific conversation by ID.
   *
   * Retrieves a single conversation using its unique identifier. The conversation must belong to the current user. If another user created it, the request fails with a permission error. If no conversation has that ID, the request fails with a not-found error. To retrieve
   * all of the current user's conversations, use {@linkcode getConversations | getConversations()}. To filter, sort, or paginate conversations, use {@linkcode listConversations | listConversations()}.
   *
   * Returns the conversation with its messages, including full tool call results. For a long conversation, `messages` holds only the most recent messages, up to a size limit, plus the first user message. Older messages stay stored but aren't returned. The response's `summary.message_count` still counts every stored message.
   *
   * @param conversationId - The unique identifier of the conversation.
   * @returns Promise resolving to the conversation.
   *
   * @example
   * ```typescript
   * // Get a specific conversation by ID
   * const conversation = await base44.agents.getConversation('conv-123');
   * if (conversation) {
   *   console.log(`Conversation has ${conversation.messages.length} messages`);
   * }
   * ```
   *
   * @see {@linkcode getConversations | getConversations()} for retrieving all of the current user's conversations
   * @see {@linkcode listConversations | listConversations()} for filtering and sorting conversations
   */
  getConversation(
    conversationId: string
  ): Promise<AgentConversation | undefined>;

  /**
   * Lists the current user's conversations with filtering, sorting, and pagination.
   *
   * Provides querying capabilities including filtering by fields, sorting, pagination, and field selection. Results only include conversations the current user created, even with a filter on `created_by_id`. For cases where you need all of the current user's conversations without filtering, use {@linkcode getConversations | getConversations()}. To retrieve a specific conversation by ID, use {@linkcode getConversation | getConversation()}.
   *
   * @param filterParams - Filter parameters for querying conversations.
   * @returns Promise resolving to an array of filtered conversations.
   *
   * @example
   * ```typescript
   * // List recent conversations with pagination
   * const recentConversations = await base44.agents.listConversations({
   *   limit: 10,
   *   sort: '-created_date'
   * });
   * ```
   *
   * @example
   * ```typescript
   * // Filter by agent and metadata
   * const supportConversations = await base44.agents.listConversations({
   *   q: {
   *     agent_name: 'support-agent',
   *     'metadata.priority': 'high'
   *   },
   *   sort: '-created_date',
   *   limit: 20
   * });
   * ```
   *
   * @see {@linkcode getConversations | getConversations()} for retrieving all of the current user's conversations without filtering
   * @see {@linkcode getConversation | getConversation()} for retrieving a specific conversation by ID
   */
  listConversations(
    filterParams: ModelFilterParams
  ): Promise<AgentConversation[]>;

  /**
   * Creates a new conversation with an agent.
   *
   * The conversation belongs to the current user. Only that user can read it or add messages to it.
   *
   * @param conversation - Conversation details including agent name and optional metadata.
   * @returns Promise resolving to the created conversation.
   *
   * @example
   * ```typescript
   * // Create a new conversation with metadata
   * const conversation = await base44.agents.createConversation({
   *   agent_name: 'support-agent',
   *   metadata: {
   *     order_id: 'ORD-789',
   *     product_id: 'PROD-456',
   *     category: 'technical-support'
   *   }
   * });
   * console.log(`Created conversation: ${conversation.id}`);
   * ```
   */
  createConversation(
    conversation: CreateConversationParams
  ): Promise<AgentConversation>;

  /**
   * Adds a message to a conversation.
   *
   * Sends a message to the agent and updates the conversation. You can only add messages to conversations the current user created. This method
   * also updates the realtime socket to notify any subscribers.
   *
   * @param conversation - The conversation to add the message to.
   * @param message - The message to add.
   * @returns Promise resolving to the created message.
   *
   * @example
   * ```typescript
   * // Send a message to the agent
   * const message = await base44.agents.addMessage(conversation, {
   *   role: 'user',
   *   content: 'Hello, I need help with my order #12345'
   * });
   * console.log(`Message sent with ID: ${message.id}`);
   * ```
   */
  addMessage(
    conversation: AgentConversation,
    message: Partial<AgentMessage>
  ): Promise<AgentMessage>;

  /**
   * Subscribes to realtime updates for a conversation.
   *
   * Establishes a WebSocket connection to receive instant updates when new
   * messages are added to the conversation. You can only subscribe to conversations the current user created. Returns an unsubscribe function
   * to clean up the connection.
   * 
   * <Note>
   * When receiving messages through this function, tool call data is truncated for efficiency. The `arguments_string` is limited to 500 characters and `results` to 50 characters. The complete tool call data is saved in storage, and {@linkcode getConversation | getConversation()} returns it after the message completes. In a long conversation, `getConversation()` returns only the most recent messages, so older messages and their tool call data aren't returned.
   * </Note>
   *
   * @param conversationId - The conversation ID to subscribe to.
   * @param onUpdate - Callback function called when the conversation is updated. The callback receives a conversation object with the following properties:
   * - `id`: Unique identifier for the conversation.
   * - `agent_name`: Name of the agent in this conversation.
   * - `created_date`: ISO 8601 timestamp of when the conversation was created.
   * - `updated_date`: ISO 8601 timestamp of when the conversation was last updated.
   * - `messages`: Array of messages in the conversation. Each message includes `id`, `role` (`'user'`, `'assistant'`, or `'system'`), `content`, `created_date`, and optionally `tool_calls`, `reasoning`, `file_urls`, and `usage`.
   * - `metadata`: Optional metadata associated with the conversation.
   * @returns Unsubscribe function to stop receiving updates.
   *
   * @example
   * ```typescript
   * // Subscribe to realtime updates
   * const unsubscribe = base44.agents.subscribeToConversation(
   *   'conv-123',
   *   (updatedConversation) => {
   *     const latestMessage = updatedConversation.messages[updatedConversation.messages.length - 1];
   *     console.log('New message:', latestMessage.content);
   *   }
   * );
   *
   * // Later, clean up the subscription
   * unsubscribe();
   * ```
   */
  subscribeToConversation(
    conversationId: string,
    onUpdate?: (conversation: AgentConversation) => void
  ): () => void;

  /**
   * Gets WhatsApp connection URL for an agent.
   *
   * Generates a URL that users can use to connect with the agent through WhatsApp.
   * The URL includes authentication if a token is available.
   *
   * @param agentName - The name of the agent.
   * @returns WhatsApp connection URL.
   *
   * @example
   * ```typescript
   * // Get WhatsApp connection URL
   * const whatsappUrl = base44.agents.getWhatsAppConnectURL('support-agent');
   * console.log(`Connect through WhatsApp: ${whatsappUrl}`);
   * // User can open this URL to start a WhatsApp conversation
   * ```
   */
  getWhatsAppConnectURL(agentName: AgentName): string;

  /**
   * Gets Telegram connection URL for an agent.
   *
   * Generates a URL that users can use to connect with the agent through Telegram.
   * The URL includes authentication if a token is available. When the user opens
   * this URL, they are redirected to the agent's Telegram bot with an activation
   * code that securely links their account.
   *
   * @param agentName - The name of the agent.
   * @returns Telegram connection URL.
   *
   * @example
   * ```typescript
   * // Get Telegram connection URL
   * const telegramUrl = base44.agents.getTelegramConnectURL('support-agent');
   * console.log(`Connect through Telegram: ${telegramUrl}`);
   * // User can open this URL to start a Telegram conversation
   * ```
   */
  getTelegramConnectURL(agentName: AgentName): string;

  /**
   * Sends a user a message as the agent.
   *
   * Writes the text as the agent's next message in the conversation, exactly as given. No AI model runs and no credits are spent. The agent treats the message as its own in later turns. Use it to tell users something at a moment your backend code chooses, such as when an order ships or a sale starts.
   *
   * Pass the agent and the user to write in the conversation they used most recently with that agent in the app. A user who has none gets a new one. To write in a specific conversation instead, pass its ID. It must be a user's own conversation with one of the app's agents.
   *
   * The message also goes to the WhatsApp or Telegram chat the user linked to the agent. If they linked both, it goes to the one they use most. Set `channel` to send it to one place only. When you pass a conversation ID, the message goes to a messaging channel only if that conversation is linked to it.
   *
   * Requires service role authentication, so call it from a backend function. A backend function that a workflow runs can call it too.
   *
   * @internal
   * @alpha Developer preview. Works only for agents that accept messages from the app.
   *
   * @param to - The agent and the user to message, or the ID of the user's conversation to write in.
   * @param params - The message text and an optional key for safe retries.
   * @returns Promise resolving to the agent's new message and where it was delivered. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws).
   * @throws `service_role_required`: You passed a conversation ID and the client isn't using service role authentication.
   * @throws `unauthenticated`: You passed a user and the client isn't using service role authentication.
   * @throws `conversation_not_found`: The conversation isn't a user's own conversation with one of the app's agents.
   * @throws `agent_not_found`: The app has no agent with that name.
   * @throws `app_user_not_found`: The app has no user with that ID.
   * @throws `conversation_busy`: The agent is answering in the conversation right now.
   * @throws `agent_not_supported`: The agent doesn't take messages from the app.
   * @throws `user_not_served`: The user can no longer use the app.
   * @throws `rate_limited`: You made too many requests in a minute, or sent more than 24 app messages to the conversation in 24 hours. The base limit is 30 requests a minute, and paid plans raise it.
   *
   * @example
   * ```typescript
   * // Tell a user their order shipped
   * const { message } = await base44.asServiceRole.agents.sendAgentMessage(
   *   { agentName: 'support-agent', userId: order.created_by_id },
   *   {
   *     content: 'Your order shipped today. It should arrive by Thursday.',
   *     idempotencyKey: `order-shipped-${order.id}`
   *   }
   * );
   * console.log(`Sent message ${message.id}`);
   * ```
   *
   * @example
   * ```typescript
   * // Send only to the user's WhatsApp chat
   * const { deliveries } = await base44.asServiceRole.agents.sendAgentMessage(
   *   { agentName: 'support-agent', userId: order.created_by_id, channel: 'whatsapp' },
   *   { content: 'Your courier arrives in 10 minutes.' }
   * );
   * // The app's chat takes the message if WhatsApp can't
   * console.log(deliveries[0].channel);
   * ```
   *
   * @example
   * ```typescript
   * // Write in a specific conversation
   * await base44.asServiceRole.agents.sendAgentMessage(conversationId, {
   *   content: 'A teammate is looking into this and will reply here.'
   * });
   * ```
   */
  sendAgentMessage(
    to: string | AgentAppMessageRecipient,
    params: AgentAppMessageParams
  ): Promise<AgentAppMessageResult>;

  /**
   * Gives the agent an instruction and sends its reply to the user.
   *
   * Runs one turn of the agent in the user's conversation, with your instruction as its input. Pass the agent and the user to run it in the WhatsApp or Telegram chat they linked to the agent. A user who linked neither gets it in the conversation they used most recently with that agent in the app, or in a new one. To run it in a specific conversation instead, pass its ID. The user never sees the instruction. Use it when the message should be personal, because the agent can read the conversation and the app's data that the user is allowed to see.
   *
   * The agent's reply goes to the app's chat and to the linked messaging channel. Set `channel` to send it to one place only.
   *
   * The turn spends the workspace's credits like any turn of the agent. Because the user isn't in the chat, the agent only reads during this turn. It doesn't change data or run the app's backend functions. Calling the method again runs a new turn, unless you pass the same `idempotencyKey`.
   *
   * Requires service role authentication, so call it from a backend function. A backend function that a workflow runs can call it too.
   *
   * @internal
   * @alpha Developer preview. Works only for agents that accept messages from the app.
   *
   * @param to - The agent and the user to message, or the ID of the user's conversation to write in.
   * @param params - The instruction for the agent and an optional key for safe retries.
   * @returns Promise resolving to the agent's reply and where it was delivered. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-2).
   * @throws `service_role_required`: You passed a conversation ID and the client isn't using service role authentication.
   * @throws `unauthenticated`: You passed a user and the client isn't using service role authentication.
   * @throws `conversation_not_found`: The conversation isn't a user's own conversation with one of the app's agents.
   * @throws `agent_not_found`: The app has no agent with that name.
   * @throws `app_user_not_found`: The app has no user with that ID.
   * @throws `conversation_busy`: The agent is answering in the conversation right now.
   * @throws `agent_not_supported`: The agent doesn't take messages from the app.
   * @throws `user_not_served`: The user can no longer use the app or the agent.
   * @throws `agent_budget_spent`: The agent's monthly budget is spent.
   * @throws `insufficient_credits`: The workspace is out of credits.
   * @throws `rate_limited`: You made too many requests in a minute, or sent more than 24 app messages to the conversation in 24 hours. The base limit is 30 requests a minute, and paid plans raise it.
   * @throws `agent_turn_unfinished`: The agent's turn ended before it wrote a reply. Nothing was sent.
   * @throws `hook_rejected`: The app's workflow that runs before the agent's turn refused it. Nothing was sent.
   * @throws `hook_unavailable`: The app's workflow that runs before the agent's turn couldn't be evaluated. Nothing was sent.
   *
   * @example
   * ```typescript
   * // Have the agent tell a user about a sale in its own words
   * const { message } = await base44.asServiceRole.agents.sendSystemMessage(
   *   { agentName: 'support-agent', userId: user.id },
   *   {
   *     content: 'Our winter sale starts today with 20% off boots. Tell the user, and mention anything from their past orders that is on sale.',
   *     idempotencyKey: `winter-sale-${user.id}`
   *   }
   * );
   * console.log(message.content);
   * ```
   */
  sendSystemMessage(
    to: string | AgentAppMessageRecipient,
    params: AgentAppMessageParams
  ): Promise<AgentAppMessageResult>;

  /**
   * Gets a user's credit limit with an agent and what they've used of it.
   *
   * Use it to show users what they have left, or to check whether a user reached their limit.
   *
   * Requires service role authentication, so call it from a backend function.
   *
   * @internal
   * @alpha Developer preview. Works only for agents that can limit credits per user.
   *
   * @param agentName - The name of the agent.
   * @param userId - ID of the app user.
   * @returns Promise resolving to the user's limit and usage in the current cycle. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-3).
   * @throws `server_credentials_required`: The client isn't using service role authentication.
   * @throws `agent_not_found`: The app has no agent with that name.
   * @throws `app_user_not_found`: The app has no user with that ID.
   * @throws `agent_not_supported`: The agent can't limit credits per user.
   * @throws `rate_limited`: You made too many requests in a minute. The base limit is 60 requests a minute, and paid plans raise it.
   *
   * @example
   * ```typescript
   * // Work out what a user has left in this cycle
   * const budget = await base44.asServiceRole.agents.getUserBudget('support-agent', user.id);
   * if (budget.applied_limit) {
   *   const left = Math.max(0, budget.applied_limit.credits - budget.credits_used);
   *   console.log(`${left} credits left until ${budget.resets_at}`);
   * }
   * ```
   */
  getUserBudget(agentName: AgentName, userId: string): Promise<AgentUserBudget>;

  /**
   * Gives a user their own credit limit with an agent.
   *
   * The user's own limit replaces the limit that the agent gives every user, starting with their next message. What they already used in the current cycle stays counted. Use it to give a user more when they pay for a higher plan. The agent's own monthly budget still applies, so a user's limit never raises what the agent can spend in total.
   *
   * Requires service role authentication, so call it from a backend function.
   *
   * @internal
   * @alpha Developer preview. Works only for agents that can limit credits per user.
   *
   * @param agentName - The name of the agent.
   * @param userId - ID of the app user.
   * @param limit - The credits the user can use in each cycle. Pass `null` to remove the user's own limit and go back to the agent's limit for every user.
   * @returns Promise resolving to the user's new limit and usage in the current cycle. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-4).
   * @throws `server_credentials_required`: The client isn't using service role authentication.
   * @throws `agent_not_found`: The app has no agent with that name.
   * @throws `app_user_not_found`: The app has no user with that ID.
   * @throws `agent_not_supported`: The agent can't limit credits per user.
   * @throws `invalid_request`: The credits aren't a whole number from 0 to 1,000,000, or the cycle type is unknown.
   * @throws `rate_limited`: You made too many requests in a minute. The base limit is 60 requests a minute, and paid plans raise it.
   *
   * @example
   * ```typescript
   * // Raise a user's limit after they pay for a higher plan
   * await base44.asServiceRole.agents.setUserBudget('support-agent', user.id, { credits: 500 });
   * ```
   */
  setUserBudget(
    agentName: AgentName,
    userId: string,
    limit: AgentCreditLimitParams | null
  ): Promise<AgentUserBudget>;
}
