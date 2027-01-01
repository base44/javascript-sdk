import { getAccessToken } from "../utils/auth-utils.js";
import { pathSegment } from "../utils/url-path.js";
import { ModelFilterParams } from "../types.js";
import {
  AgentAppMessageParams,
  AgentAppMessageRecipient,
  AgentAppMessageResult,
  AgentConversation,
  AgentMessage,
  AgentName,
  AgentCreditLimitParams,
  AgentUserBudget,
  AgentsModule,
  AgentsModuleConfig,
  CreateConversationParams,
} from "./agents.types.js";

export function createAgentsModule({
  axios,
  getSocket,
  appId,
  serverUrl,
  token,
}: AgentsModuleConfig): AgentsModule {
  const baseURL = `/apps/${appId}/agents`;

  // Track active conversations
  const currentConversations: Record<string, AgentConversation | undefined> = {};

  const getConversations = () => {
    return axios.get<any, AgentConversation[]>(`${baseURL}/conversations`);
  };

  const getConversation = async (conversationId: string) => {
    return axios.get<any, AgentConversation | undefined>(
      `${baseURL}/conversations/${pathSegment(conversationId)}`
    );
  };

  const listConversations = (filterParams: ModelFilterParams) => {
    return axios.get<any, AgentConversation[]>(`${baseURL}/conversations`, {
      params: filterParams,
    });
  };

  const createConversation = (conversation: CreateConversationParams) => {
    return axios.post<any, AgentConversation>(
      `${baseURL}/conversations`,
      conversation
    );
  };

  const addMessage = async (
    conversation: AgentConversation,
    message: AgentMessage
  ) => {
    return axios.post<any, AgentMessage>(
      `${baseURL}/conversations/v2/${pathSegment(conversation.id)}/messages`,
      message
    );
  };

  const subscribeToConversation = (
    conversationId: string,
    onUpdate?: (conversation: AgentConversation) => void
  ) => {
    const room = `/agent-conversations/${conversationId}`;
    const socket = getSocket();

    // Store the promise for initial conversation state
    const conversationPromise = getConversation(conversationId).then((conv) => {
      currentConversations[conversationId] = conv;
      return conv;
    });

    return socket.subscribeToRoom(room, {
      connect: () => {},
      update_model: async ({ data: jsonStr }) => {
        const data = JSON.parse(jsonStr);

        if (data._message) {
          // Wait for initial conversation to be loaded
          await conversationPromise;
          const message = data._message as AgentMessage;

          // Update shared conversation state
          const currentConversation = currentConversations[conversationId];
          if (currentConversation) {
            const messages = currentConversation.messages || [];
            const existingIndex = messages.findIndex((m) => m.id === message.id);

            const updatedMessages =
              existingIndex !== -1
                ? messages.map((m, i) => (i === existingIndex ? message : m))
                : [...messages, message];

            currentConversations[conversationId] = {
              ...currentConversation,
              messages: updatedMessages,
            };
            onUpdate?.(currentConversations[conversationId]!);
          }
        }
      },
    });
  };

  const getWhatsAppConnectURL = (agentName: string) => {
    const baseUrl = `${serverUrl}/api/apps/${appId}/agents/${encodeURIComponent(
      agentName
    )}/whatsapp`;
    const accessToken = token ?? getAccessToken();

    if (accessToken) {
      return `${baseUrl}?token=${accessToken}`;
    } else {
      // No token - URL will redirect to login automatically
      return baseUrl;
    }
  };

  const getTelegramConnectURL = (agentName: string) => {
    const baseUrl = `${serverUrl}/api/apps/${appId}/agents/${encodeURIComponent(
      agentName
    )}/telegram`;
    const accessToken = token ?? getAccessToken();

    if (accessToken) {
      return `${baseUrl}?token=${accessToken}`;
    } else {
      // No token - URL will redirect to login automatically
      return baseUrl;
    }
  };

  const agentUserURL = (agentName: AgentName, userId: string, path: string) =>
    `/v1/agents/${encodeURIComponent(agentName)}/users/${encodeURIComponent(
      userId
    )}/${path}`;

  const appMessagesURL = (to: string | AgentAppMessageRecipient, kind: string) =>
    typeof to === "string"
      ? `${baseURL}/conversations/${encodeURIComponent(to)}/${kind}`
      : agentUserURL(to.agentName, to.userId, kind);

  const sendAppMessage = (kind: string) => (
    to: string | AgentAppMessageRecipient,
    { content, idempotencyKey }: AgentAppMessageParams
  ) => {
    const channel = typeof to === "string" ? undefined : to.channel;
    return axios.post<any, AgentAppMessageResult>(
      appMessagesURL(to, kind),
      channel ? { content, channel } : { content },
      idempotencyKey
        ? { headers: { "Idempotency-Key": idempotencyKey } }
        : undefined
    );
  };

  const sendAgentMessage = sendAppMessage("agent-messages");
  const sendSystemMessage = sendAppMessage("system-messages");

  const getUserBudget = (agentName: AgentName, userId: string) => {
    return axios.get<any, AgentUserBudget>(agentUserURL(agentName, userId, "budget"));
  };

  const setUserBudget = (
    agentName: AgentName,
    userId: string,
    limit: AgentCreditLimitParams | null
  ) => {
    return axios.put<any, AgentUserBudget>(agentUserURL(agentName, userId, "budget"), {
      limit,
    });
  };

  return {
    getConversations,
    getConversation,
    listConversations,
    createConversation,
    addMessage,
    subscribeToConversation,
    getWhatsAppConnectURL,
    getTelegramConnectURL,
    sendAgentMessage,
    sendSystemMessage,
    getUserBudget,
    setUserBudget,
  };
}
