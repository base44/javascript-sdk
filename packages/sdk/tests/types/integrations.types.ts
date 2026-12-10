import type { Base44Client, FileRules } from "../../src/index.js";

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
  // Without bucket, UploadPrivateFile is unchanged.
  const plain = await base44.integrations.Core.UploadPrivateFile({ file });
  const uri: string = plain.file_uri;

  await base44.integrations.Core.UploadPrivateFile({
    file,
    bucket: "invoices",
    data: { customer_id: "cus_123", nested: { paid: false } },
  });

  const privateInFolder = await base44.integrations.Core.UploadPrivateFile({
    file,
    bucket: "invoices",
    folder: "2026/march",
  });
  const privateFolder: string | null | undefined = privateInFolder.folder;

  // Without bucket or folder, UploadFile is unchanged.
  const publicPlain = await base44.integrations.Core.UploadFile({ file });
  const publicUrl0: string = publicPlain.file_url;
  const publicBucket = await base44.integrations.Core.UploadFile({
    file,
    bucket: "product-images",
    folder: "shoes",
    data: { sku: "SKU-1" },
  });
  const publicUri: string | undefined = publicBucket.file_uri;
  const publicFolder: string | null | undefined = publicBucket.folder;

  const item = await base44.integrations.Core.UpdateFile({ file_uri: uri, data: { status: "paid" } });
  await base44.integrations.Core.UpdateFile({
    file_uri: uri,
    data: {},
    bucket: "invoices",
    folder: "2026/march",
  });
  const itemFolder: string | null = item.folder;
  const itemVisibility: "private" | "public" = item.visibility;
  const itemBucket: string = item.bucket;
  // rls: an object sets the file's rules, null clears them, and data can be omitted.
  await base44.asServiceRole.integrations.Core.UpdateFile({
    file_uri: uri,
    rls: { read: { created_by_id: "{{user.id}}" } },
  });
  await base44.asServiceRole.integrations.Core.UpdateFile({ file_uri: uri, rls: null });
  await base44.asServiceRole.integrations.Core.UploadPrivateFile({ file, rls: { delete: false, read: true } });
  await base44.asServiceRole.integrations.Core.UploadFile({ file, bucket: "b", rls: { update: {} } });
  const itemRls: FileRules | null | undefined = item.rls;
  const size: number = item.size;
  const itemData: Record<string, unknown> = item.data;

  const deleted = await base44.integrations.Core.DeleteFile({ file_uri: uri });
  const yes: true = deleted.deleted;

  const page = await base44.integrations.Core.ListFiles({
    bucket: "invoices",
    limit: 50,
    cursor: "c1",
    folder: "2026/march",
  });
  const next: string | null = page.next_cursor;
  const firstUri: string | undefined = page.files[0]?.file_uri;
  const visibility: "private" | "public" | undefined = page.files[0]?.visibility;
  const publicUrl: string | undefined = item.file_url;

  // @ts-expect-error bucket is required to list files
  await base44.integrations.Core.ListFiles({ limit: 10 });

  return [
    size, itemData, itemBucket, yes, next, firstUri, visibility, publicUrl,
    privateFolder, publicUrl0, publicUri, publicFolder, itemFolder, itemVisibility, itemRls,
  ];
}
void fileBuckets;
