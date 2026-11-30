import type { Base44Client, EntityFileLinks, EntityHandler } from "../../src/index.js";

declare const base44: Base44Client;

interface Invoice {
  id: string;
  title: string;
  pdf: string;
}

declare const invoices: EntityHandler<Invoice>;

async function fileLinks() {
  // A record read by ID keeps the user's own fields and can carry _file_links.
  const invoice = await invoices.get("invoice-123");
  const title: string = invoice.title;
  const links: EntityFileLinks | undefined = invoice._file_links;
  const expires: string | undefined = invoice._file_links?.expires_at;
  const link: string | (string | null)[] | undefined = invoice._file_links?.fields.pdf;

  // A user-typed variable still accepts the result.
  const typed: Invoice = await invoices.get("invoice-123");

  // Untyped handlers stay untyped.
  const anyRecord = await base44.entities.Anything.get("x");
  const anything: number = anyRecord.whatever;

  // Lists don't carry _file_links.
  const list = await invoices.filter({ title: "a" });
  // @ts-expect-error list records have no _file_links
  void list[0]._file_links;

  return [title, links, expires, link, typed, anything];
}
void fileLinks;
