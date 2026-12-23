import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fetchClassActivity } from "../../../api/classActivity";
import { fetchMemberAttention, segmentPath, type MemberAttention } from "../../../api/memberActivity";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { supabase } from "../../../supabaseClient";
import { lastMonths } from "../../../utils/businessAnalytics";
import { classStatsBy } from "../../../utils/classStats";
import { fetchAllRows } from "../../../utils/fetchAllRows";
import { MEMBER_ACTIVITY_COLUMNS, retentionRate } from "../../../utils/memberActivity";
import { memberProfile, type ProfiledMember } from "../../../utils/memberProfile";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { AnalyticsCard, CARD, CountBars } from "../../analytics/AnalyticsParts";
import { StatStrip } from "../../ui/StatStrip";
import { formatNumber } from "../goalFormat";

interface Loaded {
  profile: ReturnType<typeof memberProfile>;
  retention: number | null;
  popular: Array<{ label: string; count: number }>;
  /** Null without members.manage, or when it could not be read. */
  attention: MemberAttention | null;
}

/** The figures of the dashboard's "Needs attention" card, each opening the members behind it. */
const AttentionCards = ({ attention }: { attention: MemberAttention }) => {
  const { t, i18n } = useTranslation();
  const cards = [
    // Without recorded visits these two would be about nobody.
    ...(attention.tracking
      ? [
          { id: "noVisit", value: attention.noVisit14, to: segmentPath("no_visit", 14) },
          { id: "regulars", value: attention.regulars, to: segmentPath("regulars") },
        ]
      : []),
    { id: "expiring", value: attention.expiring7, to: segmentPath("expiring", 7) },
    { id: "lapsed", value: attention.lapsed, to: segmentPath("lapsed") },
    ...(attention.overdue !== null ? [{ id: "overdue", value: attention.overdue, to: segmentPath("overdue") }] : []),
  ];
  return (
    <div className="space-y-3" data-testid="member-risk">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((card) => (
          <Link key={card.id} to={card.to} className="block rounded-xl bg-gray-50 p-4 hover:bg-gray-100 dark:bg-gray-800 dark:hover:bg-gray-700">
            <span className="block text-base font-semibold text-gray-900 dark:text-white">{formatNumber(card.value, i18n.language, 0)}</span>
            <span className="mt-1 block text-sm text-gray-600 dark:text-gray-300">{t(`dashboard.attention.lists.${card.id}`)}</span>
          </Link>
        ))}
      </div>
      {!attention.tracking && <p className="text-sm text-gray-600 dark:text-gray-300">{t("dashboard.attention.noVisits")}</p>}
    </div>
  );
};

/** Who the members are, how many come and go, and who needs a call. */
export default function AnalyticsTab({ refreshKey = 0 }: { refreshKey?: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { tenantId, can } = useAuth();
  const { timezone } = useGymConfig().config;
  const maySeeActivity = can("members.manage");
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (isCurrent: () => boolean) => {
      if (!tenantId) return;
      setFailed(false);
      try {
        const now = new Date();
        const today = toZonedDateString(now, timezone);
        const [attention, members, activity] = await Promise.all([
          // Visits, renewals and overdue invoices, worked out by the database.
          maySeeActivity
            ? fetchMemberAttention().catch((error) => {
                console.error("Error fetching member attention:", error);
                return null;
              })
            : null,
          fetchAllRows<ProfiledMember>((from, to) =>
            supabase
              .from("members")
              .select(`${MEMBER_ACTIVITY_COLUMNS}, membership_type, metadata` as const)
              .eq("tenant_id", tenantId)
              .order("id", { ascending: true })
              .range(from, to),
          ),
          fetchClassActivity(tenantId, new Date(now.getTime() - 30 * 86_400_000), now),
        ]);
        if (!isCurrent()) return;
        setData({
          attention,
          profile: memberProfile(members, today, lastMonths(today, 6)),
          retention: retentionRate(members, today),
          popular: classStatsBy(activity.classes, activity.bookings, now, (c) => c.name)
            .filter((c) => c.attendance > 0)
            .sort((a, b) => b.attendance - a.attendance)
            .slice(0, 5)
            .map((c) => ({ label: c.key, count: c.attendance })),
        });
      } catch (error) {
        console.error("Error loading member analytics:", error);
        if (isCurrent()) setFailed(true);
      }
    },
    [tenantId, timezone, maySeeActivity],
  );
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load, refreshKey]);

  if (failed)
    return (
      <div role="alert" className={`${CARD} flex flex-wrap items-center gap-4 text-sm text-red-700 dark:text-red-400`}>
        <span>{t("members.failedToLoadAnalytics")}</span>
        <button type="button" onClick={() => void load(() => true)} className="btn btn-secondary">
          {t("members.retry")}
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="flex h-64 items-center justify-center" role="status" aria-label={t("members.analyticsLoading")}>
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
      </div>
    );

  const { profile, retention, popular, attention } = data;
  const number = (value: number) => formatNumber(value, lang, 0);
  const monthName = (month: string) => new Intl.DateTimeFormat(lang, { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <div className="space-y-6">
      <StatStrip
        items={[
          { label: t("members.activeMembers"), value: number(profile.active), detail: t("members.profile.today") },
          { label: t("members.profile.joined"), value: number(profile.joined), detail: t("members.last30Days") },
          { label: t("members.profile.ended"), value: number(profile.ended), detail: t("members.profile.endedHint") },
          { label: t("dashboard.memberRetention"), value: retention === null ? "–" : `${number(retention)}%`, detail: t(retention === null ? "dashboard.nothingYet" : "dashboard.retentionHint") },
        ]}
      />
      {attention && <AttentionCards attention={attention} />}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AnalyticsCard title={t("members.memberGrowth")}>
          <CountBars rows={profile.growth.map((g) => ({ label: monthName(g.month), count: g.count }))} />
        </AnalyticsCard>
        <AnalyticsCard title={t("members.mostPopularClasses")}>
          <CountBars rows={popular} empty={t("classActivity.nobodyCame")} />
        </AnalyticsCard>
        <AnalyticsCard title={t("members.membershipTypes")}>
          <CountBars rows={profile.plans.map((p) => ({ label: p.key || t("classes.noPlanSet"), count: p.count }))} empty={t("analytics.report.noMembers")} />
        </AnalyticsCard>
        <AnalyticsCard title={t("members.genderSplit")}>
          <CountBars rows={profile.genders.map((g) => ({ label: t(`classes.genders.${g.key}`), count: g.count }))} empty={t("analytics.report.noMembers")} />
        </AnalyticsCard>
        <AnalyticsCard title={t("members.ageDistribution")}>
          <CountBars rows={profile.ages.map((a) => ({ label: a.key === "under18" ? t("members.profile.under18") : a.key, count: a.count }))} />
          {profile.noAge > 0 && <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">{t("members.profile.noAge", { count: profile.noAge })}</p>}
        </AnalyticsCard>
      </div>
    </div>
  );
}
