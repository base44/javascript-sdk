import { CustomIntegrationsModule } from "./custom-integrations.types.js";

/**
 * Function signature for calling an integration endpoint.
 *
 * If any parameter is a `File` object, the request will automatically be
 * sent as `multipart/form-data`. Otherwise, it will be sent as JSON.
 *
 * @param data - An object containing named parameters for the integration endpoint.
 * @returns Promise resolving to the integration endpoint's response.
 */
export type IntegrationEndpointFunction = (
  data: Record<string, any>,
) => Promise<any>;

/**
 * A package containing integration endpoints.
 *
 * An integration package is a collection of endpoint functions indexed by endpoint name.
 * Both `Core` and `custom` are integration packages that implement this structure.
 *
 * @example **Core package**
 * ```typescript
 * await base44.integrations.Core.InvokeLLM({
 *   prompt: 'Explain quantum computing',
 *   model: 'gemini_3_8_flash'
 * });
 * ```
 *
 * @example **custom package**
 * ```typescript
 * await base44.integrations.custom.call(
 *   'github',
 *   'get:/repos/{owner}/{repo}',
 *   { pathParams: { owner: 'myorg', repo: 'myrepo' } }
 * );
 * ```
 */
export type IntegrationPackage = {
  [endpointName: string]: IntegrationEndpointFunction;
};

/**
 * Parameters for the InvokeLLM function.
 */
export interface InvokeLLMParams {
  /** The prompt text to send to the model */
  prompt: string;
  /** Optionally specify a model to override the app-level model setting for this specific call.
   *
   * Options: `"gemini_3_8_flash"`, `"gpt_6_luna"`, `"claude-sonnet-5"`, `"claude_opus_5_5"`, `"gpt_6_sol"`, `"gpt_6_astra"`, `"claude_fable_5_1"`, `"glm_5_2"`, `"claude_fable_5_2"`, `"gpt_6_2_sol"`, `"gpt_6_2_astra"`, `"gemini_3_1_pro"`, `"gpt_5_4"`, `"claude_sonnet_4_6"`, `"claude_opus_4_6"`, `"claude_opus_4_7"`, `"claude_opus_4_8"`, `"claude_opus_5"`, `"gpt_5_6_terra"`, `"gpt_5_6_sol"`, `"gpt_5_6_luna"`
   */
  model?: 'gemini_3_8_flash' | 'gpt_6_luna' | 'claude-sonnet-5' | 'claude_opus_5_5' | 'gpt_6_sol' | 'gpt_6_astra' | 'claude_fable_5_1' | 'glm_5_2' | 'claude_fable_5_2' | 'gpt_6_2_sol' | 'gpt_6_2_astra' | 'gemini_3_1_pro' | 'gpt_5_4' | 'claude_sonnet_4_6' | 'claude_opus_4_6' | 'claude_opus_4_7' | 'claude_opus_4_8' | 'claude_opus_5' | 'gpt_5_6_terra' | 'gpt_5_6_sol' | 'gpt_5_6_luna';
  /** If set to `true`, the LLM will use Google Search, Maps, and News to gather real-time context before answering.
   * @default false
   */
  add_context_from_internet?: boolean;
  /** If you want structured data back, provide a [JSON schema object](https://json-schema.org/understanding-json-schema/reference/object) here. If provided, the function returns a JSON object; otherwise, it returns a string. */
  response_json_schema?: object;
  /** A list of file URLs (uploaded via UploadFile) to provide as context/attachments to the LLM. Do not use this together with `add_context_from_internet`. */
  file_urls?: string[];
}

/**
 * Parameters for the GenerateImage function.
 */
export interface GenerateImageParams {
  /**
   * Description of the image to generate. When you pass `existing_image_urls`,
   * describe what to do with the reference images instead.
   */
  prompt: string;
  /**
   * URLs of images to use as references, for example to edit an existing
   * image, match a style, or add visual context. Images that can't be read are
   * skipped. If none of them can be read, the request fails.
   */
  existing_image_urls?: string[];
}

export interface GenerateImageResult {
  /** URL of the generated image. */
  url: string;
}

/**
 * Parameters for the UploadFile function.
 */
export interface UploadFileParams {
  /** The file object to upload. */
  file: File;
}

export interface UploadFileResult {
  /** URL of the uploaded file. */
  file_url: string;
}

/**
 * A file to attach to an email.
 */
export interface EmailAttachment {
  /**
   * File name the recipient sees, including the extension. The supported extensions are `csv`, `docx`, `gif`, `ics`, `jpeg`, `jpg`, `md`, `pdf`, `png`, `txt`, `webp`, and `xlsx`.
   */
  filename: string;
  /**
   * A file your app already uploaded, such as the `file_url` returned by [`UploadFile()`](#uploadfile) or the `file_uri` returned by [`UploadPrivateFile()`](#uploadprivatefile). Files uploaded by other apps are rejected.
   */
  file_url?: string;
  /** Base64-encoded file contents, for a file your code generated. */
  content?: string;
}

/**
 * Parameters for the SendEmail function.
 */
export interface SendEmailParams {
  /** Recipient email address. */
  to: string;
  /** Email subject line. */
  subject: string;
  /** HTML email body. The same as `html`, so set one or the other, not both. */
  body?: string;
  /** HTML email body. The same as `body`, so set one or the other, not both. */
  html?: string;
  /**
   * Plain-text email body. On its own, it sends a plain-text email. Set it together with `body` or `html` to send both versions in one email, and the recipient's mail client shows whichever it prefers. Make sure both versions say the same thing.
   */
  text?: string;
  /** The name of the sender. If omitted, the app's name is used. */
  from_name?: string;
  /** Files to attach. You can attach up to 5 files, up to 5 MB each and 10 MB in total. Set `filename` and exactly one of `file_url` or `content` on each file. */
  attachments?: EmailAttachment[];
}

export type SendEmailResult = any;

/**
 * Parameters for the ExtractDataFromUploadedFile function.
 */
export interface ExtractDataFromUploadedFileParams {
  /** The URL of the uploaded file to extract data from. */
  file_url: string;
  /** A [JSON schema object](https://json-schema.org/understanding-json-schema/reference/object) defining what data fields you want to extract. */
  json_schema: object;
}

export type ExtractDataFromUploadedFileResult = object;

/**
 * Parameters for the UploadPrivateFile function.
 */
export interface UploadPrivateFileParams {
  /** The file object to upload. */
  file: File;
  /**
   * Name of the file bucket to store the file in, up to 100 characters. Omit it to upload the file the same way as before file buckets.
   *
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  bucket?: string;
  /**
   * Your app's own JSON object to store with the file. Only used with `bucket`. It can be up to 16,384 bytes as JSON and up to 8 levels deep. Keys must be non-empty, can't contain `.`, and can't start with `$`. The SDK sends it as JSON text.
   *
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  data?: Record<string, unknown>;
}

export interface UploadPrivateFileResult {
  /** URI of the uploaded private file, used to create a signed URL. */
  file_uri: string;
}

/**
 * A file stored in a file bucket. The file can be private or public.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface FileItem {
  /** URI of the file. It never changes. */
  file_uri: string;
  /** Name of the bucket the file is in. */
  bucket: string;
  /** File name. */
  name: string;
  /** File size in bytes. */
  size: number;
  /** MIME type of the file, such as `"application/pdf"`. */
  content_type: string;
  /** ISO 8601 timestamp in UTC when the file was uploaded. */
  created_date: string;
  /** ID of the app user who uploaded the file. */
  created_by_id: string;
  /** Your app's own JSON object stored with the file. */
  data: Record<string, unknown>;
  /** Whether the file is `"private"` or `"public"`. A file uploaded with [`UploadPrivateFile()`](#uploadprivatefile) is private until an app editor makes it public. */
  visibility?: "private" | "public";
  /** Public URL of the file. Only set when `visibility` is `"public"`. */
  file_url?: string;
}

/**
 * Parameters for the UpdateFile function.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface UpdateFileParams {
  /** URI of the bucket file to update. It can be a private or a public file. */
  file_uri: string;
  /** Your app's own JSON object to store with the file. It replaces the stored object. The limits are the same as for [`UploadPrivateFile()`](#uploadprivatefile). */
  data: Record<string, unknown>;
}

/**
 * Parameters for the DeleteFile function.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface DeleteFileParams {
  /** URI of the bucket file to delete. It can be a private or a public file. */
  file_uri: string;
}

/**
 * Result of the DeleteFile function.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface DeleteFileResult {
  /** URI of the deleted file. */
  file_uri: string;
  /** Always `true`. */
  deleted: true;
}

/**
 * Parameters for the ListFiles function.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface ListFilesParams {
  /** Name of the bucket to list. */
  bucket: string;
  /** Maximum number of files to return, between `1` and `200`.
   * @default 100
   */
  limit?: number;
  /** The `next_cursor` from a previous page. A cursor works only with the same `bucket`. */
  cursor?: string;
}

/**
 * Result of the ListFiles function.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface ListFilesResult {
  /** Files in the bucket, newest first, private and public. Only public files include a `file_url`. */
  files: FileItem[];
  /** Cursor for the next page of files, or `null` when there are no more. */
  next_cursor: string | null;
}

/**
 * Parameters for the CreateFileSignedUrl function.
 */
export interface CreateFileSignedUrlParams {
  /** URI of the uploaded private file. */
  file_uri: string;
  /** How long the signed URL should be valid for, in seconds. Must be between `60` (1 minute) and `3600` (1 hour).
   * @default 300 (5 minutes)
   */
  expires_in?: number;
}

export interface CreateFileSignedUrlResult {
  /** Temporary signed URL to access the private file. */
  signed_url: string;
}

/**
 * Core package containing built-in Base44 integration functions.
 */
export interface CoreIntegrations {
  /**
   * Generate text or structured JSON data using AI models.
   *
   * @param params - Parameters for the LLM invocation
   * @returns Promise resolving to a string (when no schema provided) or an object (when schema provided).
   *
   * @example
   * ```typescript
   * // Basic prompt
   * const response = await base44.integrations.Core.InvokeLLM({
   *   prompt: "Write a haiku about coding."
   * });
   * ```
   *
   * @example
   * ```typescript
   * // Prompt with internet context
   * const response = await base44.integrations.Core.InvokeLLM({
   *   prompt: "What is the current stock price of Wix and what was the latest major news about it?",
   *   add_context_from_internet: true
   * });
   * ```
   *
   * @example
   * ```typescript
   * // Structured JSON response
   * const response = await base44.integrations.Core.InvokeLLM({
   *   prompt: "Analyze the sentiment of this review: 'The service was slow but the food was amazing.'",
   *   response_json_schema: {
   *     type: "object",
   *     properties: {
   *       sentiment: { type: "string", enum: ["positive", "negative", "mixed"] },
   *       score: { type: "number", description: "Score from 1-10" },
   *       key_points: { type: "array", items: { type: "string" } }
   *     }
   *   }
   * });
   * // Returns object: { sentiment: "mixed", score: 7, key_points: ["slow service", "amazing food"] }
   * ```
   */
  InvokeLLM(params: InvokeLLMParams): Promise<string | object>;

  /**
   * Create AI-generated images from text prompts, optionally guided by reference images.
   *
   * Images are generated as PNG files at approximately 1024px on the shorter side. The
   * exact dimensions vary by aspect ratio.
   *
   * Pass `existing_image_urls` to edit an existing image or to guide the result
   * with reference images. To choose the model, aspect ratio, resolution, or
   * quality, use the [AI Gateway image endpoints](/developers/references/sdk/getting-started/ai-gateway-images)
   * instead.
   *
   * Prompts that violate the AI provider's content policy are refused.
   *
   * @param params - Parameters for image generation
   * @returns Promise resolving to an object containing the URL of the generated PNG image.
   *
   * @example
   * ```typescript
   * // Generate an image from a text prompt
   * const {url} = await base44.integrations.Core.GenerateImage({
   *   prompt: "A serene mountain landscape with a lake in the foreground"
   * });
   * console.log(url); // https://...generated_image.png
   * ```
   *
   * @example
   * ```typescript
   * // Edit an existing image
   * const {url} = await base44.integrations.Core.GenerateImage({
   *   prompt: "Replace the background with a sunset beach",
   *   existing_image_urls: [productPhotoUrl]
   * });
   * ```
   */
  GenerateImage(params: GenerateImageParams): Promise<GenerateImageResult>;

  /**
   * Upload files to public storage and get a URL.
   *
   * @param params - Parameters for file upload
   * @returns Promise resolving to an object containing the uploaded file URL.
   *
   * @example
   * ```typescript
   * // Upload a file in React
   * const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
   *   const file = event.target.files?.[0];
   *   if (!file) return;
   *
   *   const { file_url } = await base44.integrations.Core.UploadFile({ file });
   *   console.log(file_url); // https://...uploaded_file.pdf
   * };
   * ```
   */
  UploadFile(params: UploadFileParams): Promise<UploadFileResult>;

  /**
   * Send an email from your app.
   *
   * You can always email registered users of your app. To email anyone else, the app needs a paid plan and a connected custom domain.
   *
   * @param params - Parameters for sending email. Set at least one of `body`, `html`, or `text`.
   * @returns Promise resolving when the email is sent.
   *
   * @example
   * ```typescript
   * // Send an HTML email with a plain-text version
   * await base44.integrations.Core.SendEmail({
   *   to: "user@example.com",
   *   subject: "Your order has shipped",
   *   html: "<p>Your order <strong>#1234</strong> is on its way.</p>",
   *   text: "Your order #1234 is on its way.",
   * });
   * ```
   *
   * @example
   * ```typescript
   * // Attach a file your app uploaded
   * const { file_url } = await base44.integrations.Core.UploadFile({ file });
   * await base44.integrations.Core.SendEmail({
   *   to: "user@example.com",
   *   subject: "Your invoice",
   *   html: "<p>Your invoice is attached.</p>",
   *   attachments: [{ filename: "invoice.pdf", file_url }],
   * });
   * ```
   */
  SendEmail(params: SendEmailParams): Promise<SendEmailResult>;

  /**
   * Extract structured data from uploaded files based on the specified schema.
   *
   * Start by uploading the file to public storage using the {@linkcode UploadFile | UploadFile()} function. Then, use the `file_url` parameter to extract structured data from the uploaded file.
   *
   * @param params - Parameters for data extraction
   * @returns Promise resolving to the extracted data.
   *
   * @example
   * ```typescript
   * // Extract data from an already uploaded file
   * const result = await base44.integrations.Core.ExtractDataFromUploadedFile({
   *   file_url: "https://example.com/files/invoice.pdf",
   *   json_schema: {
   *     type: "object",
   *     properties: {
   *       invoice_number: { type: "string" },
   *       total_amount: { type: "number" },
   *       date: { type: "string" },
   *       vendor_name: { type: "string" }
   *     }
   *   }
   * });
   * console.log(result); // { invoice_number: "INV-12345", total_amount: 1250.00, ... }
   * ```
   *
   * @example
   * ```typescript
   * // Upload a file and extract data in React
   * const handleFileExtraction = async (event: React.ChangeEvent<HTMLInputElement>) => {
   *   const file = event.target.files?.[0];
   *   if (!file) return;
   *
   *   // First, upload the file
   *   const { file_url } = await base44.integrations.Core.UploadFile({ file });
   *
   *   // Then extract structured data from it
   *   const result = await base44.integrations.Core.ExtractDataFromUploadedFile({
   *     file_url,
   *     json_schema: {
   *       type: "object",
   *       properties: {
   *         summary: {
   *           type: "string",
   *           description: "A brief summary of the file content"
   *         },
   *         keywords: {
   *           type: "array",
   *           items: { type: "string" }
   *         },
   *         document_type: {
   *           type: "string"
   *         }
   *       }
   *     }
   *   });
   *   console.log(result); // { summary: "...", keywords: [...], document_type: "..." }
   * };
   * ```
   */
  ExtractDataFromUploadedFile(
    params: ExtractDataFromUploadedFileParams,
  ): Promise<ExtractDataFromUploadedFileResult>;

  /**
   * Upload files to private storage that requires a signed URL to access.
   *
   * Create a signed URL to access uploaded files using the {@linkcode CreateFileSignedUrl | CreateFileSignedUrl()} function.
   *
   * To store the file in a file bucket, set `bucket`, and optionally `data`. You can then list bucket files with [`ListFiles()`](#listfiles), update them with [`UpdateFile()`](#updatefile), and delete them with [`DeleteFile()`](#deletefile). File buckets are a developer preview and require file buckets to be enabled for the app. Without `bucket`, the call works the same way as before file buckets.
   *
   * @param params - Parameters for private file upload
   * @returns Promise resolving to an object with a `file_uri` used to create a signed URL to access the uploaded file. When you set `bucket`, it rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws).
   * @throws `file_buckets_not_enabled`: File buckets aren't enabled for the app.
   * @throws `file_bucket_access_denied`: The caller can't access the bucket or file.
   * @throws `invalid_inputs`: An input is invalid. The error's `data.error.details.field` names the input.
   * @throws `file_bucket_unavailable`: File storage is temporarily unavailable. Retry the call.
   * @throws `file_record_unavailable`: The file record store is temporarily unavailable. Retry the call.
   *
   * @example
   * ```typescript
   * // Upload a private file
   * const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
   * console.log(file_uri); // "private/user123/document.pdf"
   * ```
   *
   * @example
   * ```typescript
   * // Upload a private file and create a signed URL
   * const handlePrivateUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
   *   const file = event.target.files?.[0];
   *   if (!file) return;
   *
   *   // Upload to private storage
   *   const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
   *
   *   // Create a signed URL that expires in 1 hour (3600 seconds)
   *   const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({
   *     file_uri,
   *     expires_in: 3600
   *   });
   *
   *   console.log(signed_url); // Temporary URL to access the private file
   * };
   * ```
   *
   * @example
   * ```typescript
   * // Upload a file to a file bucket, with your own data
   * const { file_uri } = await base44.integrations.Core.UploadPrivateFile({
   *   file,
   *   bucket: "invoices",
   *   data: { customer_id: "cus_123", status: "unpaid" }
   * });
   * ```
   */
  UploadPrivateFile(
    params: UploadPrivateFileParams,
  ): Promise<UploadPrivateFileResult>;

  /**
   * Generate temporary access links for private files.
   *
   * Start by uploading the file to private storage using the {@linkcode UploadPrivateFile | UploadPrivateFile()} function. Then, use the `file_uri` parameter to create a signed URL to access the uploaded file.
   *
   * For a file in a file bucket, the bucket's rule decides who can create a link. By default, only the user who uploaded the file and the app's editors can. A file stored in an entity record's file field is opened through the record instead. Reading the record with [`get()`](/developers/references/sdk/docs/type-aliases/entities#get), [`list()`](/developers/references/sdk/docs/type-aliases/entities#list), or [`filter()`](/developers/references/sdk/docs/type-aliases/entities#filter) returns short-lived links in `_file_links` for the file fields the current user can see. File buckets are a developer preview.
   *
   * @param params - Parameters for creating signed URL
   * @returns Promise resolving to an object with a temporary `signed_url`.
   *
   * @example
   * ```typescript
   * // Create a signed URL for a private file
   * const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({
   *   file_uri: "private/user123/document.pdf",
   *   expires_in: 1800 // URL expires in 30 minutes
   * });
   * console.log(signed_url); // https://...?signature=...
   * ```
   */
  CreateFileSignedUrl(
    params: CreateFileSignedUrlParams,
  ): Promise<CreateFileSignedUrlResult>;

  /**
   * Replaces the data stored with a bucket file.
   *
   * The new `data` object replaces the stored one. The file's contents, bucket, visibility, and `file_uri` don't change. It works on private and public files. For a public file, the result also includes `file_url`.
   *
   * File buckets are a developer preview and require file buckets to be enabled for the app.
   *
   * @alpha
   * @param params - Parameters for updating the file
   * @returns Promise resolving to the updated file. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-2).
   * @throws `file_buckets_not_enabled`: File buckets aren't enabled for the app.
   * @throws `file_bucket_access_denied`: The caller can't access the bucket or file.
   * @throws `not_a_bucket_file`: The file isn't in a file bucket.
   * @throws `file_not_found`: No file has this `file_uri`.
   * @throws `invalid_inputs`: An input is invalid. The error's `data.error.details.field` names the input.
   * @throws `file_bucket_unavailable`: File storage is temporarily unavailable. Retry the call.
   * @throws `file_record_unavailable`: The file record store is temporarily unavailable. Retry the call.
   *
   * @example
   * ```typescript
   * // Replace a file's data
   * const updated = await base44.integrations.Core.UpdateFile({
   *   file_uri,
   *   data: { customer_id: "cus_123", status: "paid" }
   * });
   * console.log(updated.data.status); // "paid"
   * ```
   */
  UpdateFile(
    params: UpdateFileParams,
  ): Promise<FileItem>;

  /**
   * Deletes a bucket file.
   *
   * It works on private and public files.
   *
   * File buckets are a developer preview and require file buckets to be enabled for the app.
   *
   * @alpha
   * @param params - Parameters for deleting the file
   * @returns Promise resolving to the deleted file's `file_uri` and `deleted: true`. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-3).
   * @throws `file_buckets_not_enabled`: File buckets aren't enabled for the app.
   * @throws `file_bucket_access_denied`: The caller can't access the bucket or file.
   * @throws `not_a_bucket_file`: The file isn't in a file bucket.
   * @throws `file_not_found`: No file has this `file_uri`.
   * @throws `invalid_inputs`: An input is invalid. The error's `data.error.details.field` names the input.
   * @throws `file_bucket_unavailable`: File storage is temporarily unavailable. Retry the call.
   * @throws `file_record_unavailable`: The file record store is temporarily unavailable. Retry the call.
   *
   * @example
   * ```typescript
   * // Delete a bucket file
   * const { deleted } = await base44.integrations.Core.DeleteFile({ file_uri });
   * ```
   */
  DeleteFile(
    params: DeleteFileParams,
  ): Promise<DeleteFileResult>;

  /**
   * Lists the files in a file bucket.
   *
   * Files are sorted newest first. To get the next page, call again with `cursor` set to `next_cursor`. A cursor works only with the same `bucket`.
   *
   * The result includes private and public files. Each file has a `visibility`, and a public file also has a `file_url`. To read a private file, create a link with {@linkcode CreateFileSignedUrl | CreateFileSignedUrl()}.
   *
   * File buckets are a developer preview and require file buckets to be enabled for the app.
   *
   * @alpha
   * @param params - Parameters for listing files
   * @returns Promise resolving to a page of files and a cursor for the next page. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-4).
   * @throws `file_buckets_not_enabled`: File buckets aren't enabled for the app.
   * @throws `file_bucket_access_denied`: The caller can't access the bucket or file.
   * @throws `invalid_inputs`: An input is invalid. The error's `data.error.details.field` names the input.
   * @throws `invalid_cursor`: The cursor isn't valid, or it came from a call with a different `bucket`.
   * @throws `file_bucket_unavailable`: File storage is temporarily unavailable. Retry the call.
   * @throws `file_record_unavailable`: The file record store is temporarily unavailable. Retry the call.
   *
   * @example
   * ```typescript
   * // List a bucket and get a link for the newest file
   * const { files } = await base44.integrations.Core.ListFiles({
   *   bucket: "invoices",
   *   limit: 50
   * });
   *
   * if (files.length > 0) {
   *   const newest = files[0];
   *   // A public file has a file_url. A private file needs a signed URL.
   *   const url = newest.file_url
   *     ?? (await base44.integrations.Core.CreateFileSignedUrl({
   *       file_uri: newest.file_uri
   *     })).signed_url;
   * }
   * ```
   *
   * @example
   * ```typescript
   * // Get every file in a bucket
   * const allFiles = [];
   * let cursor: string | undefined;
   * do {
   *   const page = await base44.integrations.Core.ListFiles({
   *     bucket: "invoices",
   *     cursor
   *   });
   *   allFiles.push(...page.files);
   *   cursor = page.next_cursor ?? undefined;
   * } while (cursor);
   * ```
   */
  ListFiles(
    params: ListFilesParams,
  ): Promise<ListFilesResult>;
}

/**
 * Integrations module for calling integration methods.
 *
 * This module provides access to integration methods for interacting with external services. Unlike the connectors module that gives you raw OAuth tokens, integrations provide pre-built functions that Base44 executes on your behalf.
 *
 * ## Integration Types
 *
 * There are two types of integrations:
 *
 * - **Built-in integrations** (`Core`): Pre-built functions provided by Base44 for common tasks such as AI-powered text generation, image creation, file uploads, and email. Access core integration methods using:
 *   ```
 *   base44.integrations.Core.FunctionName(params)
 *   ```
 *
 * - **Custom workspace integrations** (`custom`): Pre-configured external APIs set up by workspace administrators. Workspace integration calls are proxied through Base44's backend, so credentials are never exposed to the frontend. Access custom workspace integration methods using:
 *   ```
 *   base44.integrations.custom.call(slug, operationId, params)
 *   ```
 *
 *   <Info>To call a custom workspace integration, it must be pre-configured by a workspace administrator who imports an OpenAPI specification. Learn more about [custom workspace integrations](/documentation/integrations/managing-workspace-integrations).</Info>
 *
 * ## Authentication Modes
 *
 * This module is available to use with a client in all authentication modes:
 *
 * - **Anonymous or User authentication** (`base44.integrations`): Integration methods are invoked with the current user's permissions. Anonymous users invoke methods without authentication, while authenticated users invoke methods with their authentication context.
 * - **Service role authentication** (`base44.asServiceRole.integrations`): Integration methods are invoked with the service role for backend code that needs elevated permissions.
 */
export type IntegrationsModule = {
  /**
   * Core package containing built-in Base44 integration functions.
   *
   * @example
   * ```typescript
   * const response = await base44.integrations.Core.InvokeLLM({
   *   prompt: 'Explain quantum computing',
   *   model: 'gpt_5'
   * });
   * ```
   */
  Core: CoreIntegrations;

  /**
   * Workspace integrations module for calling pre-configured external APIs.
   *
   * @example
   * ```typescript
   * const result = await base44.integrations.custom.call(
   *   'github',
   *   'get:/repos/{owner}/{repo}',
   *   { pathParams: { owner: 'myorg', repo: 'myrepo' } }
   * );
   * ```
   */
  custom: CustomIntegrationsModule;
} & {
  /**
   * Access to additional integration packages.
   *
   * Allows accessing integration packages as properties. This enables both `Core` and `custom` packages,
   * as well as any future integration packages that may be added.
   *
   * @example **Use Core integrations**
   * ```typescript
   * const response = await base44.integrations.Core.InvokeLLM({
   *   prompt: 'Explain quantum computing',
   *   model: 'gpt_5'
   * });
   * ```
   *
   * @example **Use custom integrations**
   * ```typescript
   * const result = await base44.integrations.custom.call(
   *   'github',
   *   'get:/repos/{owner}/{repo}',
   *   { pathParams: { owner: 'myorg', repo: 'myrepo' } }
   * );
   * ```
   */
  [packageName: string]: IntegrationPackage;
};
