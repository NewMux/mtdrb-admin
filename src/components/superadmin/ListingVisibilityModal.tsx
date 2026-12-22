import React from "react";
import ConfirmActionModal from "./ConfirmActionModal";
import { hideListing, showListing } from "../../api/platformAdmin";

interface ListingVisibilityModalProps {
  /** Whether to take the listing down or bring it back. */
  action: "hide" | "show";
  business: { id: string; name: string };
  onClose: () => void;
  onDone: () => void;
}

/** Hides a business's marketplace listing, or shows it again. The business reads the reason for hiding. */
export default function ListingVisibilityModal({ action, business, onClose, onDone }: ListingVisibilityModalProps) {
  return action === "hide" ? (
    <ConfirmActionModal
      isOpen
      onClose={onClose}
      onDone={onDone}
      title="Hide marketplace listing"
      subtitle={business.name}
      variant="warning"
      confirmLabel="Hide listing"
      successMessage={`${business.name} is hidden from the marketplace`}
      description={
        <p>
          Nobody finds them in the marketplace until you show the listing again. Their account, members and plan are not
          affected. <strong>They will read the reason you write below</strong>, so say what they need to change.
        </p>
      }
      action={({ reason }) => hideListing(business.id, reason)}
    />
  ) : (
    <ConfirmActionModal
      isOpen
      onClose={onClose}
      onDone={onDone}
      title="Show marketplace listing"
      subtitle={business.name}
      confirmLabel="Show listing"
      successMessage={`${business.name}’s listing is no longer hidden`}
      description={<p>The listing shows again, as long as they publish it and have a plan.</p>}
      action={({ reason }) => showListing(business.id, reason)}
    />
  );
}
