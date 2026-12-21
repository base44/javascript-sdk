import type { Base44Client } from "../../src/index.js";

declare const base44: Base44Client;

// Existing body-only callers keep compiling.
base44.integrations.Core.SendEmail({
  to: "user@example.com",
  subject: "Hello",
  body: "<p>Hello</p>",
  from_name: "My App",
});

// html and text each work alone, and together they send both versions.
base44.integrations.Core.SendEmail({ to: "user@example.com", subject: "Hello", text: "Hello" });
base44.integrations.Core.SendEmail({
  to: "user@example.com",
  subject: "Hello",
  html: "<p>Hello</p>",
  text: "Hello",
});

// An attachment is either an uploaded file or inline base64 content.
base44.integrations.Core.SendEmail({
  to: "user@example.com",
  subject: "Invoice",
  html: "<p>See attached.</p>",
  attachments: [
    { filename: "logo.png", file_url: "https://example.com/logo.png" },
    { filename: "invoice.pdf", content: "JVBERi0x" },
  ],
});

// File bucket calls (developer preview).
async function fileBuckets(file: File) {
  const core = base44.integrations.Core;
  const legacyUrl: string = (await core.UploadFile({ file })).file_url;
  const legacyUri: string = (await core.UploadPrivateFile({ file })).file_uri;
  const bucket = "Receipts";
  const data = { category: "travel", nested: { paid: false } };
  const privateFile = await core.UploadPrivateFile({ file, bucket, data });
  const publicFile = await core.UploadPublicFile({ file, bucket, data });
  const alias = await core.UploadFile({ file, bucket, data });
  const url: string = publicFile.file_url;
  const uri: string = privateFile.file_uri;
  const ids: (string | undefined)[] = [privateFile.file_id, publicFile.file_id, alias.file_id];
  // @ts-expect-error Guest uploads can omit the ID.
  const requiredId: string = privateFile.file_id;
  // @ts-expect-error Public uploads return a URL, not a storage URI.
  void alias.file_uri;
  // @ts-expect-error The Core upload API has no folder parameter.
  await core.UploadPrivateFile({ file, bucket, folder: "2026" });

  const legacyLink: string = (await core.CreateFileSignedUrl({ file_uri: legacyUri })).signed_url;
  if (privateFile.file_id) {
    const file_id = privateFile.file_id;
    const link: string = (await core.CreateFileSignedUrl({ file_id, expires_in: 600 })).signed_url;
    const ambiguous = { file_id, file_uri: uri };
    // @ts-expect-error Signing takes exactly one file identifier, even when passed a variable.
    await core.CreateFileSignedUrl(ambiguous);
    void link;
  }
  // @ts-expect-error Signing requires a storage URI or file ID.
  await core.CreateFileSignedUrl({ expires_in: 600 });

  const page = await core.ListFiles({ bucket, limit: 50, cursor: "c1" });
  const next: string | null = page.next_cursor;
  for (const item of page.files) {
    const id: string = item.file_id;
    const creator: string | null = item.created_by_id;
    const folder: string | null = item.folder;
    const visibility: "private" | "public" = item.visibility;
    const publicUrl: string | undefined = item.file_url;
    const updated = await core.UpdateFile({ file_id: id, data });
    const updateResult: { file_id: string; updated: true } = updated;
    // @ts-expect-error Updates return a confirmation, not the file metadata.
    void updated.data;
    const deleted = await core.DeleteFile({ file_id: id });
    const deleteResult: { file_id: string; deleted: true } = deleted;
    void [creator, folder, visibility, publicUrl, updateResult, deleteResult];
  }

  // @ts-expect-error A bucket is required.
  await core.ListFiles({ limit: 10 });
  // @ts-expect-error Core lists a bucket without a folder filter.
  await core.ListFiles({ bucket, folder: "2026" });
  // @ts-expect-error UpdateFile requires data.
  await core.UpdateFile({ file_id: "abc" });
  // @ts-expect-error A storage URI cannot identify a file for an update.
  await core.UpdateFile({ file_uri: uri, data });
  // @ts-expect-error A storage URI cannot identify a file for deletion.
  await core.DeleteFile({ file_uri: uri });
  return [legacyUrl, legacyUri, legacyLink, url, ids, next, requiredId];
}
void fileBuckets;
