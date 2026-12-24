import * as Sentry from "@sentry/react";
import type { ProblemKind } from "../utils/problemReport";
import { reportThrown } from "./problemReports";

// MTDRB's own reports always go (problemReports.ts). Sentry is optional: without
// VITE_SENTRY_DSN nothing is sent there.
const dsn = import.meta.env.VITE_SENTRY_DSN;

export function initMonitoring(): void {
  if (!dsn || import.meta.env.DEV) return;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    // Keep this dependency-light: no session replay or performance
    // integrations until there's an actual need for them.
    tracesSampleRate: 0,
  });
}

/** Something thrown that nobody expected. `componentStack` is React's, when a page failed to show. */
export function captureError(error: unknown, kind: ProblemKind = "error", componentStack?: string): void {
  reportThrown(error, kind, componentStack);
  if (!dsn || import.meta.env.DEV) return;

  Sentry.captureException(error, componentStack ? { extra: { componentStack } } : undefined);
}
