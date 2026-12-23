import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { FiPaperclip } from "react-icons/fi";
import { openPrivateFile, storedFileName, type PrivateBucket } from "../../utils/storage";

interface StoredFileLinksProps {
  bucket: PrivateBucket;
  files: ReadonlyArray<{ path: string; label?: string }>;
  className?: string;
}

/** The private files kept with a record, each a button that opens it in a new tab. */
export function StoredFileLinks({ bucket, files, className = "" }: StoredFileLinksProps) {
  const { t } = useTranslation();
  if (files.length === 0) return null;

  const open = async (path: string) => {
    if (!(await openPrivateFile(bucket, path))) toast.error(t("toasts.fileOpenFailed"));
  };

  return (
    <ul className={`space-y-2 ${className}`}>
      {files.map(({ path, label }) => (
        <li key={path}>
          <button
            type="button"
            onClick={() => void open(path)}
            className="flex min-h-[2.25rem] w-full items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-start text-sm font-medium text-blue-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-white/5 dark:text-blue-300 dark:hover:bg-white/10"
          >
            <FiPaperclip className="h-4 w-4 flex-shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {label ? `${label}: ` : ""}
              <bdi>{storedFileName(path)}</bdi>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
