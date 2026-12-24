import React from "react";
import { Link } from "react-router-dom";
import { fetchLoops } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { PlatformLoops, RangeDays } from "../../types/platformAdmin";
import { inviteName, noticeName, sourceName } from "../../utils/platformLoops";
import { chartPoints, count, formatShare, percentChange, plural, rangeLabel, shareOf } from "../../utils/platformMetrics";
import Card from "./Card";
import KindBadge from "./KindBadge";
import { MrrLine } from "./MetricCharts";
import { muted, pill, table } from "./panelStyles";
import RemotePanel from "./RemotePanel";
import StatTile from "./StatTile";
import TableFrame from "./TableFrame";

/**
 * What public pages, invites, notifications and Apple Health bring, from
 * platform_loops(p_days): counts only, never who. It loads apart from the rest of the
 * Growth page.
 */

const { th: TH, rowTh: ROW_TH, td: TD } = table;

function Head({ first, rest }: { first: string; rest: string[] }) {
  return (
    <thead>
      <tr className="border-b border-gray-200 dark:border-gray-700">
        <th scope="col" className={`${TH} text-start`}>{first}</th>
        {rest.map((label) => (
          <th key={label} scope="col" className={`${TH} text-end`}>{label}</th>
        ))}
      </tr>
    </thead>
  );
}

const BODY = "divide-y divide-gray-100 dark:divide-gray-700";

/** Figures that belong together, smaller than tiles: "Joined 41", with a line under each where one helps. */
function Facts({ items }: { items: ReadonlyArray<{ label: string; value: string; hint?: string }> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 text-start sm:grid-cols-3">
      {items.map(({ label, value, hint }) => (
        <div key={label}>
          <dt className={`text-xs ${muted}`}>{label}</dt>
          <dd>
            <span className="block text-xl font-semibold tabular-nums text-gray-900 dark:text-white">{value}</span>
            {hint ? <span className={`block text-xs ${muted}`}>{hint}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const Paused = () => <span className={pill.red}>Paused</span>;

function Pages({ loops }: { loops: PlatformLoops }) {
  const { pages, days } = loops;
  const range = rangeLabel(days);
  const before = `vs the ${range} before`;
  const points = chartPoints(pages.daily);
  const weekly = pages.daily.length > 31;
  return (
    <Card
      title="Public pages"
      hint="Every gym’s and trainer’s own page (mtdrb.net/go/their-name). A visit counts once a day in each browser."
      action={<Link to="/superadmin/moderation?tab=names" className="text-sm font-medium text-sky-700 hover:underline dark:text-sky-300">Page names</Link>}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Pages open now" value={count(pages.gyms + pages.trainers)} hint={`${plural(pages.gyms, "gym")}, ${plural(pages.trainers, "trainer")}`} />
        <StatTile
          label="Visits" value={count(pages.views)}
          delta={pages.before ? { percent: percentChange(pages.views, pages.before.views), label: before } : null}
          hint={`${plural(pages.contacts, "press", "presses")} on WhatsApp, Instagram or a map`}
        />
        <StatTile
          label="Enquiries" value={count(pages.enquiries)}
          delta={pages.before ? { percent: percentChange(pages.enquiries, pages.before.enquiries), label: before } : null}
          hint={`${formatShare(shareOf(pages.enquiries, pages.views))} of visits`}
        />
        <StatTile label="Became customers" value={count(pages.leads_won)} hint={`of ${plural(pages.leads, "lead")} from a page`} />
      </div>
      <div className="mt-5">
        <h3 className="mb-2 text-start text-sm font-medium text-gray-700 dark:text-gray-200">Visits a {weekly ? "week" : "day"}</h3>
        <MrrLine
          points={points}
          valueLabel="Visits"
          ariaLabel={`Visits to public pages a ${weekly ? "week" : "day"} over the last ${range}: ${count(pages.views)} in all, ${count(points[points.length - 1]?.value ?? 0)} ${weekly ? "in the last week" : "today"}.`}
        />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="mb-1 text-start text-sm font-medium text-gray-700 dark:text-gray-200">Where visits came from</h3>
          {pages.sources.length === 0 ? (
            <p className={`text-start text-sm ${muted}`}>No visits in the last {range}.</p>
          ) : (
            <TableFrame minWidth="min-w-[20rem]">
              <Head first="From" rest={["Visits", "Share", "Enquiries"]} />
              <tbody className={BODY}>
                {pages.sources.map((row) => (
                  <tr key={row.source}>
                    <th scope="row" className={ROW_TH}>{sourceName(row.source)}</th>
                    <td className={TD}>{count(row.views)}</td>
                    <td className={TD}>{formatShare(shareOf(row.views, pages.views))}</td>
                    <td className={TD}>{count(row.enquiries)}</td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
          )}
        </div>
        <div className="min-w-0">
          <h3 className="mb-1 text-start text-sm font-medium text-gray-700 dark:text-gray-200">Most visited</h3>
          {pages.top.length === 0 ? (
            <p className={`text-start text-sm ${muted}`}>No visits in the last {range}.</p>
          ) : (
            <TableFrame minWidth="min-w-[22rem]">
              <Head first="Business" rest={["Visits", "Contacts", "Enquiries"]} />
              <tbody className={BODY}>
                {pages.top.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className={ROW_TH}>
                      <Link to={`/superadmin/tenants/${row.id}`} className="font-medium text-sky-700 hover:underline dark:text-sky-300">{row.name}</Link>{" "}
                      <KindBadge kind={row.kind} />
                    </th>
                    <td className={TD}>{count(row.views)}</td>
                    <td className={TD}>{count(row.contacts)}</td>
                    <td className={TD}>{count(row.enquiries)}</td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
          )}
        </div>
      </div>
    </Card>
  );
}

function Invites({ loops }: { loops: PlatformLoops }) {
  const { invites, days } = loops;
  return (
    <Card className="min-w-0" title="Invites" hint={`Links and codes (mtdrb.net/j/…), last ${rangeLabel(days)}. “Used” means somebody joined with it.`}>
      <TableFrame minWidth="min-w-[20rem]">
        <Head first="Invite" rest={["Opened", "Used", "Share"]} />
        <tbody className={BODY}>
          {invites.kinds.map((row) => (
            <tr key={row.kind}>
              <th scope="row" className={ROW_TH}>{inviteName(row.kind)}</th>
              <td className={TD}>{count(row.opened)}</td>
              <td className={TD}>{count(row.used)}</td>
              <td className={TD}>{formatShare(shareOf(row.used, row.opened))}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
      <p className={`mt-3 text-start text-sm ${muted}`}>
        {invites.asked > 0
          ? `${plural(invites.asked, "person", "people")} asked to join where a link could not connect them by itself; ${count(invites.accepted)} accepted.`
          : "Nobody had to ask to join."}{" "}
        {invites.waiting > 0 ? `${plural(invites.waiting, "request")} wait for an answer now.` : "No request waits for an answer."}
      </p>
    </Card>
  );
}

function Friends({ loops }: { loops: PlatformLoops }) {
  const { friends, days } = loops;
  const range = rangeLabel(days);
  return (
    <Card
      className="min-w-0"
      title="Friends who came through friends"
      hint={`Who joined in the last ${range}, and what became of them. The offer itself is under Controls.`}
      action={friends.on ? undefined : <Paused />}
    >
      <Facts
        items={[
          { label: "Joined", value: count(friends.joined), hint: `${formatShare(shareOf(friends.joined, friends.new_customers))} of ${plural(friends.new_customers, "new customer")}` },
          { label: "Kept logging", value: count(friends.active), hint: `${formatShare(shareOf(friends.active, friends.joined))} of them` },
          { label: "Bought the tracker", value: count(friends.bought), hint: "free trials left out" },
          { label: "People who invited", value: count(friends.inviters) },
          { label: "Free days given", value: count(friends.days_given) },
        ]}
      />
    </Card>
  );
}

function Notifications({ loops }: { loops: PlatformLoops }) {
  const { notifications: n, days } = loops;
  const kept = n.kept_days < days ? `the last ${n.kept_days} days, as long as they are kept` : `the last ${rangeLabel(days)}`;
  return (
    <Card className="min-w-0 lg:col-span-3" title="Phone notifications" hint={`Notices made in ${kept}`} action={n.on ? undefined : <Paused />}>
      <Facts
        items={[
          { label: "Phones that get them", value: count(n.phones), hint: plural(n.people, "person", "people") },
          { label: "Sent to a phone", value: count(n.sent), hint: `${formatShare(shareOf(n.sent, n.made))} of ${count(n.made)} notices` },
          { label: "Read", value: count(n.read), hint: `${formatShare(shareOf(n.read, n.made))} of all notices` },
        ]}
      />
      {n.kinds.length > 0 ? (
        <div className="mt-4">
          <TableFrame minWidth="min-w-[22rem]">
            <Head first="About" rest={["Notices", "Sent", "Read"]} />
            <tbody className={BODY}>
              {n.kinds.map((row) => (
                <tr key={row.kind}>
                  <th scope="row" className={ROW_TH}>{noticeName(row.kind)}</th>
                  <td className={TD}>{count(row.made)}</td>
                  <td className={TD}>{count(row.sent)}</td>
                  <td className={TD}>{formatShare(shareOf(row.read, row.made))}</td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
        </div>
      ) : null}
      <p className={`mt-3 text-start text-sm ${muted}`}>
        {n.failed === 0 && n.late === 0
          ? "None failed, and none came too late to send."
          : `${count(n.failed)} could not be delivered, and ${count(n.late)} came too late to send.`}{" "}
        A notice without a phone to go to still waits in the app.
      </p>
    </Card>
  );
}

function Health({ loops }: { loops: PlatformLoops }) {
  const { health, days } = loops;
  return (
    <Card className="min-w-0 lg:col-span-2" title="Apple Health" hint="Apple Watch, Fitbit and other devices. Counts only: nothing anybody measured is shown here.">
      <Facts
        items={[
          { label: "Connected now", value: count(health.connected), hint: `${count(health.new)} new in ${rangeLabel(days)}` },
          { label: "Synced this week", value: count(health.fresh), hint: `${formatShare(shareOf(health.fresh, health.connected))} of them` },
          { label: "Workouts brought in", value: count(health.workouts), hint: `last ${rangeLabel(days)}` },
        ]}
      />
    </Card>
  );
}

export default function Loops({ days }: { days: RangeDays }) {
  const state = useRemoteData(() => fetchLoops(days), [days]);
  return (
    <section aria-label="What the new parts bring" className="space-y-4">
      <div className="text-start">
        <h2 className="text-xl font-semibold text-gray-900 dark:text-white">What the new parts bring</h2>
        <p className={`text-sm ${muted}`}>Public pages, invites, phone notifications and Apple Health.</p>
      </div>
      <RemotePanel what="what the new parts bring" state={state}>
        {(loops) => (
          <div className="space-y-6">
            <Pages loops={loops} />
            <div className="grid gap-6 lg:grid-cols-2">
              <Invites loops={loops} />
              <Friends loops={loops} />
            </div>
            <div className="grid gap-6 lg:grid-cols-5">
              <Notifications loops={loops} />
              <Health loops={loops} />
            </div>
          </div>
        )}
      </RemotePanel>
    </section>
  );
}
