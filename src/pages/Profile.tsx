import React, { useEffect, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { FiSave } from "react-icons/fi";
import { useAuth } from "../contexts/AuthContext";
import ChangePasswordModal from "../components/auth/ChangePasswordModal";
import { AppleInput } from "../components/AppleStyleModal";
import { supabase } from "../supabaseClient";
import type { TourOutletContext } from "../components/ProductTour";

function splitName(fullName: string): { first: string; last: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

// ===== PROFILE PAGE =====
// Every staff member's own name and phone. Settings (admins only) has the same
// fields plus the sign-in email and photo; both save to the account itself.
export default function Profile() {
  const { user, userMetadata } = useAuth();
  const { t } = useTranslation();
  const outlet = useOutletContext<TourOutletContext | null>();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ?password=change is where an expired password sends people (AuthProvider.tsx).
  const [params, setParams] = useSearchParams();
  const changingPassword = params.get("password") === "change";
  const showPassword = (open: boolean) => setParams(open ? { password: "change" } : {}, { replace: true });

  useEffect(() => {
    const meta = user?.user_metadata ?? {};
    const name = splitName(String(meta.full_name || meta.name || ""));
    setFirstName(name.first);
    setLastName(name.last);
    setPhone(String(meta.phone || ""));
  }, [user]);

  if (!user) return null;

  const isAdmin = userMetadata?.role === "admin";

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!firstName.trim()) {
      setError(t("profilePage.firstNameRequired"));
      return;
    }
    setError(null);
    setSaving(true);
    const { error: saveError } = await supabase.auth.updateUser({
      data: {
        full_name: `${firstName.trim()} ${lastName.trim()}`.trim(),
        phone: phone.trim(),
      },
    });
    setSaving(false);
    if (saveError) {
      toast.error(t("toasts.profileSaveFailed"));
      return;
    }
    toast.success(t("toasts.profileSaved"));
  };

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <div className="text-start">
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{t("profilePage.title")}</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{t("profilePage.subtitle")}</p>
      </div>

      <form
        onSubmit={save}
        className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <AppleInput
            label={t("profilePage.firstName")}
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            error={error ?? undefined}
            autoComplete="given-name"
            required
          />
          <AppleInput
            label={t("profilePage.lastName")}
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            autoComplete="family-name"
          />
        </div>
        <AppleInput
          label={t("profilePage.phone")}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          type="tel"
          autoComplete="tel"
          dir="ltr"
        />
        <div className="text-start">
          <p className="block text-sm text-gray-700 dark:text-gray-300">{t("profilePage.email")}</p>
          <p className="mt-1 text-sm text-gray-900 dark:text-gray-100"><bdi dir="ltr">{user.email}</bdi></p>
          <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
            {isAdmin ? t("profilePage.emailHintAdmin") : t("profilePage.emailHint")}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {isAdmin ? (
            <Link
              to="/dashboard/settings?tab=profile"
              className="text-sm font-medium text-sky-700 dark:text-sky-400 hover:underline"
            >
              {t("profilePage.moreInSettings")}
            </Link>
          ) : (
            <span />
          )}
          <button type="submit" disabled={saving} className="btn btn-primary">
            <FiSave className="w-4 h-4" />
            <span>{saving ? t("profilePage.saving") : t("profilePage.saveChanges")}</span>
          </button>
        </div>
      </form>

      <section aria-labelledby="profile-password" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
        <div className="text-start">
          <h2 id="profile-password" className="text-base font-semibold text-gray-900 dark:text-white">{t("auth.password")}</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("settings.changePasswordDesc")}</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => showPassword(true)}>{t("settings.changePassword")}</button>
      </section>
      {changingPassword && <ChangePasswordModal onClose={() => showPassword(false)} />}

      {outlet && (
        <section
          aria-labelledby="profile-tour"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800"
        >
          <div className="text-start">
            <h2 id="profile-tour" className="text-base font-semibold text-gray-900 dark:text-white">{t("tour.profileTitle")}</h2>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("tour.profileBody")}</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={outlet.startTour}>{t("tour.start")}</button>
        </section>
      )}
    </div>
  );
}
