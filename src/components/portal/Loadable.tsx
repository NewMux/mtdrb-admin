import React from "react";
import { useTranslation } from "react-i18next";
import { linkButton, mutedClass } from "./styles";

interface LoadableProps<T> {
  state: { data: T | null; error: string | null; refresh: () => void };
  children: (data: T) => React.ReactNode;
}

/** A card's own loading and "try again", so one failed call never blanks the page. Old data stays while it reloads. */
export default function Loadable<T>({ state, children }: LoadableProps<T>) {
  const { t } = useTranslation();
  if (state.data !== null) return <>{children(state.data)}</>;
  if (state.error !== null) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className={mutedClass}>{t("portal.cardFailed")}</p>
        <button type="button" className={linkButton} onClick={state.refresh}>{t("portal.retry")}</button>
      </div>
    );
  }
  return <p role="status" className={mutedClass}>{t("common.loading")}</p>;
}
