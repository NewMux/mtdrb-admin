import * as React from "react";
import { useTranslation } from "react-i18next";
import { FiPaperclip, FiUpload } from "react-icons/fi";
import { ATTACHMENT_ACCEPT, ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, type PrivateBucket } from "../../utils/storage";
import { StoredFileLinks } from "./StoredFileLinks";

export interface Attachment {
  /** Where the file already kept with the record is, or null. */
  stored: string | null;
  /** A file chosen now, which takes its place when the record is saved. */
  file: File | null;
}

interface AttachmentFieldProps {
  bucket: PrivateBucket;
  label: string;
  value: Attachment;
  onChange: (value: Attachment) => void;
  readOnly?: boolean;
}

const REMOVE = "min-h-[1.5rem] text-sm font-medium text-red-700 hover:underline dark:text-red-400";

/** The one file kept with a record: open it, or choose, replace or remove it. */
export function AttachmentField({ bucket, label, value, onChange, readOnly = false }: AttachmentFieldProps) {
  const { t } = useTranslation();
  const [problem, setProblem] = React.useState("");
  if (readOnly && !value.stored) return null;

  const choose = (file: File | undefined) => {
    if (!file) return;
    const wrong = !ATTACHMENT_TYPES.includes(file.type) ? "toasts.badFileType" : file.size > ATTACHMENT_MAX_BYTES ? "toasts.fileTooBig" : "";
    setProblem(wrong && t(wrong));
    if (!wrong) onChange({ ...value, file });
  };

  return (
    <section className="space-y-2 text-start">
      <h3 className="text-sm text-gray-700 dark:text-gray-300">{label}</h3>
      {value.file ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:text-white">
          <span className="flex min-w-0 items-center gap-2">
            <FiPaperclip className="h-4 w-4 flex-shrink-0" aria-hidden />
            <bdi className="truncate">{value.file.name}</bdi>
          </span>
          <button type="button" onClick={() => onChange({ ...value, file: null })} className={REMOVE}>
            {t("billing.removeFile")}
          </button>
        </div>
      ) : (
        <>
          {value.stored && (
            <div className="space-y-1">
              <StoredFileLinks bucket={bucket} files={[{ path: value.stored }]} />
              {!readOnly && (
                <button type="button" onClick={() => onChange({ ...value, stored: null })} className={REMOVE}>
                  {t("billing.removeFile")}
                </button>
              )}
            </div>
          )}
          {!readOnly && (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                choose(e.dataTransfer.files[0]);
              }}
              className="flex cursor-pointer flex-wrap items-center justify-center gap-x-2 rounded-lg border border-dashed border-gray-300 px-4 py-5 text-center text-sm text-gray-600 focus-within:border-blue-600 focus-within:shadow-focus hover:border-blue-500 dark:border-gray-600 dark:text-gray-400"
            >
              <FiUpload className="h-4 w-4 flex-shrink-0" aria-hidden />
              <span className="font-medium text-blue-700 dark:text-blue-400">{t(value.stored ? "billing.form.replaceFile" : "billing.form.chooseFile")}</span>
              <span className="w-full text-xs">{t("billing.supportedFormats")}</span>
              <input
                type="file"
                aria-label={label}
                accept={ATTACHMENT_ACCEPT}
                onChange={(e) => {
                  choose(e.target.files?.[0]);
                  // So the same file can be chosen again after it was removed.
                  e.target.value = "";
                }}
                className="sr-only"
              />
            </label>
          )}
        </>
      )}
      {problem && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {problem}
        </p>
      )}
    </section>
  );
}
