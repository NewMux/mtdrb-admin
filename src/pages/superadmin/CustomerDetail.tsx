import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FiArrowLeft } from "react-icons/fi";
import { SmartButton, SmartLoading } from "../../components/ui";
import AuditList from "../../components/superadmin/AuditList";
import ConfirmActionModal from "../../components/superadmin/ConfirmActionModal";
import GrantTrackingModal from "../../components/superadmin/GrantTrackingModal";
import KindBadge from "../../components/superadmin/KindBadge";
import SignInHelpModal from "../../components/superadmin/SignInHelpModal";
import TrackingStateBadge from "../../components/superadmin/TrackingStateBadge";
import { banUser, deleteUser, fetchCustomerDetail, resetUserMfa, revokeTracking, unbanUser } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDate, formatDateTime, formatRelativeDays } from "../../utils/platformAdmin";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <h2 className="mb-3 text-start text-base font-semibold text-gray-900 dark:text-white">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="min-w-0 break-words text-end font-medium text-gray-900 dark:text-gray-100">{children}</dd>
    </div>
  );
}

type Dialog = "grant" | "revoke" | "ban" | "unban" | "mfa" | "help" | "delete";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One MTDRB Go customer: their personal tracker (an App Store subscription, a
 * test purchase, or free access from this console), their account, the gyms and
 * coaches they belong to, and community counts. Account-level facts only, never
 * their food or workout log, posts or messages.
 */
export default function CustomerDetail() {
  const { userId = "" } = useParams<{ userId: string }>();
  const navigate = useNavigate();
  const { data, error, loading, refresh } = useRemoteData(() => fetchCustomerDetail(userId), [userId]);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const stale = data && data.customer.user_id !== userId;
  if ((!data || stale) && loading) return <SmartLoading message="Loading customer…" />;

  if (!data || stale) {
    return (
      <div className="space-y-3 text-start">
        <Link to="/superadmin/customers" className="text-sm text-sky-600 hover:underline dark:text-sky-400">
          ← Back to customers
        </Link>
        <p className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300" role="alert">
          {error ?? "Customer not found."}
        </p>
      </div>
    );
  }

  const { customer, tracking, links, communities } = data;
  const email = customer.email ?? "No email";
  const purchase = tracking.purchase;
  const free = tracking.free_access;
  const friends = tracking.friends;
  // A live App Store purchase (real or test) can't be overridden from here.
  const appStoreLive = tracking.state === "subscribed" || tracking.state === "trial" || tracking.state === "test";
  const hasFree = Boolean(free?.active);
  const closeDialog = () => setDialog(null);
  const done = () => {
    setDialog(null);
    refresh();
  };

  return (
    <div className="space-y-6">
      <div className="text-start">
        <Link to="/superadmin/customers" className="inline-flex items-center gap-1 text-sm text-sky-700 hover:underline dark:text-sky-400">
          <FiArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /> Customers
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold text-gray-900 dark:text-white">{email}</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">MTDRB Go customer since {formatDate(customer.created_at)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <TrackingStateBadge state={tracking.state} />
            {customer.banned && (
              <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300">
                Banned
              </span>
            )}
            {!appStoreLive && (
              <SmartButton size="sm" onClick={() => setDialog("grant")}>
                {hasFree ? "Change free tracker" : "Give tracker free"}
              </SmartButton>
            )}
            {hasFree && (
              <SmartButton size="sm" variant="danger" onClick={() => setDialog("revoke")}>
                End free tracker
              </SmartButton>
            )}
            {customer.banned ? (
              <SmartButton size="sm" variant="secondary" onClick={() => setDialog("unban")}>
                Unban
              </SmartButton>
            ) : (
              <SmartButton size="sm" variant="warning" onClick={() => setDialog("ban")}>
                Ban
              </SmartButton>
            )}
            {customer.email && (
              <SmartButton size="sm" variant="danger" onClick={() => setDialog("delete")}>
                Delete customer
              </SmartButton>
            )}
          </div>
        </div>
        {appStoreLive && (
          <p className="mt-3 rounded-lg bg-sky-50 p-3 text-sm text-sky-800 dark:bg-sky-900/20 dark:text-sky-200">
            {tracking.state === "test"
              ? "This customer has a test purchase of the personal tracker (TestFlight or App Review: no real money). "
              : tracking.state === "trial"
                ? "This customer is on the personal tracker’s free trial, through the App Store. "
                : "This customer pays for the personal tracker through the App Store. "}
            It can’t be changed here: only they can cancel it, in their Apple Account settings, and refunds go through Apple.
          </p>
        )}
        {customer.banned && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200" role="status">
            Banned: they can’t sign in to MTDRB Go or this website. Their data is kept.
          </p>
        )}
        {error && (
          <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            Refresh failed: {error}
          </p>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Personal tracker">
          <dl className="divide-y divide-gray-100 dark:divide-gray-700">
            <Row label="Status">
              <TrackingStateBadge state={tracking.state} />
            </Row>
            {purchase && (
              <>
                <Row label="App Store">
                  {purchase.billing_period === "month" ? "Monthly" : "Yearly"} {purchase.is_trial ? "free trial" : "subscription"}
                  {purchase.sandbox ? " (test purchase)" : ""}
                  {purchase.status !== "active" ? " (refunded or revoked)" : ""}
                </Row>
                <Row
                  label={!appStoreLive ? "Ended" : purchase.cancel_at ? "Ends (renewal is off)" : purchase.is_trial ? "First payment" : "Renews"}
                >
                  {purchase.expires_at
                    ? `${formatDate(purchase.expires_at)} (${formatRelativeDays(purchase.expires_at)})`
                    : "—"}
                </Row>
                {purchase.purchased_at && <Row label="First bought">{formatDate(purchase.purchased_at)}</Row>}
                {purchase.product_id && (
                  <Row label="App Store product">
                    <span className="font-mono text-xs">{purchase.product_id}</span>
                  </Row>
                )}
              </>
            )}
            {free && (
              <>
                <Row label="Free access">{free.active ? "Yes, from this console" : "Ended"}</Row>
                <Row label={free.active ? "Free until" : "Free access ended"}>
                  {free.until ? `${formatDate(free.until)} (${formatRelativeDays(free.until)})` : "No end date"}
                </Row>
                <Row label="Given">{formatDate(free.given_at)}</Row>
              </>
            )}
            {!purchase && !free && <Row label="Bought">Never</Row>}
            {friends?.until && (
              <Row label="Free days from friends until">{formatDate(friends.until)} ({formatRelativeDays(friends.until)})</Row>
            )}
            {friends && friends.saved_days > 0 && <Row label="Free days saved">{count(friends.saved_days, "day", "days")}</Row>}
            {friends && (friends.came_from_friend || friends.invited > 0) && (
              <Row label="Friend invites">
                {[
                  friends.came_from_friend && "Joined from a friend’s link",
                  friends.invited > 0 && `${count(friends.invited, "friend", "friends")} joined from theirs, ${friends.earned} rewarded`,
                ].filter(Boolean).join(". ")}
              </Row>
            )}
          </dl>
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            Their own food and workout log, Log by chat and AI apps. Reading, correcting and deleting what they already
            logged stays free.
          </p>
        </Card>

        <Card title="Account">
          <dl className="divide-y divide-gray-100 dark:divide-gray-700">
            <Row label="Email">
              {email}
              {customer.email_confirmed === false && (
                <span className="block text-xs font-normal text-amber-800 dark:text-amber-300">Not confirmed yet</span>
              )}
            </Row>
            <Row label="Signed up">{formatDate(customer.created_at)}</Row>
            <Row label="Last signed in">{customer.last_sign_in_at ? formatDateTime(customer.last_sign_in_at) : "Never"}</Row>
            <Row label="Sign-in">{customer.banned ? "Banned" : "Allowed"}</Row>
            <Row label="Authenticator (MFA)">
              {customer.mfa_factors > 0 ? (
                <span className="inline-flex items-center gap-2">
                  {count(customer.mfa_factors, "device", "devices")}
                  <button
                    type="button"
                    onClick={() => setDialog("mfa")}
                    className="rounded px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-900/30"
                  >
                    Reset
                  </button>
                </span>
              ) : (
                "None"
              )}
            </Row>
          </dl>
          {customer.email && (
            <div className="mt-3 text-start">
              <SmartButton size="sm" variant="secondary" onClick={() => setDialog("help")}>
                Help with signing in
              </SmartButton>
            </div>
          )}
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            Customers can also delete their own account in MTDRB Go (Account, then Delete account).
          </p>
        </Card>

        <Card title="Gyms and coaches">
          {links.length === 0 ? (
            <p className="text-start text-sm text-gray-600 dark:text-gray-400">Not a member or client of any business.</p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {links.map((l) => (
                <li key={l.tenant_id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <Link to={`/superadmin/tenants/${l.tenant_id}`} className="min-w-0 truncate font-medium text-gray-900 hover:underline dark:text-gray-100">
                    {l.name}
                  </Link>
                  <span className="flex flex-shrink-0 items-center gap-2">
                    <KindBadge kind={l.kind} />
                    {l.member_status && (
                      <span className="text-xs capitalize text-gray-600 dark:text-gray-400">{l.member_status}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Communities">
          <dl className="divide-y divide-gray-100 dark:divide-gray-700">
            <Row label="Owns">{communities.owner}</Row>
            <Row label="Admin of">{communities.admin}</Row>
            <Row label="Member of">{communities.member}</Row>
          </dl>
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">Counts only: no community names, posts or members.</p>
        </Card>
      </div>

      <Card title="Activity">
        <AuditList entries={data.audit} emptyText="No changes yet." />
      </Card>

      <GrantTrackingModal
        isOpen={dialog === "grant"}
        onClose={closeDialog}
        onDone={done}
        customer={{ userId: customer.user_id, email }}
        isChange={hasFree}
      />

      {dialog === "revoke" && (
        <ConfirmActionModal
          key="revoke"
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="End free personal tracker"
          subtitle={email}
          variant="danger"
          confirmLabel="End free tracker"
          successMessage={`Free personal tracker ended for ${email}`}
          description={
            <p>
              They can’t log new food or workouts until they subscribe in MTDRB Go. Everything they already logged stays
              theirs to read, correct and delete.
            </p>
          }
          action={({ reason }) => revokeTracking(customer.user_id, reason)}
        />
      )}

      {dialog === "ban" && (
        <ConfirmActionModal
          key="ban"
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Ban customer"
          subtitle={email}
          variant="warning"
          confirmLabel="Ban customer"
          successMessage={`${email} banned`}
          description={
            <div className="space-y-2">
              <p>They are signed out everywhere and can’t sign in again until you unban them. Their data is kept.</p>
              {appStoreLive && (
                <p>Banning doesn’t stop Apple billing them: only they can cancel, in their Apple Account settings.</p>
              )}
            </div>
          }
          action={({ reason }) => banUser(customer.user_id, reason)}
        />
      )}

      {dialog === "unban" && (
        <ConfirmActionModal
          key="unban"
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Unban customer"
          subtitle={email}
          confirmLabel="Unban customer"
          successMessage={`${email} unbanned`}
          description={<p>They will be able to sign in again.</p>}
          action={({ reason }) => unbanUser(customer.user_id, reason)}
        />
      )}

      {dialog === "help" && customer.email && (
        <SignInHelpModal
          user={{ id: customer.user_id, email: customer.email, emailConfirmed: customer.email_confirmed !== false }}
          onClose={closeDialog}
          onDone={done}
        />
      )}

      {dialog === "delete" && customer.email && (
        <ConfirmActionModal
          key="delete"
          isOpen
          onClose={closeDialog}
          onDone={() => navigate("/superadmin/customers")}
          title="Delete customer"
          subtitle={email}
          variant="danger"
          confirmLabel="Delete customer permanently"
          successMessage={`${email} deleted`}
          confirmText={customer.email}
          description={
            <div className="space-y-2">
              <p className="font-medium text-red-700 dark:text-red-300">This can’t be undone.</p>
              <p>
                It deletes their account with their food and workout log, goals, weights, badges and communities they own.
                A gym or coach they belong to keeps its own record of them.
              </p>
              {appStoreLive && (
                <p>Deleting doesn’t stop Apple billing them: ask them to cancel in their Apple Account settings first.</p>
              )}
            </div>
          }
          action={({ reason }) => deleteUser({ userId: customer.user_id, confirmEmail: customer.email as string, reason })}
        />
      )}

      {dialog === "mfa" && (
        <ConfirmActionModal
          key="mfa"
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Reset MFA"
          subtitle={email}
          variant="warning"
          confirmLabel="Reset MFA"
          successMessage={`MFA reset for ${email}`}
          description={
            <p>
              This removes their authenticator and signs them out everywhere. Use it for a lost phone, after you’ve
              confirmed who is asking.
            </p>
          }
          action={({ reason }) => resetUserMfa(customer.user_id, reason)}
        />
      )}
    </div>
  );
}
