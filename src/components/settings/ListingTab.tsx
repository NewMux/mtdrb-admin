import { useState } from "react";
import MarketplaceTab from "./MarketplaceTab";
import PublicPageCard from "./PublicPageCard";

/** Settings > Marketplace: the business's page on the web, and its listing in MTDRB Go. */
export default function ListingTab() {
  const [saves, setSaves] = useState(0);
  return (
    <div className="space-y-6">
      <PublicPageCard version={saves} />
      <MarketplaceTab onSaved={() => setSaves((n) => n + 1)} />
    </div>
  );
}
