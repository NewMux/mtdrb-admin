import { useSubscription } from "../../contexts/SubscriptionContext";
import BusinessFiguresStrip from "./BusinessFiguresStrip";
import { LiveKPITracker } from "./LiveKPITracker";
import MembersByGoal from "./MembersByGoal";
import MoneyOwed from "./MoneyOwed";
import NeedsAttention from "./NeedsAttention";

/** Today first, then who needs a call and what is owed, then the month so far. */
export const DashboardOverview = ({ refreshKey }: { refreshKey: number }) => {
  const { canUseAnalytics } = useSubscription();
  return (
    <div className="space-y-6">
      <LiveKPITracker refreshKey={refreshKey} />
      <NeedsAttention refreshKey={refreshKey} />
      <MoneyOwed refreshKey={refreshKey} />
      <BusinessFiguresStrip range="month" refreshKey={refreshKey} />
      {/* Members by goal is analytics: Pro and above. */}
      {canUseAnalytics && <MembersByGoal refreshKey={refreshKey} />}
    </div>
  );
};
