import type {
  Base44Client,
  EntityFileLinks,
  EntityHandler,
  EntityPage,
  EntityReadExtraFields,
} from "../../src/index.js";

declare const base44: Base44Client;

interface Invoice {
  id: string;
  title: string;
  pdf: string;
  status: "paid" | "unpaid";
}

declare const invoices: EntityHandler<Invoice>;

async function fileLinksOnGet() {
  // A record read by ID keeps the user's own fields and can carry _file_links.
  const invoice = await invoices.get("invoice-123");
  const title: string = invoice.title;
  const links: EntityFileLinks | undefined = invoice._file_links;
  const expires: string | undefined = invoice._file_links?.expires_at;
  const link: string | (string | null)[] | undefined = invoice._file_links?.fields.pdf;

  const metadata = invoice._file_links?.metadata?.[invoice.pdf];
  const name: string | undefined = metadata?.name;
  const mime: string | undefined = metadata?.content_type;
  // @ts-expect-error Uploader information isn't part of record attachment metadata.
  void metadata?.created_by_id;
  const legacy: EntityFileLinks = { fields: {}, expires_at: "2026-12-21T10:00:00Z" };

  // A user-typed variable still accepts the result.
  const typed: Invoice = await invoices.get("invoice-123");

  // Untyped handlers stay untyped.
  const anyRecord = await base44.entities.Anything.get("x");
  const anything: number = anyRecord.whatever;

  return [title, links, expires, link, name, mime, legacy, typed, anything];
}
void fileLinksOnGet;

async function fileLinksOnLists() {
  // Cursor list: each record keeps its fields and can carry _file_links.
  const page = await invoices.list({ limit: 20 });
  const first = page.items[0];
  const pageTitle: string = first.title;
  const pageLinks: EntityFileLinks | undefined = first._file_links;

  // Cursor filter.
  const filtered = await invoices.filter({ status: "paid" }, { limit: 20 });
  const filteredLink: string | (string | null)[] | undefined = filtered.items[0]._file_links?.fields.pdf;

  // Skip-style list and filter return arrays of records that can carry _file_links.
  const arr = await invoices.list("-title", 10);
  const arrLinks: EntityFileLinks | undefined = arr[0]._file_links;
  const farr = await invoices.filter({ title: "a" });
  const farrExpires: string | undefined = farr[0]._file_links?.expires_at;

  // Selected fields still narrow the record, and _file_links stays available.
  const picked = await invoices.list({ fields: ["title"], limit: 5 });
  const pickedTitle: string = picked.items[0].title;
  const pickedLinks: EntityFileLinks | undefined = picked.items[0]._file_links;
  // @ts-expect-error unselected fields are not on the record
  void picked.items[0].status;
  const pickedArr = await invoices.filter({ status: "paid" }, "-title", 10, 0, ["title"]);
  // @ts-expect-error unselected fields are not on the record
  void pickedArr[0].pdf;

  // User-typed variables still accept the results.
  const typedPage: EntityPage<Invoice> = await invoices.list({ limit: 20 });
  const typedArr: Invoice[] = await invoices.filter({ status: "paid" });
  const typedPicked: Pick<Invoice, "title">[] = await invoices.list("-title", 10, 0, ["title"]);
  const typedExtra: (Invoice & EntityReadExtraFields)[] = await invoices.list();

  // Distinct values are not records and carry no _file_links.
  const distinct = await invoices.list({ distinct: "status" });
  const status: "paid" | "unpaid" = distinct.items[0];
  // @ts-expect-error distinct values have no _file_links
  void distinct.items[0]._file_links;

  // Untyped handlers stay untyped.
  const anyPage = await base44.entities.Anything.list({ limit: 1 });
  const anyField: number = anyPage.items[0].whatever;
  const anyArr = await base44.entities.Anything.filter({ a: 1 });
  const anyArrField: string = anyArr[0].other;
  const anyLinks: EntityFileLinks | undefined = anyArr[0]._file_links;

  return [
    pageTitle, pageLinks, filteredLink, arrLinks, farrExpires, pickedTitle, pickedLinks,
    typedPage, typedArr, typedPicked, typedExtra, status, anyField, anyArrField, anyLinks,
  ];
}
void fileLinksOnLists;

// A custom schema can already own this name, even when file buckets are disabled.
type Custom = { id: string; _file_links: string };
declare const custom: EntityHandler<Custom>;

async function customField() {
  const row = await custom.get("1");
  const text: string = row._file_links;
  // @ts-expect-error The app defines this as plain text.
  void row._file_links.fields;
  const page = await custom.list({ fields: ["id"] });
  // @ts-expect-error This custom property was left out of the selection.
  void page.items[0]._file_links;
  return text;
}
void customField;
