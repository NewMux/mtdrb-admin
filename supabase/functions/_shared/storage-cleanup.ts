// Removes the files whose rows are gone (storage_cleanup, queued by a trigger on the
// row that owned the file). Run by platform-alerts. A file is taken off the list only
// once storage has removed it, so a failure is tried again on the next run.
// Kept free of Deno and Supabase imports: the clients are passed in.

export interface CleanupRow {
  bucket: string;
  path: string;
}
export interface CleanupDeps {
  list(limit: number): Promise<CleanupRow[]>;
  /** Removes files; throws when storage refuses. A file already gone is not an error. */
  remove(bucket: string, paths: string[]): Promise<void>;
  done(bucket: string, paths: string[]): Promise<void>;
}

/** Returns how many files were removed. Throws after trying every bucket. */
export async function cleanStorage(deps: CleanupDeps, limit = 100): Promise<number> {
  const byBucket = new Map<string, string[]>();
  for (const row of await deps.list(limit)) byBucket.set(row.bucket, [...(byBucket.get(row.bucket) ?? []), row.path]);
  let removed = 0;
  let failure: unknown = null;
  for (const [bucket, paths] of byBucket) {
    try {
      await deps.remove(bucket, paths);
      await deps.done(bucket, paths);
      removed += paths.length;
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure) throw failure;
  return removed;
}
