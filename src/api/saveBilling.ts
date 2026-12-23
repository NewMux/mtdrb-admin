// Saving an invoice or an expense together with its file: the file goes up first, and
// whichever file nothing points at afterwards is removed.

import { supabase } from "../supabaseClient";
import type { Attachment } from "../components/ui/AttachmentField";
import { removePrivateFiles, uploadAttachment } from "../utils/storage";
import type { Database } from "../types/supabase";

type InvoiceRow = Database["public"]["Tables"]["invoices"]["Insert"];
type ExpenseRow = Database["public"]["Tables"]["expenses"]["Insert"];

interface Saved {
  tenantId: string;
  /** The record being changed; nothing for a new one. */
  id?: string;
  attachment: Attachment;
  /** The file the record had before, if any. */
  before: string | null;
}

async function withFile(
  bucket: "invoice-files" | "expense-receipts",
  { tenantId, attachment, before }: Saved,
  write: (path: string | null) => PromiseLike<{ error: unknown }>,
): Promise<void> {
  const uploaded = attachment.file ? await uploadAttachment(bucket, tenantId, attachment.file) : null;
  const path = uploaded ?? attachment.stored;
  const { error } = await write(path);
  if (error) {
    if (uploaded) void removePrivateFiles(bucket, [uploaded]);
    throw error;
  }
  if (before && before !== path) void removePrivateFiles(bucket, [before]);
}

/** A change the database left out (a role without the permission) must not read as saved: hence `single()`. */
export const saveInvoice = (saved: Saved, row: (path: string | null) => Omit<InvoiceRow, "tenant_id">): Promise<void> =>
  withFile("invoice-files", saved, (path) => {
    const values = { ...row(path), tenant_id: saved.tenantId };
    return saved.id
      ? supabase.from("invoices").update(values).eq("id", saved.id).select("id").single()
      : supabase.from("invoices").insert([values]).select("id").single();
  });

export const saveExpense = (saved: Saved, row: Omit<ExpenseRow, "tenant_id" | "receipt_url">): Promise<void> =>
  withFile("expense-receipts", saved, (path) => {
    const values = { ...row, receipt_url: path, tenant_id: saved.tenantId };
    return saved.id
      ? supabase.from("expenses").update(values).eq("id", saved.id).select("id").single()
      : supabase.from("expenses").insert([values]).select("id").single();
  });
