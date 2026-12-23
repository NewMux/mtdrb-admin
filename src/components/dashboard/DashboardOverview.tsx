import { useSubscription } from "../../contexts/SubscriptionContext";
import BusinessFiguresStrip from "./BusinessFiguresStrip";
import { LiveKPITracker } from "./LiveKPITracker";
import MembersByGoal from "./MembersByGoal";
import NeedsAttention from "./NeedsAttention";

/** This month so far, who needs a call, and what is happening now. */
export const DashboardOverview = ({ refreshKey }: { refreshKey: number }) => {
  const { canUseAnalytics } = useSubscription();
  return (
    <div className="space-y-6">
      <BusinessFiguresStrip range="month" refreshKey={refreshKey} />
      <NeedsAttention refreshKey={refreshKey} />
      <LiveKPITracker refreshKey={refreshKey} />
      {/* Members by goal is analytics: Pro and above. */}
      {canUseAnalytics && <MembersByGoal refreshKey={refreshKey} />}
    </div>
  );
};
