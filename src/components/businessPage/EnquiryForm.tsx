import { useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiCheck } from "react-icons/fi";
import { enquiryErrorKey, sendEnquiry, type EnquiryErrorKey } from "../../api/businessPages";
import type { BusinessPage, PageSource } from "../../utils/businessPage";
import { clockTime, dayName } from "./format";
import { WhatsAppButton } from "./WhatsAppButton";

const field =
  "mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-base text-gray-900 placeholder:text-gray-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200";
const label = "block text-sm font-medium text-gray-800";

/** "plan:<id>", "class:<id>" or "" for joining in general. */
export type Topic = string;

/**
 * Asks the business about joining, with no account. What is sent becomes a lead on their
 * list; the answer comes from them, not from this page.
 */
export function EnquiryForm({ page, source, topic, onTopic, nameRef }: {
  page: BusinessPage;
  source: PageSource;
  topic: Topic;
  onTopic: (topic: Topic) => void;
  nameRef: React.RefObject<HTMLInputElement>;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [form, setForm] = useState({ name: "", phone: "", email: "", message: "" });
  // Left empty by people, who never see it; filled in by programs that fill in everything.
  const trap = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<EnquiryErrorKey | null>(null);
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state === "sending") return;
    const problem: EnquiryErrorKey | null = !form.name.trim() ? "lead_name" : !form.phone.trim() && !form.email.trim() ? "lead_contact" : null;
    setError(problem);
    if (problem) return;
    if (trap.current?.value) {
      setState("sent");
      return;
    }
    setState("sending");
    try {
      const [kind, chosen] = topic.split(":");
      await sendEnquiry(page.handle, {
        name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim(), message: form.message.trim(),
        planId: kind === "plan" ? chosen : null, classId: kind === "class" ? chosen : null,
      }, source);
      setState("sent");
    } catch (err) {
      setError(enquiryErrorKey(err));
      setState("writing");
    }
  };

  if (!page.accepting) {
    return (
      <div className="rounded-3xl border border-gray-200 bg-white p-6">
        <h2 className="text-lg font-semibold">{t("businessPage.form.closedTitle")}</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{t("businessPage.form.closedBody", { name: page.name })}</p>
      </div>
    );
  }

  if (state === "sent") {
    return (
      <div role="status" className="rounded-3xl border border-gray-200 bg-white p-6 text-center" data-testid="enquiry-sent">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-green-800">
          <FiCheck className="h-6 w-6" aria-hidden="true" />
        </span>
        <h2 className="mt-4 text-lg font-semibold">{t("businessPage.form.sentTitle")}</h2>
        <p className="mt-1 text-[15px] leading-relaxed text-gray-600">{t("businessPage.form.sentBody", { name: page.name })}</p>
        {page.whatsapp && (
          <>
            <p className="mt-4 text-sm text-gray-600">{t("businessPage.form.sentWhatsapp")}</p>
            <WhatsAppButton page={page} source={source} className="mt-2" />
          </>
        )}
        <button
          type="button" className="mt-4 block w-full text-sm font-medium text-blue-700 underline-offset-2 hover:underline"
          onClick={() => { setForm((f) => ({ ...f, message: "" })); onTopic(""); setState("writing"); }}
        >
          {t("businessPage.form.another")}
        </button>
      </div>
    );
  }

  const bad = (...keys: EnquiryErrorKey[]) => (error && keys.includes(error) ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {});
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="relative rounded-3xl border border-gray-200 bg-white p-6">
      <h2 className="text-lg font-semibold">{t("businessPage.form.title")}</h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-600">{t("businessPage.form.intro", { name: page.name })}</p>
      <div className="mt-5 space-y-4">
        <div>
          <label htmlFor={`${id}-name`} className={label}>{t("businessPage.form.name")}</label>
          <input ref={nameRef} id={`${id}-name`} className={field} autoComplete="name" maxLength={120} required value={form.name} onChange={set("name")} {...bad("lead_name")} />
        </div>
        <div>
          <label htmlFor={`${id}-phone`} className={label}>{t("businessPage.form.phone")}</label>
          <input
            id={`${id}-phone`} type="tel" inputMode="tel" dir="ltr" autoComplete="tel" maxLength={40}
            className={`${field} rtl:text-right`} value={form.phone} onChange={set("phone")} {...bad("lead_phone", "lead_contact")}
          />
        </div>
        <div>
          <label htmlFor={`${id}-email`} className={label}>{t("businessPage.form.email")}</label>
          <input
            id={`${id}-email`} type="email" inputMode="email" dir="ltr" autoComplete="email" maxLength={200}
            className={`${field} rtl:text-right`} value={form.email} onChange={set("email")} {...bad("lead_email", "lead_contact")}
          />
          <p className="mt-1 text-xs text-gray-600">{t("businessPage.form.contactHint")}</p>
        </div>
        {(page.plans.length > 0 || page.classes.length > 0) && (
          <div>
            <label htmlFor={`${id}-topic`} className={label}>{t("businessPage.form.topic")}</label>
            <select id={`${id}-topic`} className={field} value={topic} onChange={(e) => onTopic(e.target.value)} {...bad("page_choice")}>
              <option value="">{t("businessPage.form.general")}</option>
              {page.plans.length > 0 && (
                <optgroup label={t("businessPage.plans.title")}>
                  {page.plans.map((p) => <option key={p.id} value={`plan:${p.id}`}>{p.name}</option>)}
                </optgroup>
              )}
              {page.classes.length > 0 && (
                <optgroup label={t("businessPage.classes.title")}>
                  {page.classes.map((c) => (
                    <option key={c.id} value={`class:${c.id}`}>
                      {`${c.name}, ${dayName(c.startsAt, i18n.language, page.timeZone)}, ${clockTime(c.startsAt, i18n.language, page.timeZone)}`}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-message`} className={label}>{t("businessPage.form.message")}</label>
          <textarea id={`${id}-message`} rows={3} maxLength={500} className={field} value={form.message} onChange={set("message")} {...bad("lead_note", "page_links")} />
        </div>
        <div aria-hidden="true" className="sr-only">
          <label htmlFor={`${id}-website`}>Website</label>
          <input ref={trap} id={`${id}-website`} name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>
      </div>
      {error && <p id={`${id}-error`} role="alert" className="mt-4 text-sm font-medium text-red-700">{t(`businessPage.errors.${error}`)}</p>}
      <button
        type="submit" disabled={state === "sending"}
        className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-blue-600 px-5 text-base font-semibold text-white transition-colors hover:bg-blue-700 disabled:bg-blue-800"
      >
        {t(state === "sending" ? "businessPage.form.sending" : "businessPage.form.send")}
      </button>
      <p className="mt-3 text-xs leading-relaxed text-gray-600">
        {t("businessPage.form.privacy", { name: page.name })}{" "}
        <Link to="/privacy" className="font-medium text-blue-700 underline underline-offset-2">{t("businessPage.form.privacyLink")}</Link>
      </p>
    </form>
  );
}
