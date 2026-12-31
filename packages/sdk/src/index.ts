export type { AppConnectionsModule, AppConnection } from "./modules/app-connections.types.js";
import {
  createClient,
  createClientFromRequest,
  type Base44Client,
  type CreateClientAnalyticsConfig,
  type CreateClientConfig,
  type CreateClientOptions,
} from "./client.js";
import { Base44Error, type Base44ErrorJSON } from "./utils/axios-client.js";
import {
  getAccessToken,
  saveAccessToken,
  removeAccessToken,
  getLoginUrl,
} from "./utils/auth-utils.js";

export {
  createClient,
  createClientFromRequest,
  Base44Error,
  getAccessToken,
  saveAccessToken,
  removeAccessToken,
  getLoginUrl,
};

export type {
  Base44Client,
  CreateClientAnalyticsConfig,
  CreateClientConfig,
  CreateClientOptions,
  Base44ErrorJSON,
};

export * from "./types.js";
export { evaluateExperiments } from "./modules/experiments-evaluator.js";
export type { ExperimentsConfig, ExperimentsContext, ExperimentsIdentity } from "./modules/experiments-config.types.js";

// Module types
export type {
  ExperimentsModule,
  ExperimentsSnapshot,
} from "./modules/experiments.types.js";

export type {
  DeleteManyResult,
  DeleteResult,
  EntitiesModule,
  EntityAggregateResult,
  EntityAggregateSpec,
  EntityDateBucket,
  EntityDistinctOptions,
  EntityFilterOperators,
  EntityFilterQuery,
  EntityFilterValue,
  EntityFileLinks,
  EntityReadExtraFields,
  EntityHandler,
  EntityListOptions,
  EntityPage,
  EntityRecord,
  EntityTypeRegistry,
  EntityUpsertOptions,
  EntityUpsertResult,
  ImportResult,
  RealtimeEventType,
  RealtimeEvent,
  RealtimeCallback,
  SortField,
  UpdateManyResult,
} from "./modules/entities.types.js";

export type {
  AuthModule,
  LoginResponse,
  RegisterParams,
  VerifyOtpParams,
  ChangePasswordParams,
  ResetPasswordParams,
  User,
} from "./modules/auth.types.js";

export type {
  IntegrationsModule,
  IntegrationEndpointFunction,
  CoreIntegrations,
  InvokeLLMParams,
  GenerateImageParams,
  GenerateImageResult,
  UploadFileParams,
  UploadFileResult,
  EmailAttachment,
  SendEmailParams,
  SendEmailResult,
  ExtractDataFromUploadedFileParams,
  ExtractDataFromUploadedFileResult,
  UploadPrivateFileParams,
  UploadPrivateFileResult,
  CreateFileSignedUrlParams,
  CreateFileSignedUrlResult,
  FileItem,
  UpdateFileParams,
  UpdateFileResult,
  DeleteFileParams,
  DeleteFileResult,
  ListFilesParams,
  ListFilesResult,
  SetFilesVisibilityParams,
  SetFilesVisibilityFileResult,
  SetFilesVisibilityError,
  SetFilesVisibilityResult,
} from "./modules/integrations.types.js";

export type {
  FunctionsModule,
  FunctionName,
  FunctionNameRegistry,
} from "./modules/functions.types.js";

export type {
  AgentsModule,
  AgentName,
  AgentNameRegistry,
  AgentAppMessageDelivery,
  AgentAppMessageParams,
  AgentAppMessageResult,
  AgentConversation,
  AgentMessage,
  AgentMessageReasoning,
  AgentMessageToolCall,
  AgentMessageUsage,
  AgentMessageCustomContext,
  AgentMessageMetadata,
  CreateConversationParams,
} from "./modules/agents.types.js";

export type {
  AiGatewayModule,
  AiGatewayConnection,
  AiGatewayConnectionOptions,
} from "./modules/ai-gateway.types.js";

export type { AppLogsModule } from "./modules/app-logs.types.js";
export type {
  AppModule,
  AppPublicSettings,
  AppPublicSettingsResponse,
} from "./modules/app.types.js";

export type {
  McpModule,
  McpConsentAction,
  McpConsentInfo,
  McpConsentResponse,
  McpConsentTool,
} from "./modules/mcp.types.js";

export type {
  ActorsModule,
  ActorClient,
  ActorRef,
  Connection,
  ActorSubscription,
  ActorConnectOptions,
  ActorNameRegistry,
  ActorRegistry,
  ActorConnectable,
  ActorMethods,
  ServiceRoleActorRef,
  ServiceRoleActorsModule,
} from "./modules/actors.types.js";

export type { SsoModule, SsoAccessTokenResponse } from "./modules/sso.types.js";

export type {
  PaymentsModule,
  PaymentsWithIap,
  ServiceRolePaymentsModule,
  PaymentsErrorCode,
  PaymentsRecurringFrequency,
  CheckoutBilling,
  CheckoutBuyer,
  CheckoutAttribution,
  CheckoutFreeTrial,
  CheckoutItem,
  CheckoutItemRecurring,
  CheckoutPresentation,
  CheckoutShipping,
  CheckoutElement,
  CheckoutMount,
  MountableCheckout,
  CreateCheckoutParams,
  CreateCheckoutResult,
  CompleteCheckoutResult,
  EmbeddedCheckout,
  PayPalCheckoutOnClick,
  PayPalEmbeddedCheckout,
  StripeEmbeddedCheckout,
  WixEmbeddedCheckout,
  MountCheckoutOptions,
  ListPurchasesParams,
  ServiceRoleListPurchasesParams,
  ListPurchasesResult,
  Purchase,
  PurchaseItem,
  PurchaseStatus,
  RefundParams,
  Address,
  ShippingAddress,
  RefundResult,
  CancelSubscriptionOptions,
  SubscriptionResult,
} from "./modules/payments.types.js";

export type {
  BrowserModule,
  BrowserSession,
  BrowserSessionOptions,
} from "./modules/browser.types.js";

export type {
  LiveSessionOptions,
  LiveSessionsModule,
} from "./modules/live-sessions.types.js";

export type {
  VoiceModule,
  VoiceSession,
  VoiceSessionMessage,
  VoiceSessionOptions,
} from "./modules/voice.types.js";

export {
  Actor,
  type Conn,
  type ActorConnectionIdentity,
  ActorError,
  type ActorCallIdentity,
  type ActorCallContext,
} from "./actor.js";

export type {
  ConnectorsModule,
  UserConnectorsModule,
  ConnectorApiRequest,
  ConnectorApiResponse,
  ConnectorApiResponsePhase,
} from "./modules/connectors.types.js";

export type {
  CustomIntegrationsModule,
  CustomIntegrationCallParams,
  CustomIntegrationCallResponse,
} from "./modules/custom-integrations.types.js";

// Auth utils types
export type {
  GetAccessTokenOptions,
  SaveAccessTokenOptions,
  RemoveAccessTokenOptions,
  GetLoginUrlOptions,
} from "./utils/auth-utils.types.js";

// Expose the IAP types to the reference generator. The runtime is server-only.
export type * from "./modules/payments/iap/types.js";
export type {
  withIap, APPLE_PURCHASE_SCHEMAS, appAccountTokenFor,
  createApplePurchaseVerifier, createAppleSubscriptionService, createAppleProductCatalog,
  AppleProductCatalog, AppleProductCatalogConfig, AppleSubscriptionPeriod,
} from "./modules/payments/iap/index.js";
