import { createAppConnectionsModule } from "./modules/app-connections.js";
import { createAxiosClient } from "./utils/axios-client.js";
import { createEntitiesModule } from "./modules/entities.js";
import { createIntegrationsModule } from "./modules/integrations.js";
import { createAuthModule } from "./modules/auth.js";
import { createSsoModule } from "./modules/sso.js";
import { createBrowserModule } from "./modules/browser.js";
import { createVoiceModule } from "./modules/voice.js";
import { createLiveSessionsModule } from "./modules/live-sessions.js";
import {
  createConnectorsModule,
  createUserConnectorsModule,
} from "./modules/connectors.js";
import { getAccessToken } from "./utils/auth-utils.js";
import { createFetchWithAuth } from "./utils/fetch-with-auth.js";
import { clientIdentityHeaders } from "./utils/client-identity.js";
import {
  BUILD_COMMIT_HEADER,
  getBuildCommitHeaders,
} from "./utils/build-commit.js";
import { createFunctionsModule } from "./modules/functions.js";
import { createAgentsModule } from "./modules/agents.js";
import { createAiGatewayModule } from "./modules/ai-gateway.js";
import { createAppLogsModule } from "./modules/app-logs.js";
import { createAppModule } from "./modules/app.js";
import { createMcpModule } from "./modules/mcp.js";
import { createUsersModule } from "./modules/users.js";
import { RoomsSocket, RoomsSocketConfig } from "./utils/socket-utils.js";
import type {
  Base44Client,
  CreateClientAnalyticsConfig,
  CreateClientConfig,
  CreateClientOptions,
} from "./client.types.js";
import { createAnalyticsModule } from "./modules/analytics.js";
import { createExperimentsModule } from "./modules/experiments.js";
import { createExposureTracker } from "./modules/experiment-exposures.js";
import { EXPERIMENTS_CONTEXT_HEADER, getBrowserExperimentsContext, readExperimentsContext } from "./modules/experiments-context.js";
import {
  createPaymentsModule,
  createServiceRolePaymentsModule,
} from "./modules/payments.js";
import {
  createActorsModule,
  createServiceRoleActorsModule,
  resolveActorsHost,
  type ActorConnectionCredentials,
  type CallActorMethod,
} from "./modules/actors.js";

// Re-export client types
export type {
  Base44Client,
  CreateClientAnalyticsConfig,
  CreateClientConfig,
  CreateClientOptions,
};

/**
 * Creates a Base44 client.
 *
 * This is the main entry point for the Base44 SDK. It creates a client that provides access to the SDK's modules, such as {@linkcode EntitiesModule | entities}, {@linkcode AuthModule | auth}, and {@linkcode FunctionsModule | functions}.
 *
 * How you get a client depends on your context:
 * - **Inside a Base44 app:** The client is automatically created and configured for you. Import it from `@/api/base44Client`.
 * - **External app using Base44 as a backend:** Call `createClient()` directly in your code to create and configure the client.
 *
 * The client supports three authentication modes:
 * - **Anonymous**: Access modules without authentication using `base44.moduleName`. Operations are scoped to public data and permissions.
 * - **User authentication**: Access modules with user-level permissions using `base44.moduleName`. Operations are scoped to the authenticated user's data and permissions. Use `base44.auth.loginViaEmailPassword()` or other auth methods to get a token.
 * - **Service role authentication**: Access modules with elevated permissions using `base44.asServiceRole.moduleName`. Operations bypass entity access rules and field-level security, giving full read and write access to all of the app's data. Only available in Base44-hosted backend functions. Create a client with service role authentication using {@linkcode createClientFromRequest | createClientFromRequest()}.
 *
 * For example, when using the {@linkcode EntitiesModule | entities} module:
 * - **Anonymous**: Can only read public data.
 * - **User authentication**: Can access the current user's data.
 * - **Service role authentication**: Can read and write any record, bypassing access rules.
 *
 * Most modules are available in all three modes, but with different permission levels. However, some modules are only available in specific authentication modes.
 *
 * @param config - Configuration object for the client.
 * @returns A configured Base44 client instance with access to all SDK modules.
 *
 * @example
 * ```typescript
 * // Create a client for your app
 * import { createClient } from '@base44/sdk';
 *
 * const base44 = createClient({
 *   appId: 'my-app-id'
 * });
 *
 * // Use the client to access your data
 * const products = await base44.entities.Products.list();
 * ```
 */
export function createClient(config: CreateClientConfig): Base44Client {
  return buildClient(config, { sendBuildCommit: true });
}

function buildClient(
  config: CreateClientConfig,
  { sendBuildCommit }: { sendBuildCommit: boolean }
): Base44Client {
  const {
    serverUrl = "https://base44.app",
    appId,
    analytics,
    token,
    serviceToken,
    requiresAuth = false,
    appBaseUrl,
    options,
    functionsVersion,
    headers: optionalHeaders,
  } = config;

  // Normalize appBaseUrl to always be a string (empty if not provided or invalid)
  const normalizedAppBaseUrl = typeof appBaseUrl === "string" ? appBaseUrl : "";
  const experimentsContext = config.experiments ?? getBrowserExperimentsContext(appId);

  const socketConfig: RoomsSocketConfig = {
    serverUrl,
    mountPath: "/ws-user-apps/socket.io/",
    transports: ["websocket"],
    appId,
    token,
  };

  let socket: ReturnType<typeof RoomsSocket> | null = null;

  const getSocket = () => {
    if (!socket) {
      socket = RoomsSocket({
        config: socketConfig,
      });
    }
    return socket;
  };

  const { [EXPERIMENTS_CONTEXT_HEADER]: inheritedExperimentsContext, ...requestHeaders } = optionalHeaders ?? {};

  // The build commit goes on every API call, so the backend can tell which
  // frontend bundle a request came from. One set by the caller, in any
  // casing, replaces it; resolving that once here keeps every call path,
  // functions.fetch() included, reporting the same build.
  const callerBuildCommit = Object.entries(optionalHeaders ?? {}).find(
    ([name]) => name.toLowerCase() === BUILD_COMMIT_HEADER.toLowerCase()
  );
  const buildCommitHeaders: Record<string, string> = callerBuildCommit
    ? { [BUILD_COMMIT_HEADER]: callerBuildCommit[1] }
    : sendBuildCommit
      ? getBuildCommitHeaders()
      : {};

  const experimentHeaders: Record<string, string> = experimentsContext ? {
    "Base44-Visitor-Id": experimentsContext.identity.visitorId,
    "Base44-Experiment-Preview": JSON.stringify(experimentsContext.preview ?? {}),
  } : {};

  const headers = {
    ...(callerBuildCommit ? {} : buildCommitHeaders),
    ...requestHeaders,
    "X-App-Id": String(appId),
    ...experimentHeaders,
  };

  // Base44-State is the platform's signed proof that the caller passed the
  // workspace IP allowlist; the gateway checks it like any other app route.
  const stateHeader = optionalHeaders?.["Base44-State"];
  const aiGatewayHeaders: Record<string, string> = stateHeader
    ? { "Base44-State": stateHeader }
    : {};

  const functionHeaders = functionsVersion
    ? {
        ...headers,
        "Base44-Functions-Version": functionsVersion,
      }
    : headers;

  const axiosClient = createAxiosClient({
    baseURL: `${serverUrl}/api`,
    headers,
    token,
    onError: options?.onError,
  });

  const functionsAxiosClient = createAxiosClient({
    baseURL: `${serverUrl}/api`,
    headers: functionHeaders,
    token,
    interceptResponses: false,
    onError: options?.onError,
  });

  const serviceRoleHeaders = {
    ...headers,
    ...(token ? { "on-behalf-of": `Bearer ${token}` } : {}),
  };

  const serviceRoleAxiosClient = createAxiosClient({
    baseURL: `${serverUrl}/api`,
    headers: serviceRoleHeaders,
    token: serviceToken,
    onError: options?.onError,
  });

  const serviceRoleFunctionsAxiosClient = createAxiosClient({
    baseURL: `${serverUrl}/api`,
    headers: functionHeaders,
    token: serviceToken,
    interceptResponses: false,
  });

  // The backend authenticates the caller from the axios client's token (or the
  // anonymous id it adds in a browser) and relays the call to the room.
  const actorMethodCaller =
    (client: typeof axiosClient): CallActorMethod =>
    async (actorName, room, method, args) => {
      const response = await client.post<unknown, { reply?: unknown } | undefined>(
        `/apps/${appId}/actors/${encodeURIComponent(actorName)}/rooms/${encodeURIComponent(room)}/requests`,
        JSON.stringify({ method, args }),
        {
          headers: {
            "Content-Type": "application/json",
            // Draft vs published copy, as for a connection.
            ...(functionsVersion
              ? { "Base44-Functions-Version": functionsVersion }
              : {}),
          },
        },
      );
      return response?.reply ?? undefined;
    };

  // Dedicated client for actor connection-token mints: no onError (a legacy
  // actor answers every mint with an expected 409 before the proxy fallback,
  // which must not reach the app's error handler — the actors module forwards
  // genuine failures itself via onMintError) and no constructor token
  // (auth is per-request so a login/logout is picked up on every reconnect).
  const actorsAxiosClient = createAxiosClient({
    baseURL: `${serverUrl}/api`,
    headers,
  });

  const exposureTracker = createExposureTracker({
    axiosClient,
    appId,
    enabled: analytics?.enabled ?? true,
    source: typeof window === "undefined" ? "backend" : "browser",
    pageUrl: experimentsContext?.pageUrl,
  });
  const experiments = createExperimentsModule({
    appId,
    getAuth: () => userAuthModule,
    trackExposure: exposureTracker.track,
    flushEvents: async () => {
      await Promise.all([exposureTracker.flush(), userModules.analytics.flush()]);
    },
    context: experimentsContext,
  });

  const userAuthModule = createAuthModule(
    axiosClient,
    functionsAxiosClient,
    appId,
    {
      appBaseUrl: normalizedAppBaseUrl,
      serverUrl,
      token,
      onAuthStateChange: experiments.onAuthStateChange,
    }
  );

  // Apply the access token before any module that may issue authenticated
  // requests during construction (notably analytics, which fires an init
  // event whose flush calls auth.me()). Without this, the first User/me
  // request is built before setToken runs and goes out unauthenticated.
  if (typeof window !== "undefined") {
    const accessToken = token || getAccessToken();
    if (accessToken) {
      userAuthModule.setToken(accessToken);
    }
  }
  if (experimentsContext) {
    const { userId, status } = experimentsContext.identity;
    // The document's cookie identity may differ from this client's localStorage token.
    const needsClientIdentity = typeof window !== "undefined" && userAuthModule.hasToken() &&
      experimentsContext.config.experiments.some((experiment) => experiment.assign_by === "user");
    experiments.onAuthStateChange(status === "pending" || needsClientIdentity ? { status: "pending" } :
      userId ? { status: "authenticated", userId } : { status: "anonymous" });
  }

  const actorsModule = createActorsModule({
    appId,
    // serverUrl is often relative/empty (same-origin app); the proxy-fallback
    // URL needs an absolute host, so fall back to the page origin.
    host: resolveActorsHost(
      serverUrl,
      typeof window !== "undefined" ? window.location?.origin : undefined,
    ),
    functionsVersion,
    getAuthToken: () => token || getAccessToken(),
    mintConnectionToken: async (actorName, room, connectionId) => {
      const authToken = token || getAccessToken();
      return await actorsAxiosClient.post<unknown, ActorConnectionCredentials>(
        `/apps/${appId}/actors/${encodeURIComponent(actorName)}/connection-token`,
        { room, connection_id: connectionId },
        {
          headers: {
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            // The mint endpoint resolves draft vs published from this header;
            // only the functions axios clients send it by default.
            ...(functionsVersion
              ? { "Base44-Functions-Version": functionsVersion }
              : {}),
          },
        },
      );
    },
    transport: options?.actorsTransport,
    onMintError: options?.onError,
    callMethod: actorMethodCaller(axiosClient),
  });

  const userModules = {
    entities: createEntitiesModule({
      axios: axiosClient,
      appId,
      getSocket,
    }),
    integrations: createIntegrationsModule(axiosClient, appId),
    connectors: createUserConnectorsModule(axiosClient, appId),
    auth: userAuthModule,
    experiments: experiments.module,
    functions: createFunctionsModule(functionsAxiosClient, appId, {
      getAuthHeaders: () => {
        const headers: Record<string, string> = {
          ...buildCommitHeaders,
          ...experimentHeaders,
          ...clientIdentityHeaders,
        };
        // Get current token from storage or initial config
        const currentToken = token || getAccessToken();
        if (currentToken) {
          headers["Authorization"] = `Bearer ${currentToken}`;
        }
        return headers;
      },
      baseURL: functionsAxiosClient.defaults?.baseURL,
    }),
    agents: createAgentsModule({
      axios: axiosClient,
      getSocket,
      appId,
      serverUrl,
      token,
    }),
    aiGateway: createAiGatewayModule({
      serverUrl,
      token,
      appId,
      headers: aiGatewayHeaders,
    }),
    appLogs: createAppLogsModule(axiosClient, appId),
    app: createAppModule(axiosClient, appId),
    mcp: createMcpModule(axiosClient, appId),
    users: createUsersModule(axiosClient, appId),
    payments: createPaymentsModule(axiosClient, appId),
    analytics: createAnalyticsModule({
      axiosClient,
      serverUrl,
      appId,
      userAuthModule,
      enabled: analytics?.enabled ?? true,
      experimentsContext,
    }),
    actors: actorsModule.module,
    cleanup: () => {
      userModules.analytics.cleanup();
      experiments.cleanup();
      exposureTracker.cleanup();
      actorsModule.closeAll();
      if (socket) {
        socket.disconnect();
      }
    },
  };

  const serviceRoleModules = {
    entities: createEntitiesModule({
      axios: serviceRoleAxiosClient,
      appId,
      getSocket,
    }),
    integrations: createIntegrationsModule(serviceRoleAxiosClient, appId),
    sso: createSsoModule(serviceRoleAxiosClient, appId),
    browser: createBrowserModule(serviceRoleAxiosClient),
    voice: createVoiceModule(serviceRoleAxiosClient, { functionsVersion }),
    appConnections: createAppConnectionsModule(serviceRoleAxiosClient, appId),
    liveSessions: createLiveSessionsModule(serviceRoleAxiosClient, {
      functionsVersion,
    }),
    connectors: createConnectorsModule(serviceRoleAxiosClient, appId),
    functions: createFunctionsModule(serviceRoleFunctionsAxiosClient, appId, {
      getAuthHeaders: () => {
        const headers: Record<string, string> = { ...experimentHeaders, ...clientIdentityHeaders };
        // Use service token for authorization
        if (serviceToken) {
          headers["Authorization"] = `Bearer ${serviceToken}`;
        }
        return headers;
      },
      baseURL: serviceRoleFunctionsAxiosClient.defaults?.baseURL,
    }),
    agents: createAgentsModule({
      axios: serviceRoleAxiosClient,
      getSocket,
      appId,
      serverUrl,
      token,
    }),
    aiGateway: createAiGatewayModule({
      serverUrl,
      token: serviceToken,
      appId,
      headers: aiGatewayHeaders,
    }),
    appLogs: createAppLogsModule(serviceRoleAxiosClient, appId),
    payments: createServiceRolePaymentsModule(serviceRoleAxiosClient, appId),
    actors: createServiceRoleActorsModule(actorMethodCaller(serviceRoleAxiosClient)),
    cleanup: () => {
      if (socket) {
        socket.disconnect();
      }
    },
  };

  // If authentication is required, verify token and redirect to login if needed
  if (requiresAuth && typeof window !== "undefined") {
    // We perform this check asynchronously to not block client creation
    setTimeout(async () => {
      try {
        const isAuthenticated = await userModules.auth.isAuthenticated();
        if (!isAuthenticated) {
          userModules.auth.redirectToLogin(window.location.href);
        }
      } catch (error) {
        console.error("Authentication check failed:", error);
        userModules.auth.redirectToLogin(window.location.href);
      }
    }, 0);
  }

  // Assemble and return the client
  const client = {
    ...userModules,

    /** See {@link Base44Client.fetchWithAuth}. */
    fetchWithAuth: createFetchWithAuth({
      axios: axiosClient,
      serviceRoleAxios: serviceRoleAxiosClient,
      appId: String(appId),
      serverUrl,
      functionsVersion,
      platformHeaders: {
        ...headers,
        ...(inheritedExperimentsContext ? { [EXPERIMENTS_CONTEXT_HEADER]: inheritedExperimentsContext } : {}),
      },
    }),

    /**
     * Sets a new authentication token for all subsequent requests.
     *
     * @param newToken - The new authentication token
     *
     * @example
     * ```typescript
     * // Update token after login
     * const { access_token } = await base44.auth.loginViaEmailPassword(
     *   'user@example.com',
     *   'password'
     * );
     * base44.setToken(access_token);
     * ```
     */
    setToken(newToken: string) {
      userModules.auth.setToken(newToken);
      if (socket) {
        socket.updateConfig({
          token: newToken,
        });
      }
      socketConfig.token = newToken;
    },

    /**
     * Gets the current client configuration.
     *
     * @internal
     */
    getConfig() {
      return {
        serverUrl,
        appId,
        requiresAuth,
      };
    },

    /**
     * Provides access to service role modules.
     *
     * Service role authentication provides elevated permissions for backend operations. Unlike user authentication, which is scoped to a specific user's permissions, service role authentication bypasses entity access rules and field-level security entirely, giving full read and write access to all of the app's data.
     *
     * @throws {Error} When accessed without providing a serviceToken during client creation.
     *
     * @example
     * ```typescript
     * const base44 = createClient({
     *   appId: 'my-app-id',
     *   serviceToken: 'service-role-token'
     * });
     *
     * // Read every user record, bypassing the User entity's access rules
     * const allUsers = await base44.asServiceRole.entities.User.list();
     * ```
     */
    get asServiceRole() {
      if (!serviceToken) {
        throw new Error(
          "Service token is required to use asServiceRole. Move this call to a backend function and use createClientFromRequest()."
        );
      }
      return serviceRoleModules;
    },
  };

  return client;
}

/**
 * Creates a Base44 client from an HTTP request.
 *
 * This function is designed for use in Base44-hosted backend functions. For frontends and external backends, use {@linkcode createClient | createClient()} instead.
 *
 * When used in a Base44-hosted backend function, `createClientFromRequest()` automatically extracts authentication tokens from the request headers that Base44 injects when forwarding requests. The returned client includes service role access using `base44.asServiceRole`, which bypasses entity access rules and field-level security.
 *
 * When a call inside the function is rate limited, return the rate limit error and its `Retry-After` header to the caller, as the examples do. A server error makes the rate limit look like a crash, and the caller can't tell when to try again.
 *
 * To learn more about the Base44 client, see {@linkcode createClient | createClient()}.
 *
 * @param request - The incoming HTTP request object containing Base44 authentication headers.
 * @returns A configured Base44 client instance with authentication from the incoming request.
 *
 * @example
 * ```typescript
 * // User authentication in backend function
 * import { createClientFromRequest } from 'npm:@base44/sdk';
 *
 * Deno.serve(async (req) => {
 *   try {
 *     const base44 = createClientFromRequest(req);
 *     const user = await base44.auth.me();
 *
 *     if (!user) {
 *       return Response.json({ error: 'Unauthorized' }, { status: 401 });
 *     }
 *
 *     // Access user's data
 *     const userOrders = await base44.entities.Orders.filter({ userId: user.id });
 *     return Response.json({ orders: userOrders });
 *   } catch (error) {
 *     if (error.status === 429) {
 *       const { headers } = error.originalError?.response ?? error.response ?? error;
 *       const retryAfter = headers?.get?.('retry-after') ?? '60';
 *       return Response.json(
 *         { error: error.message },
 *         { status: 429, headers: { 'Retry-After': retryAfter } }
 *       );
 *     }
 *     return Response.json({ error: error.message }, { status: 500 });
 *   }
 * });
 * ```
 *
 * @example
 * ```typescript
 * // Service role authentication in backend function
 * import { createClientFromRequest } from 'npm:@base44/sdk';
 *
 * Deno.serve(async (req) => {
 *   try {
 *     const base44 = createClientFromRequest(req);
 *
 *     // Read across all users, bypassing the Orders entity's access rules
 *     const recentOrders = await base44.asServiceRole.entities.Orders.list('-created_at', 50);
 *
 *     return Response.json({ orders: recentOrders });
 *   } catch (error) {
 *     if (error.status === 429) {
 *       const { headers } = error.originalError?.response ?? error.response ?? error;
 *       const retryAfter = headers?.get?.('retry-after') ?? '60';
 *       return Response.json(
 *         { error: error.message },
 *         { status: 429, headers: { 'Retry-After': retryAfter } }
 *       );
 *     }
 *     return Response.json({ error: error.message }, { status: 500 });
 *   }
 * });
 * ```
 *
 */
export function createClientFromRequest(request: Request): Base44Client {
  const authHeader = request.headers.get("Authorization");
  const serviceRoleAuthHeader = request.headers.get(
    "Base44-Service-Authorization"
  );
  const appId = request.headers.get("Base44-App-Id");
  const serverUrlHeader = request.headers.get("Base44-Api-Url");
  const functionsVersion = request.headers.get("Base44-Functions-Version");
  const stateHeader = request.headers.get("Base44-State");
  const dataEnvHeader = request.headers.get("X-Data-Env");

  if (!appId) {
    throw new Error(
      "Base44-App-Id header is required, but is was not found on the request"
    );
  }

  // Validate authorization header formats
  let serviceRoleToken: string | undefined;
  let userToken: string | undefined;

  if (serviceRoleAuthHeader !== null) {
    if (
      serviceRoleAuthHeader === "" ||
      !serviceRoleAuthHeader.startsWith("Bearer ") ||
      serviceRoleAuthHeader.split(" ").length !== 2
    ) {
      throw new Error(
        'Invalid authorization header format. Expected "Bearer <token>"'
      );
    }
    serviceRoleToken = serviceRoleAuthHeader.split(" ")[1];
  }

  if (authHeader !== null) {
    if (
      authHeader === "" ||
      !authHeader.startsWith("Bearer ") ||
      authHeader.split(" ").length !== 2
    ) {
      throw new Error(
        'Invalid authorization header format. Expected "Bearer <token>"'
      );
    }
    userToken = authHeader.split(" ")[1];
  }

  // Prepare additional headers to propagate
  const additionalHeaders: Record<string, string> = {};
  const encodedExperiments = request.headers.get(EXPERIMENTS_CONTEXT_HEADER);
  const experimentsContext = readExperimentsContext(encodedExperiments, appId);
  if (experimentsContext && encodedExperiments) additionalHeaders[EXPERIMENTS_CONTEXT_HEADER] = encodedExperiments;
  if (stateHeader) {
    additionalHeaders["Base44-State"] = stateHeader;
  }
  // Propagate the data environment so entity operations from the function stay
  // in the same environment (e.g. test data) as the triggering request. This
  // matters for the user-scoped client: unlike the service token, the user JWT
  // carries no data-env, so without forwarding this header the callbacks fall
  // back to production data even when the app runs in test-data mode.
  // Forward only the known closed set (matches the backend contract) rather
  // than relaying an arbitrary attacker-supplied header value onward.
  if (dataEnvHeader === "dev" || dataEnvHeader === "prod") {
    additionalHeaders["X-Data-Env"] = dataEnvHeader;
  }

  // A backend function isn't the browser bundle, so it never reports a build
  // commit, whatever its runtime looks like.
  return buildClient({
    serverUrl: serverUrlHeader || "https://base44.app",
    appId,
    token: userToken,
    serviceToken: serviceRoleToken,
    functionsVersion: functionsVersion ?? undefined,
    headers: additionalHeaders,
    experiments: experimentsContext ? { ...experimentsContext, pageUrl: request.url ? new URL(request.url).pathname : "/" } : undefined,
  }, { sendBuildCommit: false });
}
