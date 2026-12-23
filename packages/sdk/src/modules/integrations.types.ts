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
   * Options: `"gemini_3_8_flash"`, `"gpt_6_luna"`, `"claude-sonnet-5"`, `"claude_opus_5_5"`, `"gpt_6_sol"`, `"gpt_6_astra"`, `"claude_fable_5_1"`, `"glm_5_2"`, `"claude_fable_5_2"`, `"gpt_6_2_sol"`, `"gpt_6_2_astra"`, `"gpt_6_3_astra"`, `"claude_opus_5_6"`, `"claude_sonnet_5_6"`, `"claude_sonnet_5_5"`, `"claude_haiku_5_5"`, `"gemini_4_carbon"`, `"gemini_4_neon"`, `"gemini_4_helium"`, `"gpt_6_1_terra"`, `"base1"`, `"glm_5_3"`, `"glm_5_3_flash"`, `"deepseek_v4_1_flash"`
   */
  model?: 'gemini_3_8_flash' | 'gpt_6_luna' | 'claude-sonnet-5' | 'claude_opus_5_5' | 'gpt_6_sol' | 'gpt_6_astra' | 'claude_fable_5_1' | 'glm_5_2' | 'claude_fable_5_2' | 'gpt_6_2_sol' | 'gpt_6_2_astra' | 'gpt_6_3_astra' | 'claude_opus_5_6' | 'claude_sonnet_5_6' | 'claude_sonnet_5_5' | 'claude_haiku_5_5' | 'gemini_4_carbon' | 'gemini_4_neon' | 'gemini_4_helium' | 'gpt_6_1_terra' | 'base1' | 'glm_5_3' | 'glm_5_3_flash' | 'deepseek_v4_1_flash' | 'gemini_3_1_pro' | 'gpt_5_4' | 'claude_sonnet_4_6' | 'claude_opus_4_6' | 'claude_opus_4_7' | 'claude_opus_4_8' | 'claude_opus_5' | 'gpt_5_6_terra' | 'gpt_5_6_sol' | 'gpt_5_6_luna';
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

/** Parameters for public file uploads. */
export interface UploadFileParams {
  /** The file to upload. */
  file: File;
  /**
   * Bucket name with 1 to 100 letters, digits, or underscores. Omit this field to use the default bucket.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  bucket?: string;
  /**
   * JSON metadata for the file, up to 16,384 bytes and 8 levels deep. Bucket rules can use top-level keys.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  data?: Record<string, unknown>;
}

/** Result of a public file upload. */
export interface UploadFileResult {
  /** Public URL. Anyone with this URL can open the file. */
  file_url: string;
  /**
   * Stable ID to store in a record's file field. Absent for guest uploads and when file buckets are disabled.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  file_id?: string;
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

/** Parameters for private file uploads. */
export interface UploadPrivateFileParams {
  /** The file to upload. */
  file: File;
  /**
   * Bucket name with 1 to 100 letters, digits, or underscores. Omit this field to use the default bucket.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  bucket?: string;
  /**
   * JSON metadata for the file, up to 16,384 bytes and 8 levels deep. Bucket rules can use top-level keys.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  data?: Record<string, unknown>;
}

/** Result of a private file upload. */
export interface UploadPrivateFileResult {
  /** Storage URI to pass to [`CreateFileSignedUrl()`](#createfilesignedurl). */
  file_uri: string;
  /**
   * Stable ID to store in a record's file field. Absent for guest uploads and when file buckets are disabled.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  file_id?: string;
}

/**
 * A file returned by [`ListFiles()`](#listfiles).
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface FileItem {
  /** Stable ID for file operations and record attachments. */
  file_id: string;
  /** Current storage URI. Changing visibility can change this URI. */
  file_uri: string;
  /** Name of the file's bucket. */
  bucket: string;
  /** File name. */
  name: string;
  /** File size in bytes. */
  size: number;
  /** MIME type of the file, such as `"application/pdf"`. */
  content_type: string;
  /** ISO 8601 timestamp in UTC when the file was uploaded. */
  created_date: string;
  /** App user ID of the uploader, or `null` if the upload has no associated user. */
  created_by_id: string | null;
  /** JSON metadata stored with the file. */
  data: Record<string, unknown>;
  /** Current visibility of the file. */
  visibility: "private" | "public";
  /** Folder label, or `null` if the file has no folder. */
  folder: string | null;
  /** Public URL of the file. Only set when `visibility` is `"public"`. */
  file_url?: string;
}

/**
 * Parameters for replacing a file's metadata.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface UpdateFileParams {
  /** Stable ID returned by an upload or [`ListFiles()`](#listfiles). */
  file_id: string;
  /** Replacement metadata, up to 16,384 bytes and 8 levels deep. Pass `{}` to clear it. */
  data: Record<string, unknown>;
}

/**
 * Confirmation of a metadata update.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface UpdateFileResult {
  /** Stable ID of the updated file. */
  file_id: string;
  /** Confirms that the metadata was replaced. */
  updated: true;
}

/**
 * Parameters for deleting a file.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface DeleteFileParams {
  /** Stable ID returned by an upload or [`ListFiles()`](#listfiles). */
  file_id: string;
}

/**
 * Confirmation of a file deletion.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface DeleteFileResult {
  /** Stable ID of the deleted file. */
  file_id: string;
  /** Confirms that the file was deleted. */
  deleted: true;
}

/**
 * Parameters for listing files in a bucket.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface ListFilesParams {
  /** Name of the bucket to list. */
  bucket: string;
  /**
   * Maximum number of files to return, between `1` and `200`.
   * @default 100
   */
  limit?: number;
  /** Cursor for the same bucket, account, and current user, returned as `next_cursor` on the previous page. */
  cursor?: string;
}

/**
 * One page of files in a bucket.
 *
 * @alpha Developer preview. Requires file buckets to be enabled for the app.
 */
export interface ListFilesResult {
  /** Files the current user can read, newest first. */
  files: FileItem[];
  /** Cursor for the next page, or `null` when there are no more files. */
  next_cursor: string | null;
}

/** Parameters for signing a private file. Supply at least one of `file_uri` and `file_id`. */
export interface CreateFileSignedUrlParams {
  /** URI of the uploaded private file. */
  file_uri?: string;
  /**
   * Stable ID of the private file. Takes precedence over `file_uri` when file buckets are enabled.
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   */
  file_id?: string;
  /** Link lifetime in seconds. Accepts 60 to 3,600. Defaults to 300. */
  expires_in?: number;
}

export interface CreateFileSignedUrlResult {
  /** Temporary signed URL to access the private file. */
  signed_url: string;
}

/**
 * Parameters for the SetFilesVisibility function.
 */
export interface SetFilesVisibilityParams {
  /** URLs of the app's public files to change, as [`UploadFile()`](#uploadfile) returned them. Send between `1` and `20` URLs. */
  file_urls: string[];
  /** The visibility to set. Only `'private'` is supported. */
  visibility: "private";
}

/**
 * The outcome for one file sent to SetFilesVisibility.
 */
export interface SetFilesVisibilityFileResult {
  /** The URL you sent for this file. */
  file_url: string;
  /** URI of the file in private storage, used to create a signed URL with [`CreateFileSignedUrl()`](#createfilesignedurl). `null` when the file couldn't be moved. */
  file_uri: string | null;
  /** Why the file couldn't be moved, or `null` when it was. */
  error: SetFilesVisibilityError | null;
}

/**
 * Why SetFilesVisibility couldn't move a file.
 */
export interface SetFilesVisibilityError {
  /**
   * What went wrong:
   *
   * - `unsupported_file`: The URL isn't a public file that this app stores with Base44.
   * - `file_too_large`: The file is over 40 MB, so it can't be moved. Upload it again with [`UploadPrivateFile()`](#uploadprivatefile) instead.
   * - `move_failed`: File storage couldn't move the file. Send the same URL again.
   */
  code: "unsupported_file" | "file_too_large" | "move_failed";
  /** A readable explanation of the error. Branch on `code`, not on this text. */
  message: string;
}

export interface SetFilesVisibilityResult {
  /** One result per URL you sent, in the same order. */
  results: SetFilesVisibilityFileResult[];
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
   * Uploads a public file using the same parameters as {@linkcode UploadPublicFile | UploadPublicFile()}.
   *
   * @param params - File and optional bucket and metadata.
   * @returns Promise resolving to the public URL and an optional file ID.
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
   * Uploads a public file and returns its URL.
   *
   * Anyone with the URL can open the file, even if the bucket's rules restrict listing.
   * With file buckets enabled, pass a bucket name and optional metadata to organize uploads.
   *
   * @param params - File and optional bucket and metadata.
   * @returns Promise resolving to the public URL and an optional file ID. The SDK reports errors with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling). See [Throws](#throws).
   * @throws `invalid_inputs`: The bucket name or metadata is invalid.
   * @throws `file_bucket_access_denied`: The bucket doesn't allow the upload.
   * @throws `file_bucket_unavailable`: The bucket rules couldn't be loaded.
   * @throws `file_record_unavailable`: The file record couldn't be saved.
   *
   * @example
   * ```typescript
   * // Store a public product photo in a bucket
   * const photo = await base44.integrations.Core.UploadPublicFile({
   *   file,
   *   bucket: "Products",
   *   data: { sku: "SKU-1" },
   * });
   * ```
   */
  UploadPublicFile(params: UploadFileParams): Promise<UploadFileResult>;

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
   * Uploads a file to private storage.
   *
   * With file buckets enabled, pass a bucket name and optional metadata.
   * The bucket's rules control direct file access and can check metadata such as `data.team`.
   * Validate user-supplied metadata in the bucket's create and update rules.
   *
   * Store the stable `file_id` in a record's file field when available. The ID survives visibility changes.
   * Readers of that field can open the file through the record's `_file_links`.
   * For direct access, pass the file ID or storage URI to {@linkcode CreateFileSignedUrl | CreateFileSignedUrl()}.
   *
   * @param params - File and optional bucket and metadata.
   * @returns Promise resolving to the private storage URI and an optional file ID. The SDK reports errors with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling). See [Throws](#throws-2).
   * @throws `invalid_inputs`: The bucket name or metadata is invalid.
   * @throws `file_bucket_access_denied`: The bucket doesn't allow the upload.
   * @throws `file_bucket_unavailable`: The bucket rules couldn't be loaded.
   * @throws `file_record_unavailable`: The file record couldn't be saved.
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
   * // Attach a receipt to an expense
   * const upload = await base44.integrations.Core.UploadPrivateFile({
   *   file,
   *   bucket: "Receipts",
   *   data: { category: "travel" },
   * });
   * await base44.entities.Expense.update(expenseId, {
   *   receipt: upload.file_id ?? upload.file_uri,
   * });
   * ```
   */
  UploadPrivateFile(
    params: UploadPrivateFileParams,
  ): Promise<UploadPrivateFileResult>;

  /**
   * Creates a temporary access link for a private file.
   *
   * Pass the result of {@linkcode UploadPrivateFile | UploadPrivateFile()} directly, or supply a
   * `file_uri` or `file_id` from {@linkcode ListFiles | ListFiles()}.
   * With file buckets enabled (developer preview), the server uses `file_id` whenever present
   * and checks the bucket's read rule. A failed ID lookup or permission check never retries
   * with the URI. With file buckets disabled, the server uses `file_uri` and ignores the ID.
   * To open a file through a record, use the link in `_file_links.fields` returned by
   * [`get()`](/developers/references/sdk/docs/type-aliases/entities#get).
   *
   * @param params - A file URI, a file ID, or both. Optionally set `expires_in` to 60 through 3,600 seconds. Defaults to 300 seconds.
   * @returns Promise resolving to the temporary signed URL. The SDK reports errors with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling). See [Throws](#throws-3).
   * @throws `file_buckets_not_enabled`: Only an ID was supplied and the app requires a file URI.
   * @throws `private_file_check_unavailable`: The server couldn't verify access to the private file.
   * @throws `invalid_inputs`: The file ID is invalid or refers to a public file.
   * @throws `file_not_found`: The file ID doesn't exist in this app or account.
   * @throws `file_bucket_access_denied`: The bucket doesn't allow the current user to read this file.
   * @throws `file_record_unavailable`: The file record couldn't be accessed.
   * @throws `file_bucket_unavailable`: The bucket rules couldn't be loaded.
   * @throws `storage_unavailable`: The file couldn't be signed right now.
   *
   * @example
   * ```typescript
   * // Sign the result of a private upload
   * const upload = await base44.integrations.Core.UploadPrivateFile({ file });
   * const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl(upload);
   * ```
   *
   * @example
   * ```typescript
   * // Sign a private file by ID with file buckets enabled
   * const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({
   *   file_id: "6b280d6c454c3030b44780bf",
   * });
   * ```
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
   * Replaces a file's metadata. The bucket's update rule must allow both the old and new metadata.
   *
   * Pass the entire object to keep existing keys. Pass `{}` to clear all metadata.
   * The file ID, contents, bucket, and visibility stay the same.
   *
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   * @param params - File ID and replacement metadata.
   * @returns Promise resolving to the file ID and `updated: true`. The SDK reports errors with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling). See [Throws](#throws-4).
   * @throws `file_buckets_not_enabled`: File buckets are disabled for this app.
   * @throws `file_bucket_access_denied`: The bucket doesn't allow the operation.
   * @throws `file_not_found`: The file doesn't exist in this app or account.
   * @throws `file_bucket_unavailable`: The bucket rules couldn't be loaded.
   * @throws `file_record_unavailable`: The file record couldn't be accessed.
   * @throws `invalid_inputs`: The file ID or metadata is invalid.
   * @throws `file_changed`: The file changed during the update. Refresh it and try again.
   *
   * @example
   * ```typescript
   * // Keep the current metadata and mark a receipt as paid
   * const core = base44.integrations.Core;
   * const { files } = await core.ListFiles({ bucket: "Receipts", limit: 1 });
   * const receipt = files[0];
   * if (receipt) {
   *   await core.UpdateFile({
   *     file_id: receipt.file_id,
   *     data: { ...receipt.data, paid: true },
   *   });
   * }
   * ```
   */
  UpdateFile(params: UpdateFileParams): Promise<UpdateFileResult>;

  /**
   * Permanently deletes a file and its stored metadata.
   *
   * This call leaves any references in entity records and user profiles untouched.
   * Remove those references first to avoid broken attachments.
   *
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   * @param params - ID of the file to delete.
   * @returns Promise resolving to the file ID and `deleted: true`. The SDK reports errors with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling). See [Throws](#throws-5).
   * @throws `file_buckets_not_enabled`: File buckets are disabled for this app.
   * @throws `file_bucket_access_denied`: The bucket doesn't allow the operation.
   * @throws `file_not_found`: The file doesn't exist in this app or account.
   * @throws `file_bucket_unavailable`: The bucket rules couldn't be loaded.
   * @throws `file_record_unavailable`: The file record couldn't be accessed.
   * @throws `invalid_inputs`: The file ID is invalid.
   * @throws `file_switch_in_progress`: The file changed during deletion. Refresh it and try again.
   * @throws `file_storage_step_failed`: Storage couldn't delete the file.
   *
   * @example
   * ```typescript
   * // Delete a file by its stable ID
   * const { deleted } = await base44.integrations.Core.DeleteFile({ file_id: fileId });
   * ```
   */
  DeleteFile(params: DeleteFileParams): Promise<DeleteFileResult>;

  /**
   * Lists files the current user can read in a named bucket, newest first.
   *
   * Use `file_id` for attachments, metadata updates, and deletions. To open a file, use
   * `file_url` for public files or pass `file_id` to {@linkcode CreateFileSignedUrl | CreateFileSignedUrl()} for private files.
   *
   * @alpha Developer preview. Requires file buckets to be enabled for the app.
   * @param params - Bucket name and optional pagination settings.
   * @returns Promise resolving to files and a cursor for the next page. The SDK reports errors with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling). See [Throws](#throws-6).
   * @throws `file_buckets_not_enabled`: File buckets are disabled for this app.
   * @throws `invalid_inputs`: The bucket name is invalid.
   * @throws `invalid_cursor`: The cursor is invalid or belongs to another request.
   * @throws `file_bucket_unavailable`: The bucket rules couldn't be loaded.
   * @throws `file_record_unavailable`: The file records couldn't be listed.
   *
   * @example
   * ```typescript
   * // Read every page of receipts
   * let cursor: string | undefined;
   * do {
   *   const page = await base44.integrations.Core.ListFiles({
   *     bucket: "Receipts",
   *     limit: 50,
   *     cursor,
   *   });
   *   for (const file of page.files) {
   *     console.log(file.file_id, file.name);
   *   }
   *   cursor = page.next_cursor ?? undefined;
   * } while (cursor);
   * ```
   */
  ListFiles(params: ListFilesParams): Promise<ListFilesResult>;

  /**
   * Makes up to 20 of the app's public files private in one call.
   *
   * Use this when your app stored files with {@linkcode UploadFile | UploadFile()} that should not be public, such as documents your app users uploaded. Each file moves to private storage and its public copy is deleted, so its old URL stops working. Use the `file_uri` returned for each file with {@linkcode CreateFileSignedUrl | CreateFileSignedUrl()} to give access to it. Records that still hold the old URL aren't updated, so save the new `file_uri` in their place.
   *
   * Each file gets its own result. A file that can't be moved doesn't stop the others, and its result has an `error` instead of a `file_uri`. Calling again with a URL that was already moved is safe.
   *
   * Requires service role authentication. Call it on `base44.asServiceRole.integrations.Core` from a backend function.
   *
   * @param params - Parameters for changing the files' visibility.
   * @returns Promise resolving to an object with one result per file, in the order you sent them. Rejects with a [`Base44Error`](/developers/references/sdk/getting-started/work-with-sdk#error-handling) whose `code` is one of the values under [Throws](#throws-7).
   * @throws `service_role_required`: The client isn't using service role authentication.
   * @throws `qa_not_checked`: The call came from a Tester QA check, which doesn't make files private.
   *
   * @example
   * ```typescript
   * // Make public uploads private and save their new URIs
   * const { results } = await base44.asServiceRole.integrations.Core.SetFilesVisibility({
   *   file_urls: documents.map((doc) => doc.file_url),
   *   visibility: "private",
   * });
   *
   * for (const [i, result] of results.entries()) {
   *   if (result.error) {
   *     console.error(`Couldn't move ${result.file_url}: ${result.error.message}`);
   *     continue;
   *   }
   *   await base44.asServiceRole.entities.Document.update(documents[i].id, {
   *     file_url: null,
   *     file_uri: result.file_uri,
   *   });
   * }
   * ```
   */
  SetFilesVisibility(
    params: SetFilesVisibilityParams,
  ): Promise<SetFilesVisibilityResult>;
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
 * - **Custom integrations** (`custom`): Pre-configured external APIs set up by workspace owners and admins. Custom integration calls are proxied through Base44's backend, so credentials are never exposed to the frontend. Access custom integration methods using:
 *   ```
 *   base44.integrations.custom.call(slug, operationId, params)
 *   ```
 *
 *   <Info>To call a custom integration, it must be pre-configured by a workspace owner or admin who imports an OpenAPI specification. Learn more about [custom integrations](/documentation/integrations/using-custom-integrations).</Info>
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
   * Custom integrations module for calling pre-configured external APIs.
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
