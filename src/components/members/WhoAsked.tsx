import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FiSearch, FiUserCheck } from "react-icons/fi";
import { searchMembers } from "../../api/classRoster";
import { fetchRequestMatches, type RequestMatch } from "../../api/invites";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { ltr } from "../../utils/showDay";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { listed } from "../../utils/listText";

type Choice = Pick<RequestMatch, "memberId" | "name" | "phone" | "plan" | "same">;

/**
 * Whether somebody who asked to join is on the members' list already: those with the same
 * address, number or name, and a search for anybody else. Connecting is one press, so nobody
 * ends up on the list twice.
 */
export default function WhoAsked({ requestId, name, fromLink, busy, onConnect }: {
  requestId: string; name: string; fromLink: boolean; busy: boolean; onConnect: (memberId: string, memberName: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { tenantId } = useAuth();
  const { timezone } = useGymConfig().config;
  const [matches, setMatches] = useState<RequestMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Choice[] | null>(null);

  useEffect(() => {
    let live = true;
    // Without them the request can still be answered, and searching still works.
    fetchRequestMatches(requestId).then((m) => live && setMatches(m), () => live && setMatches([]));
    return () => { live = false; };
  }, [requestId]);

  useEffect(() => {
    const typed = term.trim();
    setFound(null);
    if (!searching || typed.length < 2 || !tenantId) return;
    let live = true;
    const timer = setTimeout(() => {
      searchMembers(tenantId, typed, toZonedDateString(new Date(), timezone), { notInApp: true }).then(
        (members) => live && setFound(members.map((m) => ({ memberId: m.id, name: m.name, phone: m.phone || null, plan: m.plan || null, same: [] }))),
        () => live && setFound([]),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [searching, term, tenantId, timezone]);

  if (!matches) return null;
  const list = (choices: Choice[]) => (
    <ul className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
      {choices.map((m) => (
        <li key={m.memberId} className="flex flex-wrap items-center justify-between gap-2 bg-gray-50 px-3 py-2 dark:bg-gray-800">
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900 dark:text-white">{m.name}</p>
            <p className="text-xs text-gray-600 dark:text-gray-400">
              {[m.plan, m.same.length > 0 ? listed(m.same.map((s) => t(`customers.requests.same.${s}`))) : m.phone && ltr(m.phone)].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button
            type="button" disabled={busy} onClick={() => onConnect(m.memberId, m.name)} aria-label={t("customers.requests.connectTo", { name, member: m.name })}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-sky-700 px-3 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50"
          >
            <FiUserCheck className="h-4 w-4" aria-hidden="true" />{t("customers.requests.connect")}
          </button>
        </li>
      ))}
    </ul>
  );
  // Somebody new from the marketplace who looks like nobody here: nothing to decide.
  if (matches.length === 0 && !fromLink) return null;
  return (
    <div className="space-y-2" data-testid="who-asked">
      <p className="text-sm font-medium text-gray-900 dark:text-white">
        {matches.length > 0 ? t("customers.requests.isThisOne", { count: matches.length }) : t("customers.requests.noMatch")}
      </p>
      {matches.length > 0 && list(matches)}
      {searching ? (
        <div className="space-y-2">
          <label htmlFor={`${id}-find`} className="sr-only">{t("customers.requests.findLabel")}</label>
          <input
            id={`${id}-find`} type="search" autoFocus maxLength={100} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t("customers.requests.findLabel")}
            className="w-full max-w-sm rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
          />
          <div role="status">
            {found && (found.length > 0 ? list(found) : <p className="text-sm text-gray-600 dark:text-gray-400">{t("customers.requests.findNone")}</p>)}
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setSearching(true)} className="inline-flex min-h-6 items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline dark:text-sky-400">
          <FiSearch className="h-4 w-4" aria-hidden="true" />{t(matches.length > 0 ? "customers.requests.findAnother" : "customers.requests.find")}
        </button>
      )}
    </div>
  );
}
