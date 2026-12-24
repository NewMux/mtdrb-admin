import { Component, type ErrorInfo, type ReactNode } from "react";
import { FiAlertTriangle } from "react-icons/fi";
import i18n from "../i18n";
import { captureError } from "../services/monitoring";
import { problemText } from "../utils/problem";
import { isMissingFile } from "../utils/problemReport";
import { bringUpToDate } from "../utils/siteVersion";

interface Props {
  children: ReactNode;
  /** Set where a page is shown inside a shell whose menu stays: another path starts afresh. */
  path?: string;
}

interface State {
  error: unknown;
  failed: boolean;
  /** Finding out whether a newer version of the site is out. */
  checking: boolean;
}

const FINE: State = { error: undefined, failed: false, checking: false };

/**
 * What stands where a page could not be shown. A tab left open while a new version came out
 * asks for files that are gone: it is brought up to date by itself, without this page.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = FINE;

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true, checking: isMissingFile(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    captureError(error, "screen", info.componentStack ?? undefined);
    if (!isMissingFile(error)) return;
    void bringUpToDate().then((reloading) => {
      if (!reloading) this.setState({ checking: false });
    });
  }

  componentDidUpdate(before: Props) {
    if (this.state.failed && before.path !== this.props.path) this.setState(FINE);
  }

  render() {
    const { error, failed, checking } = this.state;
    if (!failed) return this.props.children;

    const inShell = this.props.path !== undefined;
    const place = `flex items-center justify-center px-4 ${inShell ? "py-16" : "min-h-screen bg-gray-50 dark:bg-gray-900"}`;
    if (checking) {
      return (
        <div role="status" className={`${place} text-sm text-gray-600 dark:text-gray-300`}>
          {i18n.t("common.loading")}
        </div>
      );
    }

    // A file that did not come stays missing until the page is loaded again.
    const missing = isMissingFile(error);
    const Shown = inShell ? "div" : "main";
    return (
      <Shown className={place}>
        <div role="alert" className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 text-center dark:border-gray-700 dark:bg-gray-800">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300">
            <FiAlertTriangle className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-lg font-semibold text-gray-900 dark:text-white">{i18n.t("errorBoundary.title")}</h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{missing ? problemText(error, "") : i18n.t("errorBoundary.body")}</p>
          {import.meta.env.DEV && (
            <pre dir="ltr" className="mt-4 max-h-32 overflow-auto rounded-lg bg-gray-100 p-2 text-start text-xs text-gray-800 dark:bg-gray-900 dark:text-gray-200" tabIndex={0}>
              {String(error)}
            </pre>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {!missing && (
              <button type="button" onClick={() => this.setState(FINE)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
                {i18n.t("errorBoundary.retry")}
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className={
                missing
                  ? "rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                  : "rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
              }
            >
              {i18n.t("errorBoundary.reload")}
            </button>
          </div>
          {!inShell && (
            <a href="/" className="mt-4 inline-block py-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
              {i18n.t("notFound.goTo", { destination: i18n.t("notFound.home") })}
            </a>
          )}
        </div>
      </Shown>
    );
  }
}
