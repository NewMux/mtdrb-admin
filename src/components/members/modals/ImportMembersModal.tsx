import React from "react";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { FiDownload, FiUpload } from "react-icons/fi";
import { importMemberGoals } from "../../../api/memberGoals";
import { listActivePlans } from "../../../api/membershipPlans";
import { ownerTrainerId } from "../../../api/trainerBusiness";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { supabase } from "../../../supabaseClient";
import { exportCSV } from "../../../utils/exportData";
import { fetchAllRows } from "../../../utils/fetchAllRows";
import { importedMemberRow, memberFileTemplate, readMembersFile, type ImportedMember, type ImportProblem, type KnownMember } from "../../../utils/importedMember";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { describeError, formatDay } from "../goalFormat";

const PREVIEW_ROWS = 10;
/** At a time, so one refused line does not lose the rest and no request is too big. */
const BATCH = 50;

/** Adds the members in a CSV file: the columns Export writes, or the template's. */
export default function ImportMembersModal({ onClose, onImported }: { onClose: () => void; onImported: (count: number) => void }) {
  const { t, i18n } = useTranslation();
  const { tenantId } = useAuth();
  const { isTrainer } = useBusinessKind();
  const { timezone } = useGymConfig().config;
  const [fileName, setFileName] = React.useState("");
  const [members, setMembers] = React.useState<ImportedMember[]>([]);
  const [problems, setProblems] = React.useState<ImportProblem[]>([]);
  const [failure, setFailure] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const added = React.useRef(0);

  const readFile = async (file: File | undefined) => {
    if (!file || !tenantId) return;
    setBusy(true);
    setFailure("");
    setMembers([]);
    setProblems([]);
    setFileName(file.name);
    try {
      const [text, known] = await Promise.all([
        file.text(),
        fetchAllRows<KnownMember>((from, to) => supabase.from("members").select("first_name, last_name, email, phone").eq("tenant_id", tenantId).order("id").range(from, to)),
      ]);
      const read = readMembersFile(text, known);
      setMembers(read.members);
      setProblems(read.problems);
      if (!read.members.length && !read.problems.length) setFailure(t("members.importForm.empty"));
    } catch (error) {
      console.error("Reading the members file failed:", error);
      setFailure(t("members.importForm.failed", { reason: describeError(error, t) }));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!members.length || !tenantId) return;
    setBusy(true);
    setFailure("");
    const left: ImportedMember[] = [];
    const reasons = new Set<string>();
    let goalsFailed: unknown = null;
    let count = 0;
    try {
      const today = toZonedDateString(new Date(), timezone);
      const [coachId, plans] = await Promise.all([isTrainer ? ownerTrainerId(tenantId) : null, listActivePlans(tenantId)]);
      for (let at = 0; at < members.length; at += BATCH) {
        const batch = members.slice(at, at + BATCH);
        const { data, error } = await supabase.from("members").insert(batch.map((m) => importedMemberRow(m, { tenantId, coachId, today, plans }))).select("id");
        if (error) {
          reasons.add(error.message);
          left.push(...batch);
          continue;
        }
        count += batch.length;
        // The file's goals become each member's first goal (member_main_goal_import).
        if (batch.some((m) => m.goals.length)) await importMemberGoals(data.map((m) => m.id)).catch((e: unknown) => (goalsFailed = e));
      }
    } catch (error) {
      reasons.add(describeError(error, t));
      if (!count) left.push(...members);
    }
    added.current += count;
    setBusy(false);
    if (goalsFailed) toast.error(t("toasts.goalNotSaved", { message: describeError(goalsFailed, t) }));
    if (!reasons.size) return onImported(added.current);
    // Stay open with the ones that are left, so trying again doesn't add the rest twice.
    setMembers(left);
    const reason = [...reasons].join("; ");
    setFailure(count ? t("members.importForm.partly", { added: count, left: left.length, reason }) : t("members.importForm.failed", { reason }));
  };

  const close = () => (added.current ? onImported(added.current) : onClose());
  const th = "px-3 py-2 text-start text-xs font-medium text-gray-600 dark:text-gray-300";
  const td = "whitespace-nowrap px-3 py-2 text-gray-900 dark:text-gray-100";

  return (
    <UnifiedModal
      isOpen
      onClose={() => !busy && close()}
      title={t("members.importMembers")}
      subtitle={t("members.uploadCsvFile")}
      maxWidth="3xl"
      footer={
        <>
          <SmartButton variant="secondary" onClick={close} disabled={busy}>
            {t("common.cancel")}
          </SmartButton>
          <SmartButton onClick={() => void run()} loading={busy} disabled={!members.length || busy}>
            {members.length ? t("members.importForm.import", { count: members.length }) : t("members.import")}
          </SmartButton>
        </>
      }
    >
      <div className="space-y-5 text-start text-sm text-gray-700 dark:text-gray-300">
        <div className="flex flex-wrap items-center gap-3">
          <label className="btn btn-secondary cursor-pointer focus-within:ring-2 focus-within:ring-blue-500">
            <FiUpload className="h-4 w-4" aria-hidden="true" />
            {t("common.chooseFile")}
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                void readFile(e.target.files?.[0]);
                // So choosing the same file again, once it is corrected, is read again.
                e.target.value = "";
              }}
            />
          </label>
          <SmartButton variant="ghost" icon={<FiDownload className="h-4 w-4" />} onClick={() => exportCSV(memberFileTemplate(i18n.language === "ar" ? "ar" : "en"), "members-template")}>
            {t("members.downloadTemplate")}
          </SmartButton>
          {fileName && <span className="font-medium text-gray-900 dark:text-white">{fileName}</span>}
        </div>
        <p>{t("members.importForm.help")}</p>

        {failure && (
          <p role="alert" className="text-red-700 dark:text-red-300">
            {failure}
          </p>
        )}
        {problems.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            <h3 className="font-medium">{t("members.importForm.skipped", { count: problems.length })}</h3>
            <ul className="mt-1 max-h-32 list-inside list-disc overflow-y-auto text-xs" tabIndex={0}>
              {problems.map((p) => (
                <li key={p.line}>{t(`members.importForm.row.${p.reason}`, { line: p.line })}</li>
              ))}
            </ul>
          </div>
        )}
        {members.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-semibold text-gray-900 dark:text-white">{t("members.importForm.ready", { count: members.length })}</h3>
            <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700" tabIndex={0}>
              <table className="w-full">
                <thead className="bg-gray-50 dark:bg-gray-800">
                  <tr>
                    <th className={th}>{t("members.importForm.name")}</th>
                    <th className={th}>{t("members.importForm.contact")}</th>
                    <th className={th}>{t("membershipPlans.title")}</th>
                    <th className={th}>{t("members.importForm.until")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {members.slice(0, PREVIEW_ROWS).map((m, i) => (
                    <tr key={i}>
                      <td className={td}>{m.name}</td>
                      <td className={td}><bdi dir="ltr">{m.email || m.phone}</bdi></td>
                      <td className={td}>{m.plan || t("membershipPlans.noPlan")}</td>
                      <td className={td}>{m.ends ? formatDay(m.ends, i18n.language) : t("members.importForm.noEnd")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {members.length > PREVIEW_ROWS && <p className="text-xs text-gray-600 dark:text-gray-400">{t("members.importForm.firstTen", { count: members.length })}</p>}
          </div>
        )}
      </div>
    </UnifiedModal>
  );
}
