import { describe, test, expect, beforeEach, afterEach } from "vitest";
import nock from "nock";
import { createClient } from "../../src/index.ts";

describe("Agents Module", () => {
  let base44: ReturnType<typeof createClient>;
  let scope: nock.Scope;
  const appId = "test-app-id";
  const serverUrl = "https://api.base44.com";

  beforeEach(() => {
    base44 = createClient({ serverUrl, appId });
    scope = nock(serverUrl);
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  describe("getConversations", () => {
    test("should fetch all conversations", async () => {
      const mockConversations = [
        { id: "conv-1", agent_name: "support", messages: [] },
        { id: "conv-2", agent_name: "sales", messages: [] },
      ];
      scope.get(`/api/apps/${appId}/agents/conversations`).reply(200, mockConversations);

      const result = await base44.agents.getConversations();
      expect(result).toEqual(mockConversations);
    });
  });

  describe("getConversation", () => {
    test("should fetch a specific conversation", async () => {
      const mockConversation = { id: "conv-1", agent_name: "support", messages: [] };
      scope.get(`/api/apps/${appId}/agents/conversations/conv-1`).reply(200, mockConversation);

      const result = await base44.agents.getConversation("conv-1");
      expect(result).toEqual(mockConversation);
    });
  });

  describe("createConversation", () => {
    test("should create a conversation", async () => {
      const created = { id: "conv-new", agent_name: "support", messages: [] };
      scope.post(`/api/apps/${appId}/agents/conversations`).reply(200, created);

      const result = await base44.agents.createConversation({ agent_name: "support" });
      expect(result).toEqual(created);
    });
  });

  describe("addMessage", () => {
    test("should post to v2 endpoint", async () => {
      const conversation = { id: "conv-1", agent_name: "support", messages: [] } as any;
      const response = { id: "msg-1", role: "assistant", content: "Hello!" };
      scope.post(`/api/apps/${appId}/agents/conversations/v2/conv-1/messages`).reply(200, response);

      const result = await base44.agents.addMessage(conversation, { role: "user", content: "Hi" });
      expect(result).toEqual(response);
    });
  });

  describe("app messages", () => {
    const result = {
      message: { id: "msg-1", content: "Shipped.", created_date: "2027-01-04T09:30:00Z" },
      deliveries: [{ channel: "app_chat", status: "delivered" }],
    };

    test("sendAgentMessage posts only the content, with the idempotency key as a header", async () => {
      scope
        .post(`/api/apps/${appId}/agents/conversations/conv%2F1/agent-messages`, { content: "Shipped." })
        .matchHeader("Idempotency-Key", "order-1")
        .reply(201, result);

      expect(
        await base44.agents.sendAgentMessage("conv/1", { content: "Shipped.", idempotencyKey: "order-1" })
      ).toEqual(result);
    });

    test("sendSystemMessage posts only the instruction, with the idempotency key as a header", async () => {
      scope
        .post(`/api/apps/${appId}/agents/conversations/conv-1/system-messages`, { content: "Tell them." })
        .matchHeader("Idempotency-Key", "sale-1")
        .reply(200, result);

      expect(
        await base44.agents.sendSystemMessage("conv-1", { content: "Tell them.", idempotencyKey: "sale-1" })
      ).toEqual(result);
    });

    test("getUserBudget and setUserBudget reach one user's budget with one agent", async () => {
      const monthly = (credits: number) => ({ credits, cycle: { type: "monthly" as const } });
      const budget = {
        limit: null,
        applied_limit: monthly(100),
        credits_used: 40,
        resets_at: "2027-02-01T00:00:00Z",
      };
      const path = "/api/v1/agents/my%20agent/users/user%2F1/budget";
      scope.get(path).reply(200, budget);
      scope.put(path, { limit: monthly(500) }).reply(200, { ...budget, limit: monthly(500) });
      scope.put(path, { limit: null }).reply(200, budget);

      expect(await base44.agents.getUserBudget("my agent", "user/1")).toEqual(budget);
      expect((await base44.agents.setUserBudget("my agent", "user/1", monthly(500))).limit).toEqual(monthly(500));
      expect(await base44.agents.setUserBudget("my agent", "user/1", null)).toEqual(budget);
    });

    test("naming the agent and the user instead of a conversation reaches that user", async () => {
      const inNewChat = { ...result, conversation_id: "conv-9" };
      const path = "/api/v1/agents/my%20agent/users/user%2F1";
      scope
        .post(`${path}/agent-messages`, { content: "Shipped." })
        .matchHeader("Idempotency-Key", "order-1")
        .reply(201, inNewChat);
      scope.post(`${path}/system-messages`, { content: "Tell them." }).reply(200, inNewChat);
      const to = { agentName: "my agent", userId: "user/1" };

      expect(
        await base44.agents.sendAgentMessage(to, { content: "Shipped.", idempotencyKey: "order-1" })
      ).toEqual(inNewChat);
      expect(await base44.agents.sendSystemMessage(to, { content: "Tell them." })).toEqual(inNewChat);
    });

    test("naming a channel sends it with the message", async () => {
      const sent = { ...result, deliveries: [{ channel: "whatsapp", status: "sent" }] };
      const path = "/api/v1/agents/support/users/user-1";
      scope.post(`${path}/agent-messages`, { content: "Shipped.", channel: "whatsapp" }).reply(201, sent);
      scope.post(`${path}/system-messages`, { content: "Tell them.", channel: "whatsapp" }).reply(200, sent);
      const to = { agentName: "support", userId: "user-1", channel: "whatsapp" as const };

      expect(await base44.agents.sendAgentMessage(to, { content: "Shipped." })).toEqual(sent);
      expect(await base44.agents.sendSystemMessage(to, { content: "Tell them." })).toEqual(sent);
    });

    test("without a key no idempotency header is sent", async () => {
      scope
        .post(`/api/apps/${appId}/agents/conversations/conv-1/system-messages`, { content: "Tell them." })
        .reply(function () {
          return [200, { ...result, idempotent: this.req.headers["idempotency-key"] ?? null }];
        });

      expect(await base44.agents.sendSystemMessage("conv-1", { content: "Tell them." })).toEqual({
        ...result,
        idempotent: null,
      });
    });
  });

  describe("getWhatsAppConnectURL", () => {
    test("should return URL without token when no auth", () => {
      const url = base44.agents.getWhatsAppConnectURL("support");
      expect(url).toBe(`${serverUrl}/api/apps/${appId}/agents/support/whatsapp`);
    });

    test("should include token when authenticated", () => {
      const authed = createClient({ serverUrl, appId, token: "test-token" });
      const url = authed.agents.getWhatsAppConnectURL("support");
      expect(url).toBe(`${serverUrl}/api/apps/${appId}/agents/support/whatsapp?token=test-token`);
    });

    test("should encode agent name", () => {
      const url = base44.agents.getWhatsAppConnectURL("my agent");
      expect(url).toBe(`${serverUrl}/api/apps/${appId}/agents/my%20agent/whatsapp`);
    });
  });

  describe("getTelegramConnectURL", () => {
    test("should return URL without token when no auth", () => {
      const url = base44.agents.getTelegramConnectURL("support");
      expect(url).toBe(`${serverUrl}/api/apps/${appId}/agents/support/telegram`);
    });

    test("should include token when authenticated", () => {
      const authed = createClient({ serverUrl, appId, token: "test-token" });
      const url = authed.agents.getTelegramConnectURL("support");
      expect(url).toBe(`${serverUrl}/api/apps/${appId}/agents/support/telegram?token=test-token`);
    });

    test("should encode agent name", () => {
      const url = base44.agents.getTelegramConnectURL("my agent");
      expect(url).toBe(`${serverUrl}/api/apps/${appId}/agents/my%20agent/telegram`);
    });
  });
});
