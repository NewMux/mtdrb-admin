import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import { FiArrowLeft, FiCopy } from "react-icons/fi";
import { SmartButton, SmartLoading } from "../../components/ui";
import AccessStateBadge from "../../components/superadmin/AccessStateBadge";
import KindBadge, { TestPurchaseBadge } from "../../components/superadmin/KindBadge";
import AddNoteForm from "../../components/superadmin/AddNoteForm";
import AuditList from "../../components/superadmin/AuditList";
import BusinessPageCard from "../../components/superadmin/BusinessPageCard";
import BusinessSettingsCard from "../../components/superadmin/BusinessSettingsCard";
import ChangeRoleModal from "../../components/superadmin/ChangeRoleModal";
import ConfirmActionModal from "../../components/superadmin/ConfirmActionModal";
import GrantAccessModal from "../../components/superadmin/GrantAccessModal";
import RevokeAccessModal from "../../components/superadmin/RevokeAccessModal";
import SignInHelpModal from "../../components/superadmin/SignInHelpModal";
import {
  banUser,
  deleteGym,
  deleteUser,
  fetchTenantDetail,
  resetUserMfa,
  suspendGym,
  unbanUser,
  unsuspendGym,
} from "../../api/platformAdmin";
import type { PlatformStaffMember } from "../../types/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import {
  businessKind,
  businessNoun,
  describeSource,
  formatDate,
  formatDateTime,
  formatRelativeDays,
  isAppStoreManaged,
  isPaddleManaged,
  isProTier,
  planLabel,
  renewalLabel,
} from "../../utils/platformAdmin";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <h2 className="mb-3 text-base font-semibold text-gray-900 dark:text-white text-start">{title}</h2>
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

type Dialog =
  | { kind: "grant" | "revoke" | "suspend" | "unsuspend" | "deleteGym" }
  | { kind: "ban" | "unban" | "mfa" | "role" | "deleteUser" | "help"; user: PlatformStaffMember };

const rowButtonClass =
  "rounded px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-900/30";
const rowDangerClass =
  "rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-900/30";

export default function TenantDetail() {
  const { tenantId = "" } = useParams<{ tenantId: string }>();
  const navigate = useNavigate();
  const { data, error, loading, refresh } = useRemoteData(() => fetchTenantDetail(tenantId), [tenantId]);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const stale = data && data.tenant.id !== tenantId;
  if ((!data || stale) && loading) return <SmartLoading message="Loading business…" />;

  if (!data || stale) {
    return (
      <div className="space-y-3 text-start">
        <Link to="/superadmin/tenants" className="text-sm text-sky-600 hover:underline dark:text-sky-400">
          ← Back to businesses
        </Link>
        <p className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300" role="alert">
          {error ?? "Business not found."}
        </p>
      </div>
    );
  }

  const { tenant, subscription, access_state: state, usage } = data;
  const kind = businessKind(tenant.kind);
  const noun = businessNoun(kind);
  const isTrainer = kind === "trainer";
  const paddleManaged = isPaddleManaged(subscription, state);
  const appStoreManaged = isAppStoreManaged(subscription, state);
  const hasAccess = state === "paid" || state === "complimentary" || state === "trialing" || state === "past_due";
  const target = { id: tenant.id, name: tenant.name, kind, subscription, accessState: state };
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const people = isTrainer ? count(usage.members, "client", "clients") : count(usage.members, "member", "members");
  const sessions = isTrainer ? count(usage.classes, "session", "sessions") : count(usage.classes, "class", "classes");
  const referenceLabel =
    subscription?.payment_provider === "apple"
      ? "RevenueCat customer"
      : subscription?.payment_provider === "paddle"
        ? "Paddle subscription"
        : "Reference";
  const renewalText = renewalLabel(subscription, state);
  const renewalDate =
    subscription?.payment_provider === "manual"
      ? subscription.current_period_end
      : (subscription?.ends_at ?? subscription?.cancel_at ?? subscription?.current_period_end ?? null);
  const renewal =
    renewalDate && (renewalText.startsWith("Renews") || renewalText.startsWith("Ends"))
      ? `${renewalText} (${formatRelativeDays(renewalDate)})`
      : renewalText;
  const suspension = data.suspension;
  const hasPlatformAdmin = data.staff.some((s) => s.is_platform_admin);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied");
    } catch {
      toast.error("Could not copy");
    }
  };

  const closeDialog = () => setDialog(null);
  const done = () => {
    setDialog(null);
    refresh();
  };
  const user = dialog && "user" in dialog ? dialog.user : null;

  return (
    <div className="space-y-6">
      <div className="text-start">
        <Link to="/superadmin/tenants" className="inline-flex items-center gap-1 text-sm text-sky-600 hover:underline dark:text-sky-400">
          <FiArrowLeft className="h-4 w-4" aria-hidden="true" /> Businesses
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-2xl font-bold text-gray-900 dark:text-white">{tenant.name}</h1>
              <KindBadge kind={kind} />
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400">Signed up {formatDate(tenant.created_at)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {suspension && (
              <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300">
                Suspended
              </span>
            )}
            <AccessStateBadge state={state} />
            {subscription?.is_test && <TestPurchaseBadge />}
            {!paddleManaged && !appStoreManaged && (
              <SmartButton size="sm" onClick={() => setDialog({ kind: "grant" })}>
                {state === "complimentary" ? "Change free access" : "Give free access"}
              </SmartButton>
            )}
            {state === "complimentary" && (
              <SmartButton size="sm" variant="danger" onClick={() => setDialog({ kind: "revoke" })}>
                End free access
              </SmartButton>
            )}
            {suspension ? (
              <SmartButton size="sm" variant="secondary" onClick={() => setDialog({ kind: "unsuspend" })}>
                Unsuspend {noun}
              </SmartButton>
            ) : (
              !hasPlatformAdmin && (
                <SmartButton size="sm" variant="warning" onClick={() => setDialog({ kind: "suspend" })}>
                  Suspend {noun}
                </SmartButton>
              )
            )}
            {!hasPlatformAdmin && (
              <SmartButton size="sm" variant="danger" onClick={() => setDialog({ kind: "deleteGym" })}>
                Delete {noun}
              </SmartButton>
            )}
          </div>
        </div>
        {suspension && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200" role="status">
            Suspended since {formatDate(suspension.suspended_at)}: {suspension.reason}. Its staff can’t sign in; their data is kept.
          </p>
        )}
        {hasPlatformAdmin && (
          <p className="mt-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-300">
            This {noun} includes a platform admin, so it can’t be suspended or deleted here.
          </p>
        )}
        {paddleManaged && (
          <p className="mt-3 rounded-lg bg-sky-50 p-3 text-sm text-sky-800 dark:bg-sky-900/20 dark:text-sky-200">
            This gym is still billed through Paddle (from before the App Store), so access can’t be changed here.
            Change or cancel the subscription in Paddle.
          </p>
        )}
        {appStoreManaged && (
          <p className="mt-3 rounded-lg bg-sky-50 p-3 text-sm text-sky-800 dark:bg-sky-900/20 dark:text-sky-200">
            This {noun} pays through the App Store (MTDRB Go), so access can’t be changed here. Only the person who
            subscribed can cancel it, in their Apple Account settings; refunds go through Apple.
            {subscription?.is_test && " This one is a test purchase (TestFlight or App Review): no real money."}
          </p>
        )}
        {error && (
          <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            Refresh failed: {error}
          </p>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Plan">
          {subscription ? (
            <dl className="divide-y divide-gray-100 dark:divide-gray-700">
              <Row label="Plan">
                <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                  {planLabel(subscription, kind)}
                  {subscription.is_test && <TestPurchaseBadge />}
                </span>
              </Row>
              <Row label="Paid through">{describeSource(subscription.payment_provider)}</Row>
              <Row label="Renews or ends">{renewal}</Row>
              {subscription.cancel_at && subscription.payment_provider !== "manual" && (
                <Row label="Renewal">Turned off by the subscriber</Row>
              )}
              {state === "past_due" && subscription.grace_until && (
                <Row label="Grace period until">{formatDate(subscription.grace_until)}</Row>
              )}
              <Row label="Analytics">{hasAccess && isProTier(subscription.plan_tier) ? "Included" : "Not included"}</Row>
              {subscription.payment_provider === "paddle" && subscription.amount != null && (
                <Row label="Billed">
                  {subscription.amount} {subscription.currency}
                </Row>
              )}
              {subscription.payment_provider === "paddle" && (subscription.extra_locations ?? 0) > 0 && (
                <Row label="Extra locations">{subscription.extra_locations}</Row>
              )}
              {subscription.payment_provider === "apple" && subscription.product_id && (
                <Row label="App Store product">
                  <code className="break-all text-xs">{subscription.product_id}</code>
                </Row>
              )}
              {subscription.trial_end && <Row label="Trial ends">{formatDate(subscription.trial_end)}</Row>}
              <Row label="Stored status">{subscription.status}</Row>
              {subscription.payment_reference && (
                <Row label={referenceLabel}>
                  <span className="inline-flex items-center gap-2">
                    <code className="break-all text-xs">{subscription.payment_reference}</code>
                    <button
                      type="button"
                      onClick={() => void copy(subscription.payment_reference as string)}
                      aria-label={`Copy ${referenceLabel}`}
                      className="rounded p-1 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
                    >
                      <FiCopy className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </span>
                </Row>
              )}
            </dl>
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-400 text-start">
              No plan yet. This {noun} signed up but hasn’t subscribed in MTDRB Go.
            </p>
          )}
        </Card>

        <Card title="Usage">
          <dl className="divide-y divide-gray-100 dark:divide-gray-700">
            <Row label={isTrainer ? "Clients" : "Members"}>
              {usage.members} ({usage.active_members} active)
            </Row>
            {!isTrainer && <Row label="Trainers">{usage.trainers}</Row>}
            {!isTrainer && <Row label="Branches">{usage.branches}</Row>}
            <Row label={isTrainer ? "Sessions" : "Classes"}>{usage.classes}</Row>
            <Row label="Last activity">{usage.last_activity_at ? formatDateTime(usage.last_activity_at) : "None yet"}</Row>
          </dl>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400 text-start">
            Counts only: {isTrainer ? "client" : "member"} details are never shown here.
          </p>
        </Card>
      </div>

      <BusinessSettingsCard tenantId={tenant.id} onChanged={refresh} />

      <BusinessPageCard business={tenant} onChanged={refresh} />

      <Card title={isTrainer ? "Account" : "Staff"}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <tr>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Email</th>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Role</th>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Status</th>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Last sign-in</th>
                <th scope="col" className="py-2 text-start font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {data.staff.map((s) => (
                <tr key={s.user_id}>
                  <td className="max-w-[16rem] truncate py-2 pe-4 text-gray-900 dark:text-gray-100" title={s.email}>{s.email}</td>
                  <td className="py-2 pe-4 capitalize text-gray-700 dark:text-gray-300">{s.role}</td>
                  <td className="whitespace-nowrap py-2 pe-4 text-gray-700 dark:text-gray-300">
                    {s.is_platform_admin
                      ? "Platform admin"
                      : s.banned
                        ? suspension
                          ? "Suspended"
                          : "Banned"
                        : s.email_confirmed === false
                          ? "Email not confirmed"
                          : "Active"}
                  </td>
                  <td className="whitespace-nowrap py-2 pe-4 text-gray-700 dark:text-gray-300">
                    {s.last_sign_in_at ? formatRelativeDays(s.last_sign_in_at) : "never"}
                  </td>
                  <td className="py-2">
                    {s.is_platform_admin ? (
                      <span className="text-xs text-gray-500 dark:text-gray-400">Managed in SQL</span>
                    ) : (
                      <div className="flex gap-1 whitespace-nowrap">
                        <button type="button" className={rowButtonClass} aria-label={`Change role for ${s.email}`} onClick={() => setDialog({ kind: "role", user: s })}>
                          Role
                        </button>
                        <button type="button" className={rowButtonClass} aria-label={`Sign-in help for ${s.email}`} onClick={() => setDialog({ kind: "help", user: s })}>
                          Sign-in help
                        </button>
                        {!suspension && (
                          <button
                            type="button"
                            className={rowButtonClass}
                            aria-label={`${s.banned ? "Unban" : "Ban"} ${s.email}`}
                            onClick={() => setDialog({ kind: s.banned ? "unban" : "ban", user: s })}
                          >
                            {s.banned ? "Unban" : "Ban"}
                          </button>
                        )}
                        <button type="button" className={rowButtonClass} aria-label={`Reset MFA for ${s.email}`} onClick={() => setDialog({ kind: "mfa", user: s })}>
                          Reset MFA
                        </button>
                        <button type="button" className={rowDangerClass} aria-label={`Delete ${s.email}`} onClick={() => setDialog({ kind: "deleteUser", user: s })}>
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Notes & activity">
        <AddNoteForm tenantId={tenant.id} onAdded={refresh} />
        <div className="mt-4">
          <AuditList entries={data.audit} emptyText="No changes or notes yet." />
        </div>
      </Card>

      <GrantAccessModal isOpen={dialog?.kind === "grant"} tenant={target} onClose={closeDialog} onDone={done} />
      <RevokeAccessModal isOpen={dialog?.kind === "revoke"} tenant={{ id: tenant.id, name: tenant.name }} onClose={closeDialog} onDone={done} />

      {dialog?.kind === "suspend" && (
        <ConfirmActionModal
          key="suspend"
          isOpen
          onClose={closeDialog}
          onDone={done}
          title={`Suspend ${noun}`}
          subtitle={tenant.name}
          variant="warning"
          confirmLabel={`Suspend ${noun}`}
          successMessage={`${tenant.name} suspended`}
          description={
            <div className="space-y-2">
              <p>
                Everyone who belongs only to this {noun} is signed out and blocked from signing in. Their data is kept,
                and you can unsuspend at any time. People who also belong to another business are not affected. Someone
                already signed in can keep working until their current session expires, which is at most an hour.
              </p>
              {appStoreManaged && (
                <p>
                  Suspending doesn’t stop Apple billing them: only the person who subscribed can cancel, in their Apple
                  ID settings.
                </p>
              )}
            </div>
          }
          action={({ reason }) => suspendGym(tenant.id, reason)}
        />
      )}

      {dialog?.kind === "unsuspend" && (
        <ConfirmActionModal
          key="unsuspend"
          isOpen
          onClose={closeDialog}
          onDone={done}
          title={`Unsuspend ${noun}`}
          subtitle={tenant.name}
          confirmLabel={`Unsuspend ${noun}`}
          successMessage={`${tenant.name} is active again`}
          description={
            <p>
              This lets the people the suspension blocked sign in again. Anyone banned for another reason stays banned.
            </p>
          }
          action={({ reason }) => unsuspendGym(tenant.id, reason)}
        />
      )}

      {dialog?.kind === "deleteGym" && (
        <ConfirmActionModal
          key="deleteGym"
          isOpen
          onClose={closeDialog}
          onDone={() => navigate("/superadmin/tenants")}
          title={`Delete ${noun}`}
          subtitle={tenant.name}
          variant="danger"
          confirmLabel={`Delete ${noun} permanently`}
          successMessage={`${tenant.name} deleted`}
          confirmText={tenant.name}
          caseSensitive
          option={{
            label: `Also delete the accounts of people who belong only to this ${noun}`,
            hint: "Leave this off to keep their accounts; they simply won’t belong to a business any more.",
          }}
          description={
            <div className="space-y-2">
              <p className="font-medium text-red-700 dark:text-red-300">This can’t be undone.</p>
              <p>
                It permanently deletes the {noun} with its {people}
                {isTrainer ? "" : `, ${count(usage.trainers, "trainer", "trainers")}`}, {sessions}, invoices, expenses,
                POS records, and the files uploaded to it.
              </p>
              {paddleManaged && (
                <p>
                  This gym is still billed through Paddle. Cancel its subscription there first, or the delete will be
                  refused.
                </p>
              )}
              {appStoreManaged && (
                <p>
                  This business pays through the App Store. Deleting does not stop Apple billing it: ask the person who
                  subscribed to cancel in their Apple Account settings first.
                </p>
              )}
            </div>
          }
          action={async ({ reason, option }) => {
            const { filesRemoved } = await deleteGym({ tenantId: tenant.id, confirmName: tenant.name, reason, deleteUsers: option });
            if (!filesRemoved) {
              toast.error(
                `${tenant.name} is deleted, but some files it uploaded are still in Supabase Storage, in folders named ${tenant.id}. Remove them there.`,
                { duration: 15_000 },
              );
            }
          }}
        />
      )}

      {user && dialog?.kind === "ban" && (
        <ConfirmActionModal
          key={`ban-${user.user_id}`}
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Ban user"
          subtitle={user.email}
          variant="warning"
          confirmLabel="Ban user"
          successMessage={`${user.email} banned`}
          description={
            <p>
              They are signed out everywhere and can’t sign in again until you unban them. Their data is kept.
            </p>
          }
          action={({ reason }) => banUser(user.user_id, reason)}
        />
      )}

      {user && dialog?.kind === "unban" && (
        <ConfirmActionModal
          key={`unban-${user.user_id}`}
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Unban user"
          subtitle={user.email}
          confirmLabel="Unban user"
          successMessage={`${user.email} unbanned`}
          description={<p>They will be able to sign in again.</p>}
          action={({ reason }) => unbanUser(user.user_id, reason)}
        />
      )}

      {user && dialog?.kind === "mfa" && (
        <ConfirmActionModal
          key={`mfa-${user.user_id}`}
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Reset MFA"
          subtitle={user.email}
          variant="warning"
          confirmLabel="Reset MFA"
          successMessage={`MFA reset for ${user.email}`}
          description={
            <p>
              This removes their authenticator and signs them out everywhere. At their next sign-in they set up a new
              authenticator. Use it for a lost phone, after you’ve confirmed who is asking.
            </p>
          }
          action={({ reason }) => resetUserMfa(user.user_id, reason)}
        />
      )}

      {user && dialog?.kind === "help" && (
        <SignInHelpModal
          key={`help-${user.user_id}`}
          user={{ id: user.user_id, email: user.email, emailConfirmed: user.email_confirmed !== false }}
          onClose={closeDialog}
          onDone={done}
        />
      )}

      {user && dialog?.kind === "role" && (
        <ChangeRoleModal
          key={`role-${user.user_id}`}
          isOpen
          onClose={closeDialog}
          onDone={done}
          tenant={{ id: tenant.id, name: tenant.name }}
          user={{ id: user.user_id, email: user.email, role: user.role }}
        />
      )}

      {user && dialog?.kind === "deleteUser" && (
        <ConfirmActionModal
          key={`delete-${user.user_id}`}
          isOpen
          onClose={closeDialog}
          onDone={done}
          title="Delete user"
          subtitle={user.email}
          variant="danger"
          confirmLabel="Delete user permanently"
          successMessage={`${user.email} deleted`}
          confirmText={user.email}
          description={
            <div className="space-y-2">
              <p className="font-medium text-red-700 dark:text-red-300">This can’t be undone.</p>
              <p>
                It deletes their account. Tasks, sales, returns and stock records they created are handed to this{" "}
                {noun}’s longest-standing other admin. If they are its only admin, promote someone else first, or
                delete the {noun}.
              </p>
            </div>
          }
          action={({ reason }) => deleteUser({ userId: user.user_id, confirmEmail: user.email, reason })}
        />
      )}
    </div>
  );
}
