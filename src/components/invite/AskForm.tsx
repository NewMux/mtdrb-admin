import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { askBusiness, inviteErrorKey, type InviteErrorKey, type InviteResult } from "../../api/invites";
import { field, label, primary, problem } from "./styles";

/**
 * For somebody whose email address is on no member of the business: their name and number,
 * so staff can find them on the list and connect them.
 */
export default function AskForm({ code, name, email, first, last, onDone, onRefused }: {
  code: string; name: string; email: string; first: string; last: string;
  onDone: (result: InviteResult) => void; onRefused: (key: InviteErrorKey) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [form, setForm] = useState({ firstName: first, lastName: last, phone: "" });
  const [error, setError] = useState<InviteErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!form.firstName.trim()) {
      setError("name");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await askBusiness(code, { firstName: form.firstName.trim(), lastName: form.lastName.trim(), phone: form.phone.trim() }));
    } catch (err) {
      const key = inviteErrorKey(err);
      setError(key);
      onRefused(key);
      setBusy(false);
    }
  };

  const bad = (key: InviteErrorKey) => (error === key ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {});
  return (
    <form onSubmit={(e) => void submit(e)} noValidate data-testid="invite-ask">
      <h2 className="text-lg font-semibold">{t("invite.ask.title", { name })}</h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-600">{t("invite.ask.body", { name, email })}</p>
      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-first`} className={label}>{t("invite.form.firstName")}</label>
            <input id={`${id}-first`} className={field} autoComplete="given-name" maxLength={80} required value={form.firstName} onChange={set("firstName")} {...bad("name")} />
          </div>
          <div>
            <label htmlFor={`${id}-last`} className={label}>{t("invite.form.lastName")}</label>
            <input id={`${id}-last`} className={field} autoComplete="family-name" maxLength={80} value={form.lastName} onChange={set("lastName")} />
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-phone`} className={label}>{t("invite.ask.phone")}</label>
          <input
            id={`${id}-phone`} type="tel" inputMode="tel" dir="ltr" autoComplete="tel" maxLength={40} className={`${field} rtl:text-right`}
            value={form.phone} onChange={set("phone")} {...bad("phone")}
          />
          <p className="mt-1 text-xs text-gray-600">{t("invite.ask.phoneHint", { name })}</p>
        </div>
      </div>
      {error && <p id={`${id}-error`} role="alert" className={`mt-4 ${problem}`}>{t(`invite.errors.${error}`)}</p>}
      <button type="submit" disabled={busy} className={`mt-5 ${primary}`}>{t(busy ? "invite.ask.sending" : "invite.ask.send")}</button>
      <p className="mt-3 text-xs leading-relaxed text-gray-600">{t("invite.ask.privacy", { name })}</p>
    </form>
  );
}
