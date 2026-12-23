import { supabase } from "../supabaseClient";

/** The buckets nobody can read without a link made for the moment. */
export type PrivateBucket = "expense-receipts" | "invoice-files" | "task-attachments" | "trainer-documents";

/** What the receipt, invoice and task buckets take: the storage refuses anything else. */
export const ATTACHMENT_TYPES = ["image/jpeg", "image/png", "image/gif", "application/pdf"];
export const ATTACHMENT_ACCEPT = ".jpg,.jpeg,.png,.gif,.pdf";
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

const getStoredObjectPath = (value: string, bucket: string): string | null => {
  const marker = `/storage/v1/object/public/${bucket}/`;
  if (value.startsWith(marker)) {
    return decodeURIComponent(value.slice(marker.length));
  }

  // New records store the object path directly. Reject arbitrary external
  // URLs so a database value cannot redirect users to an uncontrolled origin.
  if (!value.includes("://") && !value.startsWith("/")) {
    return value;
  }

  return null;
};

export async function createPrivateStorageUrl(
  bucket: PrivateBucket,
  value: string | null | undefined,
  expiresInSeconds = 300,
): Promise<string | null> {
  if (!value) return null;

  const path = getStoredObjectPath(value, bucket);
  if (!path) return null;

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);

  if (error || !data?.signedUrl) {
    console.error("Unable to create private storage URL:", error);
    return null;
  }

  return data.signedUrl;
}

/** What a stored file was called when it was uploaded: its path ends in "<uuid>_name" or "<time>-name". */
export function storedFileName(path: string): string {
  const last = path.split("/").pop() ?? path;
  return last.replace(/^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}_|\d{10,}-)/i, "") || last;
}

/**
 * Opens a private file in a new tab and says whether it could. The tab is opened before
 * the link is asked for: a browser blocks one opened later as a pop-up.
 */
export async function openPrivateFile(bucket: PrivateBucket, path: string): Promise<boolean> {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  const url = await createPrivateStorageUrl(bucket, path);
  if (!url) {
    tab?.close();
    return false;
  }
  if (tab) tab.location.href = url;
  else window.location.assign(url);
  return true;
}

/** The folder each bucket's rules let a business's staff write to. */
const ATTACHMENT_FOLDERS = { "invoice-files": "invoices", "expense-receipts": "receipts", "task-attachments": "attachments" } as const;

/** Uploads the file kept with an invoice, an expense or a task; the answer is the path to store. */
export async function uploadAttachment(bucket: keyof typeof ATTACHMENT_FOLDERS, tenantId: string, file: File, folder?: string): Promise<string> {
  const name = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
  const path = `${ATTACHMENT_FOLDERS[bucket]}/${tenantId}/${folder ? `${folder}/` : ""}${crypto.randomUUID()}_${name}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file);
  if (error) throw error;
  return path;
}

/** Best effort, for files nothing points at any more. */
export async function removePrivateFiles(bucket: PrivateBucket, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await supabase.storage.from(bucket).remove(paths);
  if (error) console.error(`Could not remove files from ${bucket}:`, error);
}
