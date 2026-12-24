// What nothing else caught. The person is told in their own language, once however many
// failures arrive together, and MTDRB hears of it (monitoring.ts).
import toast from "react-hot-toast";
import i18n from "../i18n";
import { problemText } from "../utils/problem";
import { isNoise } from "../utils/problemReport";
import { captureError } from "./monitoring";

function failed(thrown: unknown): void {
  if (isNoise(thrown)) return;
  captureError(thrown);
  toast.error(problemText(thrown, i18n.t("toasts.unexpected")), { id: "unexpected" });
}

/** Starts listening, and answers with how to stop. */
export function watchFailures(): () => void {
  const onRejection = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    failed(event.reason);
  };
  const onError = (event: ErrorEvent) => {
    if (event.error instanceof Error) failed(event.error);
  };
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("error", onError);
  return () => {
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("error", onError);
  };
}
