import { afterEach, beforeEach, describe, expect, test } from "vitest";
import nock from "nock";
import { createClient } from "../../src/index.ts";

describe("Live sessions module", () => {
  const serverUrl = "https://base44.app";
  const serviceToken = "service-token-123";
  const sessionId = "OAlive_123.kX9tQ2mVb7LwR4sZ0aYcEg";
  const required = {
    sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 108\r\n",
    mcpProfileId: "6a1f0c2b9d8e7f6a5b4c3d2e",
    voiceInstructions: "Speak briefly.",
    agentInstructions: "Use the app tools.",
  };
  const requiredBody = {
    sdp: required.sdp,
    mcp_profile_id: required.mcpProfileId,
    voice_instructions: required.voiceInstructions,
    agent_instructions: required.agentInstructions,
  };
  const created = {
    session_id: sessionId,
    sdp: "v=0\r\no=- 1802954717 1 IN IP4 0.0.0.0\r\n",
    expires_at: "2030-01-01T12:30:00Z",
    environment: "live",
  };
  let base44: ReturnType<typeof createClient>;
  let scope: nock.Scope;

  beforeEach(() => {
    base44 = createClient({ serverUrl, appId: "test-app-id", serviceToken });
    scope = nock(serverUrl);
  });

  afterEach(() => {
    nock.cleanAll();
  });

  test("create forwards video and maps the response", async () => {
    scope
      .post("/api/v1/voice-sessions", { ...requiredBody, video: true })
      .matchHeader("Authorization", `Bearer ${serviceToken}`)
      .reply(201, created);

    const session = await base44.asServiceRole.liveSessions.create({
      ...required,
      video: true,
    });

    expect(session).toEqual({
      sessionId,
      sdp: created.sdp,
      expiresAt: created.expires_at,
      environment: "live",
    });
    expect(scope.isDone()).toBe(true);
  });

  test("create omits video when not set", async () => {
    let body: Record<string, unknown> = {};
    scope
      .post("/api/v1/voice-sessions", (b) => {
        body = b;
        return true;
      })
      .reply(201, created);

    await base44.asServiceRole.liveSessions.create(required);

    expect(body).toEqual(requiredBody);
  });

  test("end deletes the session", async () => {
    scope
      .delete(`/api/v1/voice-sessions/${encodeURIComponent(sessionId)}`)
      .matchHeader("Authorization", `Bearer ${serviceToken}`)
      .reply(204);

    await base44.asServiceRole.liveSessions.end(sessionId);

    expect(scope.isDone()).toBe(true);
  });
});
