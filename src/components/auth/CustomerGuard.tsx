import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { supabase } from "../../supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { useRemoteData } from "../../hooks/useRemoteData";
import { customerAreaRedirect, isFailedAuthLink } from "../../utils/customerArea";

type Answer = { userId: string; redirect: string | null };

/**
 * Who sees the customer area (/me). Signed out: the sign-in page, and back here
 * afterwards. Staff: their dashboard. A platform owner: the console. Everyone else,
 * whatever they signed up as, sees their own customer data, and nothing here ever
 * makes a business. This picks a screen only: the portal_* functions answer for the
 * signed-in person alone.
 */
export default function CustomerGuard({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();
  const userId = user?.id ?? null;

  const check = useRemoteData<Answer | null>(async () => {
    if (!userId) return null;
    // Asked directly, not through fetchMyStaffAccess(): that one reads a failed call as
    // "no limits", and a failure here must show "try again" rather than the wrong screen.
    const [access, platform] = await Promise.all([supabase.rpc("my_staff_access"), supabase.rpc("platform_admin_status")]);
    if (access.error) throw new Error(access.error.message);
    if (platform.error) throw new Error(platform.error.message);
    return { userId, redirect: customerAreaRedirect(access.data, platform.data) };
  }, [userId]);

  if (!isLoading && !user) {
    return <Navigate to="/login" state={{ from: location, linkExpired: isFailedAuthLink(location.hash) }} replace />;
  }

  if (user && check.error) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 px-6 dark:bg-gray-900">
        <div className="max-w-sm text-center">
          <h1 className="mb-2 text-xl font-semibold text-gray-900 dark:text-white">{t("portal.guard.errorTitle")}</h1>
          <p className="mb-6 text-gray-600 dark:text-gray-400">{t("portal.guard.errorBody")}</p>
          <button type="button" onClick={check.refresh} className="rounded-xl bg-accent px-5 py-2.5 font-medium text-on-accent hover:bg-accent-hover">
            {t("portal.retry")}
          </button>
        </div>
      </main>
    );
  }

  // An answer for whoever was signed in before is not an answer for this person.
  if (isLoading || !check.data || check.data.userId !== userId) {
    return (
      <div role="status" className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-900">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-accent border-t-accent" aria-hidden="true" />
        <span className="sr-only">{t("common.loading")}</span>
      </div>
    );
  }
  if (check.data.redirect) return <Navigate to={check.data.redirect} replace />;
  return <>{children}</>;
}
