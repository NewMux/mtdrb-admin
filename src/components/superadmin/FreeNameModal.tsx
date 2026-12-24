import React from "react";
import ConfirmActionModal from "./ConfirmActionModal";
import { freePageName } from "../../api/platformAdmin";
import { shortLink } from "../../utils/businessPage";

/** Asks before a page name the owner took away can be chosen again. */
export default function FreeNameModal({ handle, onClose, onDone }: { handle: string; onClose: () => void; onDone: () => void }) {
  return (
    <ConfirmActionModal
      isOpen
      onClose={onClose}
      onDone={onDone}
      title="Let the name go"
      subtitle={handle}
      confirmLabel="Let it go"
      successMessage="Anybody can choose it now"
      description={
        <>
          Any gym or trainer can choose <span className="font-medium">{shortLink(handle)}</span> again, and links that still use it would then open their page.
        </>
      }
      action={({ reason }) => freePageName(handle, reason)}
    />
  );
}
