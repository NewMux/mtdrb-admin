import React from "react";
import AnnouncementsPanel from "../../components/superadmin/AnnouncementsPanel";
import FriendOfferPanel from "../../components/superadmin/FriendOfferPanel";
import OwnersPanel from "../../components/superadmin/OwnersPanel";
import RemindersPanel from "../../components/superadmin/RemindersPanel";
import SwitchesPanel from "../../components/superadmin/SwitchesPanel";

/** What the owner controls for the whole product: switches, announcements and who has access. */
export default function Controls() {
  return (
    <div className="space-y-6">
      <div className="text-start">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Controls</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          For the whole product. A single business or customer is managed on its own page.
        </p>
      </div>
      <SwitchesPanel />
      <FriendOfferPanel />
      <RemindersPanel />
      <AnnouncementsPanel />
      <OwnersPanel />
    </div>
  );
}
