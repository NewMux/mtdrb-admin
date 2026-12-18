// Records a live Edge Function's errors in platform_function_errors, which the
// owner console's Needs you page reads (a `function:<name>` item when a function
// recorded an error in the last 60 minutes) and the platform-alerts job emails.
// See docs/superpowers/specs/2026-12-19-owner-console-needs-you-design.md.
//
// Only the function's name and the error's message are stored (at most 500
// characters): never a request body, a header, a token or a secret. Reporting
// never throws, so a broken error log can't break the function that called it.
// Kept free of Deno and Supabase imports so it is unit-tested (report-error.test.ts).

export type ErrorSink = (row: { function_name: string; message: string }) => Promise<unknown>;

const MAX_MESSAGE = 500;
const MAX_NAME = 64;

/** Error.message (or the message of a Postgrest/Resend-style error object), or String(error), trimmed to 500 characters. */
export function errorMessage(error: unknown): string {
  let text: string;
  if (error instanceof Error) text = error.message || error.name;
  else if (typeof error === "string") text = error;
  else if (error === null || error === undefined) text = "";
  else if (typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    text = (error as { message: string }).message;
  } else if (typeof error === "object") text = "";
  else text = String(error);
  return text.trim().slice(0, MAX_MESSAGE);
}

/** A log line as it is recorded: "<message>: <the error's message>", or the message alone. */
export function logLine(message: string, detail?: unknown): string {
  const reason = errorMessage(detail);
  return (reason ? `${message}: ${reason}` : message).trim().slice(0, MAX_MESSAGE);
}

/** Records one error. Never throws. */
export async function reportError(sink: ErrorSink | null, functionName: string, error: unknown): Promise<void> {
  if (!sink) return;
  try {
    await sink({ function_name: functionName.slice(0, MAX_NAME), message: errorMessage(error) || "Unknown error" });
  } catch (err) {
    try {
      console.error(`${functionName}: could not record the error`, errorMessage(err));
    } catch {
      // Nothing else to do.
    }
  }
}

/** A sink that inserts into platform_function_errors with a service-role client. */
export function supabaseErrorSink(client: { from(t: string): { insert(r: unknown): PromiseLike<unknown> } }): ErrorSink {
  return async (row) => {
    const result = await client.from("platform_function_errors").insert(row);
    const error = (result as { error?: unknown } | null)?.error;
    if (error) throw error;
  };
}

/**
 * Starts `reportError` for a log line without delaying the answer. On Supabase the
 * worker is kept alive for it with EdgeRuntime.waitUntil; elsewhere it just runs.
 */
export function reportSoon(sink: ErrorSink | null, functionName: string, message: string, detail?: unknown): void {
  const pending = reportError(sink, functionName, logLine(message, detail));
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  try {
    runtime?.waitUntil?.(pending);
  } catch {
    // The report still runs while the worker is alive.
  }
}
