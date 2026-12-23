// Base44 validates every value, so the SDK passes values through unchanged.
// The limits in this file mirror the backend, so update them when a backend
// rule changes. This file states no prices or value lists.

/**
 * A text message placed in the conversation before the session starts.
 */
export interface VoiceSessionMessage {
  /**
   * Who wrote the message, such as:
   *
   * - `'developer'`: Context for the voice agent, such as what the current user is looking at.
   * - `'user'`: An earlier turn by the current user.
   * - `'assistant'`: An earlier turn by the voice agent.
   */
  role: string;
  /** The message text. */
  text: string;
}

/**
 * Options for {@linkcode VoiceModule.createSession | createSession()}.
 */
export interface VoiceSessionOptions {
  /**
   * The frontend client's WebRTC SDP offer.
   *
   * Generate the offer in the frontend client with [`RTCPeerConnection.createOffer()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/createOffer), save it on the connection with `setLocalDescription()`, and send the connection's `localDescription.sdp` to your backend function once ICE gathering is complete. Use a new offer for every session. Limited to 20,000 characters.
   */
  sdp: string;
  /**
   * ID of the app's MCP profile, which is a named list of tools that the voice agent can use, such as the operations it can perform on the app's [entities](/developers/backend/resources/entities/overview).
   *
   * Find the ID in the `id` field of the profile in your app's [`base44/mcp/config.json`](/developers/app-code/overview/project-structure#mcp-config).
   *
   * If no profile has this ID, the session starts without tools. Base44 doesn't return an error, so check the ID carefully.
   *
   * A profile is separate from the app's [MCP server](/Integrations/app-mcp), which connects outside AI assistants.
   */
  mcpProfileId: string;
  /**
   * Voice model that talks with the current user, as an [AI Gateway](/developers/references/sdk/docs/interfaces/ai-gateway) model ID. Defaults to Base44's default voice model.
   */
  voiceModel?: string;
  /**
   * Agent model that uses the app's tools, as an [AI Gateway](/developers/references/sdk/docs/interfaces/ai-gateway) model ID, such as `'gpt_6_luna'`. Defaults to Base44's default agent model.
   */
  agentModel?: string;
  /**
   * How the voice model speaks with the current user, such as its persona, tone, and turn-taking. Limited to 16,384 tokens.
   */
  voiceInstructions: string;
  /**
   * How the agent model uses the app's tools to answer and act. Limited to 20,000 characters.
   */
  agentInstructions: string;
  /**
   * Built-in voice to speak with, such as `'cedar'`. The voice is fixed for the whole session. Defaults to the provider's default voice.
   */
  voice?: string;
  /**
   * Text conversation placed before the session starts, oldest first.
   *
   * Use this property to give the voice agent context, or to continue a conversation the current user started in text.
   *
   * Limited to 128 messages and 8,192 tokens in total.
   */
  initialMessages?: VoiceSessionMessage[];
}

/**
 * A live voice session returned by {@linkcode VoiceModule.createSession | createSession()}.
 */
export interface VoiceSession {
  /**
   * Unique session identifier issued to your app.
   *
   * Pass the ID unchanged to [`endSession()`](#endsession) to end the session.
   */
  sessionId: string;
  /**
   * The SDP answer.
   *
   * Return the answer to the frontend client, and call [`RTCPeerConnection.setRemoteDescription()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/setRemoteDescription) to save the answer on the connection. Audio then flows directly between the frontend client and the voice model.
   */
  sdp: string;
  /** ISO 8601 timestamp when the session ends at the latest. */
  expiresAt: string;
  /**
   * Where the voice agent's tools come from.
   *
   * - `'live'`: The published MCP profile.
   * - `'draft'`: The current draft of the MCP profile. Base44 uses this value when the app's owner or an editor starts the session from the app editor preview, so voice works before the app is published.
   * - `'deployed'`: The MCP profile of a non-production environment. Base44 uses this value when the backend function that starts the session runs in that environment.
   */
  environment: "live" | "draft" | "deployed";
}

/**
 * Voice module for managing live voice sessions.
 *
 * For new code, use the {@link LiveSessionsModule | live sessions module}. It creates the same sessions, and it can also start a session with video.
 *
 * A voice session is a live conversation between a user and a voice agent. You can give a voice agent access to your app's tools and data with an [MCP profile](/developers/app-code/overview/project-structure#mcp-config), a named list of the tools the voice agent can use.
 *
 * The voice module provides the following backend functionality:
 *  - {@link createSession | Create} a live voice session and configure a voice agent 
 *  - {@link endSession | End} a live voice session.
 *
 * The frontend client and the voice agent connect using the Session Description Protocol (SDP), text that describes the audio connection. You can manage the audio streams between them using [WebRTC](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API), a browser API used to stream and capture realtime media.
 *
 * ## How a voice session works
 *
 * A voice session requires you to configure and manage audio streaming and your voice agent session across the following:
 *
 * - **Frontend client:** You must set up your frontend client to capture microphone audio, play the voice agent's audio, and exchange the SDP offer and answer.
 * - **Backend:** Invoke {@linkcode createSession | createSession()} and {@linkcode endSession | endSession()} from backend functions to handle the SDP exchange between the frontend client and a Voice agent, as well as, configure the voice agent. 
 *
 * The following diagram shows the flow, from the frontend client's offer to the end of the session.
 *
 * ```mermaid
 * sequenceDiagram
 *     participant B as Frontend client
 *     participant F as Your backend function
 *     participant V as Base44
 *
 *     B->>F: 1. Create and send the offer
 *     F->>V: 2. Create a session
 *     V-->>F: 3. Session ID and answer
 *     F-->>B: 4. Return the answer
 *     B->>B: 5. Save the answer
 *     B->>F: 6. Leave the session
 *     F->>V: 7. End the session
 * ```
 *
 * The steps work as follows:
 *
 * 1. In the frontend client, [set up a connection](#managing-audio-from-a-frontend-client). Call [`createOffer()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/createOffer) to generate an offer, [`setLocalDescription()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/setLocalDescription) to save the offer on a connection, and [`base44.functions.invoke()`](/developers/references/sdk/docs/interfaces/functions#invoke) to send the offer to your backend function.
 * 2. In your backend function, call {@linkcode createSession | createSession()} to create a session with the SDP offer, the voice agent configuration, and the MCP profile ID.
 * 3. Base44 returns the session ID, an SDP answer, and the time the session expires.
 * 4. In your backend function, return the SDP answer and the session ID to the frontend client. The frontend client reads them from the `data` property of the `invoke()` response.
 * 5. In the frontend client, call [`setRemoteDescription()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/setRemoteDescription) to save the SDP answer on the connection. The frontend client uses the answer to connect, enabling audio to flow directly between the frontend client and the voice model.
 * 6. When the current user leaves the session, call [`base44.functions.invoke()`](/developers/references/sdk/docs/interfaces/functions#invoke) in the frontend client to send the session ID to your second backend function.
 * 7. In your second backend function, call {@linkcode endSession | endSession()} to end the session.
 *
 * ## Managing audio from a frontend client
 *
 * To set up the frontend client, you can use the [WebRTC API](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API) to establish and maintain a connection with the voice agent. Over this connection, the frontend client streams audio in both directions and receives events, such as captions and errors. Make sure to handle the following:
 *
 * - **Capturing audio:** Accessing the current user's microphone requires their permission. [Ask for](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) the microphone, handle a declined request, and add the audio track it records to the connection with [`addTrack()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/addTrack) before you create the offer, or the offer has no audio.
 * - **Receiving events:** Captions and errors arrive on a data channel, a connection for text messages that runs next to the audio. Open one with [`createDataChannel()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/createDataChannel) before you create the offer, and listen for its [`message`](https://developer.mozilla.org/en-US/docs/Web/API/RTCDataChannel/message_event) events.
 * - **Finding network routes:** The frontend client and the voice model require a network path to each other. After you save the offer with `setLocalDescription()`, the browser finds the paths it can be reached on, a process called Interactive Connectivity Establishment (ICE) gathering. Wait until [`iceGatheringState`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/iceGatheringState) is `complete`, then send `localDescription.sdp`, the connection's saved copy of the offer with those paths added. Base44 exchanges one offer and one answer, so the offer must already include the routes.
 * - **Playing audio:** To play audio, listen for the connection's [`track`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/track_event) event before you save the answer, and set an audio element's [`srcObject`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/srcObject) to the stream.
 * - **Monitoring the connection:** Listen for [`connectionstatechange`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/connectionstatechange_event) events to detect a failed connection, so you can tell the current user and end the session.
 * - **Closing a session:** When the session ends, stop the microphone's tracks with [`stop()`](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop) to turn the microphone off, and close the connection with [`close()`](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/close).
 *
 * The following example handles audio, events, and network routes, then exchanges the offer and answer with your backend function:
 *
 * ```typescript
 * const pc = new RTCPeerConnection();
 *
 * // Add the microphone and a data channel before you create the offer.
 * const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
 * pc.addTrack(mic.getAudioTracks()[0], mic);
 * const events = pc.createDataChannel('oai-events');
 * events.onmessage = (event) => console.log(event.data);
 *
 * // Create the offer, save it, and wait for the network routes.
 * await pc.setLocalDescription(await pc.createOffer());
 * await new Promise<void>((resolve) => {
 *   if (pc.iceGatheringState === 'complete') return resolve();
 *   pc.onicegatheringstatechange = () => {
 *     if (pc.iceGatheringState === 'complete') resolve();
 *   };
 * });
 *
 * // Play the voice agent's audio when it arrives.
 * const audio = new Audio();
 * audio.autoplay = true;
 * pc.ontrack = (event) => {
 *   audio.srcObject = event.streams[0];
 * };
 *
 * // Send the offer to your backend function, then save the answer it returns.
 * const { data } = await base44.functions.invoke('startVoiceSession', {
 *   sdp: pc.localDescription.sdp,
 * });
 * await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
 * ```
 *
 * ## Configure a voice agent
 *
 * You configure the voice agent in your backend function, in the options you pass to [`createSession()`](#createsession). You can set the following:
 *
 * - **Instructions:** `voiceInstructions` sets how the voice model speaks with the current user, such as its persona and tone. `agentInstructions` sets how the agent model uses your app's tools to answer and act.
 * - **Models and voice:** `voiceModel`, `agentModel`, and `voice` choose the models and the built-in voice. They default to Base44's defaults.
 * - **Starting context:** `initialMessages` adds a text conversation before the session starts.
 * - **Tools:** `mcpProfileId` sets which tools the voice agent can use.
 *
 * To expose tools to a voice agent, add an [MCP profile](/developers/app-code/overview/project-structure#mcp-config) to your app's `base44/mcp/config.json` file. List the entities, agents, and custom tools the voice agent can use, then pass the profile's `id` as `mcpProfileId`. If you don't pass a valid profile ID, the voice agent has no tools.
 *
 * ## Limits
 *
 * The following limits apply to voice sessions.
 *
 * | Limit | Description |
 * | --- | --- |
 * | Session length | A session can last up to 30 minutes. |
 * | Idle time | A session ends after 2 minutes if nobody speaks. |
 * | New sessions | You can create up to 60 sessions per minute. |
 * | Credits | A session ends if the workspace runs out of credits. |
 *
 * ## Authentication modes
 *
 * This module is only available to use with a client in [service role authentication mode](/developers/references/sdk/getting-started/client#service-role) (`base44.asServiceRole.voice`), which means it can only be used in backend environments. The app's tools run as the current user of the request that created the client. Without a current user, they run as a guest, which only works in apps that allow anonymous access.
 *
 * Anyone who can call your backend function can start a session, and every session uses credits from the workspace that owns your app. Check who's calling with [`base44.auth.me()`](/developers/references/sdk/docs/interfaces/auth#me) before you start a session, and return a 401 error if there's no current user, unless your app allows anonymous voice.
 */
export interface VoiceModule {
  /**
   * Creates a live voice session and returns the SDP answer for the frontend client.
   *
   * Each call creates a new session, which uses credits from the workspace that owns the app. The session ends on its own when it's idle or reaches the 30-minute limit. To end it sooner, call {@linkcode endSession | endSession()} from a later request, such as when the current user leaves the session.
   *
   * @param options - The frontend client's SDP offer and the voice agent configuration.
   * @returns Promise resolving to the new voice session. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) Learn more about common [errors](#throws).
   * @throws `insufficient_credits`: The workspace is out of credits.
   * @throws `authentication_required`: The app requires a current user, and the request had none.
   * @throws `test_data_requires_user`: The session uses test data, which requires a current user, and the request had none.
   * @throws `billing_user_unavailable`: Base44 couldn't find the account to bill for the session.
   * @throws `unsupported_voice_model`: The voice model isn't supported.
   * @throws `unsupported_agent_model`: The agent model isn't supported.
   * @throws `model_disabled_by_workspace`: A workspace admin disabled the model you requested.
   * @throws `model_policy_unavailable`: Base44 couldn't check the workspace's model policy. Try again.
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
   * const VOICE_PROFILE_ID = '6a1f0c2b9d8e7f6a5b4c3d2e';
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
   *   const session = await base44.asServiceRole.voice.createSession({
   *     sdp,
   *     mcpProfileId: VOICE_PROFILE_ID,
   *     voiceInstructions: 'You are the shop assistant. Speak briefly and let the person interrupt.',
   *     agentInstructions: 'Use the app tools to look up orders. Report only what the tools return.',
   *   });
   *
   *   // The frontend client sends sessionId to a second function, which calls endSession().
   *   return Response.json({ sessionId: session.sessionId, sdp: session.sdp });
   * }
   * ```
   *
   * @example
   * ```typescript
   * // Choose models, voice, and context
   * // Uses base44, sdp, and VOICE_PROFILE_ID from the previous example.
   * const session = await base44.asServiceRole.voice.createSession({
   *   sdp,
   *   mcpProfileId: VOICE_PROFILE_ID,
   *   voiceModel: 'gpt_live_1',
   *   agentModel: 'gpt_6_luna',
   *   voiceInstructions: 'You are the shop assistant.',
   *   agentInstructions: 'Use the app tools to look up orders.',
   *   voice: 'cedar',
   *   initialMessages: [
   *     { role: 'developer', text: 'The person is viewing order 1042 on the checkout page.' },
   *   ],
   * });
   *
   * // Later, from a request that has the session ID:
   * await base44.asServiceRole.voice.endSession(sessionId);
   * ```
   */
  createSession(options: VoiceSessionOptions): Promise<VoiceSession>;

  /**
   * Ends a voice session created by your app.
   *
   * Call this method from a later request, such as when the frontend client reports that the current user left the session. Ending a session that has already ended succeeds, so it's safe to call more than once.
   *
   * @param sessionId - The `sessionId` returned by {@linkcode createSession | createSession()}.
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
   *   await base44.asServiceRole.voice.endSession(sessionId);
   *
   *   return new Response(null, { status: 204 });
   * }
   * ```
   */
  endSession(sessionId: string): Promise<void>;
}
