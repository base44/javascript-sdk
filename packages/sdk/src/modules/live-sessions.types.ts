// Base44 validates every value, so the SDK passes values through unchanged.
// This file states no prices or value lists.

import type { VoiceSession, VoiceSessionOptions } from "./voice.types.js";

/**
 * Options for {@linkcode LiveSessionsModule.create | create()}.
 */
export interface LiveSessionOptions extends VoiceSessionOptions {
  /**
   * Whether the session carries the current user's video, such as their camera or screen, so the voice agent can see it.
   *
   * Set this property to `true` only when the frontend client's SDP offer has a video track. The offer and this property must agree, so an offer with a video track is rejected unless this property is `true`, and an offer without one is rejected when it is.
   *
   * A video session is billed at the video rate for its whole length, including the time the camera is off.
   *
   * @default false
   */
  video?: boolean;
}

/**
 * Live sessions module for managing live voice and video sessions.
 *
 * A live session is a live conversation between a user and a voice agent. The agent hears the current user, speaks back, and can see their camera or screen when the session carries video. You can give the agent access to your app's tools and data with an [MCP profile](/developers/app-code/overview/project-structure#mcp-config).
 *
 * The live sessions module provides the following backend functionality:
 *  - {@link create | Create} a live session and configure a voice agent, with or without video.
 *  - {@link end | End} a live session.
 *
 * This module replaces the {@link VoiceModule | voice module}, which keeps working. The two modules create the same sessions, so the [voice module](/developers/references/sdk/docs/interfaces/voice) page still describes how a session works, how to manage audio from a frontend client, how to configure a voice agent, and the limits that apply. Only this module can start a session with video.
 *
 * ## Sending video
 *
 * To let the voice agent see, the frontend client adds a video track to the SDP offer, and your backend function passes `video: true` to {@linkcode create | create()}. Your backend function makes the decision, because a video session costs more than an audio session and anyone can change the offer their own frontend client sends.
 *
 * In the frontend client, add the video track before you create the offer. The voice agent accepts [H.264](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Video_codecs#avc_h.264) video. You can add the track without opening the camera, then start and stop the camera during the session with [`replaceTrack()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpSender/replaceTrack).
 *
 * The following example adds a video track to the connection from the voice module's [frontend client example](/developers/references/sdk/docs/interfaces/voice#managing-audio-from-a-frontend-client), then turns the camera on:
 *
 * ```typescript
 * // Before createOffer(): add a video track that sends nothing yet.
 * const video = pc.addTransceiver('video', { direction: 'sendonly' });
 * const h264 = (RTCRtpSender.getCapabilities('video')?.codecs ?? []).filter(
 *   (codec) => codec.mimeType === 'video/H264'
 * );
 * if (h264.length) video.setCodecPreferences(h264);
 *
 * // During the session: turn the camera on.
 * const camera = await navigator.mediaDevices.getUserMedia({ video: true });
 * await video.sender.replaceTrack(camera.getVideoTracks()[0]);
 *
 * // Turn the camera off again.
 * await video.sender.replaceTrack(null);
 * camera.getTracks().forEach((track) => track.stop());
 * ```
 *
 * ## Authentication modes
 *
 * This module is only available to use with a client in [service role authentication mode](/developers/references/sdk/getting-started/client#service-role) (`base44.asServiceRole.liveSessions`).
 *
 * Anyone who can call your backend function can start a session, and every session uses credits from the workspace that owns your app. Check who's calling with [`base44.auth.me()`](/developers/references/sdk/docs/interfaces/auth#me) before you create a session.
 */
export interface LiveSessionsModule {
  /**
   * Creates a live session and returns the SDP answer for the frontend client.
   *
   * Each call creates a new session, which uses credits from the workspace that owns the app. The session ends on its own when it's idle or reaches the 30-minute limit. To end it sooner, call {@linkcode end | end()}.
   *
   * @param options - The frontend client's SDP offer, the voice agent configuration, and whether the session carries video.
   * @returns Promise resolving to the new live session. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws).
   * @throws `insufficient_credits`: The workspace is out of credits.
   * @throws `authentication_required`: The app requires a current user, and the request had none.
   * @throws `test_data_requires_user`: The session uses test data, which requires a current user, and the request had none.
   * @throws `billing_user_unavailable`: Base44 couldn't find the account to bill for the session.
   * @throws `unsupported_voice_model`: The voice model isn't supported.
   * @throws `unsupported_agent_model`: The agent model isn't supported.
   * @throws `model_disabled_by_workspace`: A workspace admin disabled the model you requested.
   * @throws `model_policy_unavailable`: Base44 couldn't check the workspace's model policy. Try again.
   * @throws `video_offer_mismatch`: The SDP offer has a video track and `video` isn't `true`, or `video` is `true` and the offer has no video track.
   * @throws `voice_settings_rejected`: The voice provider rejected the configuration, for example because the instructions are too long.
   * @throws `invalid_request`: A value in the options is invalid.
   * @throws `rate_limited`: You created more than 60 sessions in the last minute.
   * @throws `voice_capacity_exceeded`: Voice capacity is temporarily unavailable.
   * @throws `voice_connection_failed`: Base44 couldn't reach the voice provider, or the provider rejected the request.
   *
   * @example
   * ```typescript
   * // Create a session
   * import { createClientFromRequest } from 'npm:@base44/sdk';
   *
   * const LIVE_PROFILE_ID = '6a1f0c2b9d8e7f6a5b4c3d2e';
   *
   * export default async function (req: Request): Promise<Response> {
   *   const base44 = createClientFromRequest(req);
   *   // Check who's calling, because every session uses your workspace's credits.
   *   const user = await base44.auth.me().catch(() => null);
   *   if (!user) return Response.json({ error: 'Sign in required' }, { status: 401 });
   *
   *   // Only the SDP offer comes from the frontend client.
   *   const { sdp } = await req.json();
   *
   *   const session = await base44.asServiceRole.liveSessions.create({
   *     sdp,
   *     mcpProfileId: LIVE_PROFILE_ID,
   *     voiceInstructions: 'You are the shop assistant. Speak briefly and let the person interrupt.',
   *     agentInstructions: 'Use the app tools to look up orders. Report only what the tools return.',
   *   });
   *
   *   // The frontend client sends sessionId to a second function, which calls end().
   *   return Response.json({ sessionId: session.sessionId, sdp: session.sdp });
   * }
   * ```
   *
   * @example
   * ```typescript
   * // Create a session with video
   * // Uses base44, sdp, and LIVE_PROFILE_ID from the previous example.
   * // The frontend client's offer must have a video track.
   * const session = await base44.asServiceRole.liveSessions.create({
   *   sdp,
   *   mcpProfileId: LIVE_PROFILE_ID,
   *   voiceInstructions:
   *     'You are the shop assistant. You can see the camera when the person turns it on. Say what you see before you act on it.',
   *   agentInstructions: 'Use the app tools to open a return case. Record what was seen on camera.',
   *   video: true,
   * });
   *
   * // Later, from a request that has the session ID:
   * await base44.asServiceRole.liveSessions.end(session.sessionId);
   * ```
   */
  create(options: LiveSessionOptions): Promise<VoiceSession>;

  /**
   * Ends a live session created by your app.
   *
   * Call this method from a later request, such as when the frontend client reports that the current user left the session. Ending a session that has already ended succeeds.
   *
   * @param sessionId - The `sessionId` returned by {@linkcode create | create()}.
   * @returns Promise that resolves when Base44 accepts the request. The session closes in the background. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-2).
   * @throws `voice_session_not_found`: The session ID wasn't issued to your app.
   * @throws `voice_connection_failed`: Base44 couldn't reach the service that closes sessions. Retrying is safe, and the session also ends on its own at the idle or 30-minute limit.
   *
   * @example
   * ```typescript
   * // End a session
   * import { createClientFromRequest } from 'npm:@base44/sdk';
   *
   * export default async function (req: Request): Promise<Response> {
   *   const base44 = createClientFromRequest(req);
   *   const user = await base44.auth.me().catch(() => null);
   *   if (!user) return Response.json({ error: 'Sign in required' }, { status: 401 });
   *
   *   const { sessionId } = await req.json();
   *   await base44.asServiceRole.liveSessions.end(sessionId);
   *
   *   return new Response(null, { status: 204 });
   * }
   * ```
   */
  end(sessionId: string): Promise<void>;
}
