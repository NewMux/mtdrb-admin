import React from "react";

/** Each step's form has this id, so the wizard's own Continue button submits it. */
export const STEP_FORM_ID = "onboarding-step-form";

export interface StepProps {
  tenantId: string;
  /**
   * Runs the step's save and moves on. The save returns false to stay (something on the
   * form needs correcting) and throws when it could not be saved.
   */
  onContinue: (save?: () => Promise<boolean | void>) => void;
  /** Says that what was typed on this step has been saved without leaving it. */
  onSaved?: () => void;
}

export const inputClass =
  "w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100";
export const labelClass = "mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300";
export const hintClass = "text-sm text-gray-600 dark:text-gray-400";
export const secondaryButton =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700";

export function FieldError({ id, children }: { id?: string; children?: React.ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">
      {children}
    </p>
  );
}

/** The form of a step with nothing of its own to save: Continue just moves on. */
export function PlainStepForm({ onContinue }: Pick<StepProps, "onContinue">) {
  return (
    <form
      id={STEP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        onContinue();
      }}
    />
  );
}

/** Loading, a failed read with a way to try again, or the content. */
export function StepData({
  loading,
  error,
  errorText,
  retryText,
  onRetry,
  children,
}: {
  loading: boolean;
  error: boolean;
  errorText: string;
  retryText: string;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (error) {
    return (
      <div role="alert" className="space-y-3 text-start">
        <p className="text-sm text-red-600 dark:text-red-400">{errorText}</p>
        <button type="button" className={secondaryButton} onClick={onRetry}>
          {retryText}
        </button>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="flex justify-center py-8" aria-busy="true">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
      </div>
    );
  }
  return <>{children}</>;
}
