import { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { deleteLead, LEAD_SOURCES, leadErrorKey, saveLead, type Lead, type LeadInput, type LeadSource } from "../../api/leads";
import { listActivePlans } from "../../api/membershipPlans";
import { useAuth } from "../../contexts/AuthContext";
import { useRemoteData } from "../../hooks/useRemoteData";
import { AppleInput, AppleSelect, AppleTextarea } from "../AppleStyleModal";
import { SmartButton } from "../ui/DesignSystem";
import { UnifiedModal } from "../ui/UnifiedModal";

const toInput = (l: Lead | null): LeadInput => ({
  firstName: l?.firstName ?? "", lastName: l?.lastName ?? "", phone: l?.phone ?? "", email: l?.email ?? "",
  source: l?.source ?? "walk_in", planId: l?.planId ?? "", note: l?.note ?? "", nextOn: l?.nextOn ?? "",
});

/** Writes down someone who asked, or changes what is known about them. */
export default function LeadModal({ lead, onClose, onDone }: { lead: Lead | null; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  const plans = useRemoteData(async () => (tenantId ? await listActivePlans(tenantId) : []), [tenantId]).data ?? [];
  const [form, setForm] = useState(() => toInput(lead));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const set = <K extends keyof LeadInput>(key: K, value: LeadInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setProblem(null);
  };
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      onDone();
    } catch (err) {
      setProblem(t(`leads.errors.${leadErrorKey(err)}`));
      setBusy(false);
    }
  };
  const save = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!busy) void run(() => saveLead(lead?.id ?? null, form), t("toasts.leadSaved"));
  };
  // A plan that was closed since still shows as what they asked for.
  const known = !form.planId || plans.some((p) => p.id === form.planId);

  return (
    <UnifiedModal
      isOpen onClose={onClose} title={t(lead ? "leads.edit" : "leads.add")} maxWidth="md"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>{t("common.cancel")}</SmartButton>
          <SmartButton variant="primary" onClick={() => save()} loading={busy}>{t("common.save")}</SmartButton>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <AppleInput label={t("leads.fields.firstName")} required maxLength={80} autoComplete="off" value={form.firstName} onChange={(e) => set("firstName", e.target.value)} />
          <AppleInput label={t("leads.fields.lastName")} maxLength={80} autoComplete="off" value={form.lastName} onChange={(e) => set("lastName", e.target.value)} />
          <AppleInput label={t("leads.fields.phone")} type="tel" dir="ltr" maxLength={40} autoComplete="off" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          <AppleInput label={t("leads.fields.email")} type="email" dir="ltr" maxLength={200} autoComplete="off" value={form.email} onChange={(e) => set("email", e.target.value)} />
          <AppleSelect label={t("leads.fields.source")} value={form.source} onChange={(e) => set("source", e.target.value as LeadSource)}>
            {LEAD_SOURCES.map((s) => <option key={s} value={s}>{t(`leads.sources.${s}`)}</option>)}
          </AppleSelect>
          <AppleSelect label={t("leads.fields.plan")} value={form.planId} onChange={(e) => set("planId", e.target.value)}>
            <option value="">{t("leads.noPlan")}</option>
            {!known && <option value={form.planId}>{lead?.plan ?? "…"}</option>}
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </AppleSelect>
          <AppleInput label={t("leads.fields.nextOn")} type="date" value={form.nextOn} onChange={(e) => set("nextOn", e.target.value)} />
        </div>
        <AppleTextarea label={t("leads.fields.note")} rows={3} maxLength={1000} value={form.note} onChange={(e) => set("note", e.target.value)} />
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
        {problem && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{problem}</p>}
        {lead && (deleting ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-900 dark:bg-red-900/30 dark:text-red-100">
            <span className="min-w-0 flex-1">{t("leads.deleteConfirm", { name: lead.name })}</span>
            <SmartButton variant="secondary" size="sm" onClick={() => setDeleting(false)} disabled={busy}>{t("common.cancel")}</SmartButton>
            <SmartButton variant="danger" size="sm" disabled={busy} onClick={() => void run(() => deleteLead(lead.id), t("toasts.leadDeleted"))}>{t("common.delete")}</SmartButton>
          </div>
        ) : (
          <button type="button" className="text-sm font-medium text-red-700 hover:underline dark:text-red-300" onClick={() => setDeleting(true)}>{t("leads.delete")}</button>
        ))}
      </form>
    </UnifiedModal>
  );
}
