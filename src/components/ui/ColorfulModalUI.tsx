import React from "react";
import i18n from "../../i18n";
import { MacSheet } from "./UnifiedModal";

interface ColorfulModalUIProps {
  open: boolean;
  onClose: () => void;
  onAction?: () => void;
  title?: string;
  subtitle?: string;
  actionLabel?: string;
  actionVariant?: "primary" | "secondary" | "danger";
  /** While it is being done, or when there is nothing to do yet. */
  actionDisabled?: boolean;
  children: React.ReactNode;
  modalRef?: React.RefObject<HTMLDivElement>;
}

const ColorfulModalUI: React.FC<ColorfulModalUIProps> = ({
  open,
  onClose,
  onAction,
  actionLabel,
  actionVariant = "primary",
  title,
  subtitle,
  children,
  modalRef,
  actionDisabled = false,
}) => (
  <MacSheet
    isOpen={open}
    onClose={onClose}
    title={title ?? ""}
    subtitle={subtitle}
    widthClass="max-w-4xl"
    panelRef={modalRef}
    footer={
      onAction && (
        <>
          <button type="button" onClick={onClose} className="btn btn-secondary">
            {i18n.t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onAction}
            disabled={actionDisabled}
            className={`btn disabled:cursor-not-allowed disabled:opacity-60 ${
              actionVariant === "danger"
                ? "bg-red-500 hover:bg-red-600 text-white shadow-sm"
                : "btn-primary"
            }`}
          >
            {actionLabel ?? i18n.t("common.confirm")}
          </button>
        </>
      )
    }
  >
    {children}
  </MacSheet>
);

export default ColorfulModalUI;
