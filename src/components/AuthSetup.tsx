import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { supabase, IS_MOCK_MODE } from "../supabaseClient";
import { FiAlertTriangle } from "react-icons/fi";
import { fetchPlatformAdminStatus } from "../api/platformAdmin";
import { setupKindFor } from "../utils/ensureGym";
import { CUSTOMER_AREA_PATH } from "../utils/customerArea";
import { needsGymOnboarding } from "../api/onboarding";
import { mayInterruptForOnboarding, ONBOARDING_PATH } from "../utils/gymOnboarding";

/** Where an account without a business goes from the dashboard: a customer to their own area, anyone else to /welcome. */
const homeWithoutBusiness = (user: Parameters<typeof setupKindFor>[0]): string =>
  setupKindFor(user) === "app_customer" ? CUSTOMER_AREA_PATH : "/welcome";

interface AuthSetupProps {
  children: React.ReactNode;
}

const AuthSetup = ({ children }: AuthSetupProps) => {
  const [isSetupComplete, setIsSetupComplete] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { t } = useTranslation();
  // Held in a ref so the run-once setup effect below keeps its [] dependencies.
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    let cancelled = false;

    const finishSetup = () => {
      if (cancelled) return;
      setIsSetupComplete(true);
      setIsLoading(false);
    };

    // A paid gym whose set-up was never finished goes to the wizard first, however its
    // admin got here: a bookmark, a restored session, or straight from subscribing.
    const goToOnboarding = async (
      user: Parameters<typeof needsGymOnboarding>[0]["user"],
      membership: { tenant_id: string; role: string },
    ): Promise<boolean> => {
      if (!mayInterruptForOnboarding(window.location.pathname)) return false;
      const unfinished = await needsGymOnboarding({ tenantId: membership.tenant_id, role: membership.role, user });
      if (unfinished && !cancelled) navigateRef.current(ONBOARDING_PATH, { replace: true });
      return unfinished;
    };

    // Skip backend setup on localhost (frontend-only dev mode), except the routing
    // below: a demo account without a business goes to /me or /welcome, as a real one does.
    if (IS_MOCK_MODE) {
      void (async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: membership } = await supabase
            .from("memberships")
            .select("tenant_id, role")
            .eq("user_id", user.id)
            .maybeSingle();
          if (!membership && setupKindFor(user) !== "gym") {
            if (!cancelled) navigateRef.current(homeWithoutBusiness(user), { replace: true });
            return;
          }
          if (membership && (await goToOnboarding(user, membership))) return;
        }
        finishSetup();
      })();
      return () => {
        cancelled = true;
      };
    }

    const failSetup = (message: string) => {
      if (cancelled) return;
      setError(message);
      setIsLoading(false);
    };

    // Safety net if Supabase calls hang
    const timeoutId = setTimeout(() => {
      if (cancelled) return;
      console.error(
        "AuthSetup - TIMEOUT: Setup took too long, forcing completion",
      );
      finishSetup();
    }, 5000);

    const setupUserMembership = async () => {
      try {
        // Test Supabase connection first
        try {
          const connectionPromise = supabase
            .from("tenants")
            .select("id")
            .limit(1);

          const { error: pingError } = await connectionPromise;
          if (pingError) {
            throw new Error(
              "Database connection failed. Please check your internet connection and try again.",
            );
          }
        } catch (pingError) {
          console.error("Connection test failed:", pingError);
          throw new Error(
            "Unable to connect to the server. Please check your internet connection.",
          );
        }

        // First, check if there's an active session
        // Retry a few times if no session is found (session might be establishing after login)
        let sessionData = await supabase.auth.getSession();
        let retryCount = 0;
        const maxRetries = 3;
        
        while (!sessionData.data?.session && retryCount < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 500)); // Wait 500ms
          sessionData = await supabase.auth.getSession();
          retryCount++;
        }
        
        // If no session after retries, complete setup successfully (user is not logged in)
        // This is expected for public routes or when user hasn't logged in yet
        if (!sessionData.data?.session) {
          finishSetup();
          clearTimeout(timeoutId);
          return;
        }
        
        // If there's a session, try to refresh it if it's close to expiring
        if (sessionData.data?.session && !sessionData.error) {
          const expiresAt = sessionData.data.session.expires_at;
          const now = Math.floor(Date.now() / 1000);
          const timeUntilExpiry = expiresAt ? expiresAt - now : 0;
          
          // Refresh if session expires in less than 5 minutes
          if (timeUntilExpiry < 300) {
            const { error: refreshError } = await supabase.auth.refreshSession();
            if (refreshError) {
              console.warn("Session refresh failed:", refreshError);
              // Continue anyway - the session might still be valid
            }
          }
        }

        // Now try to get the user
        let userResult = await supabase.auth.getUser();
        let user = userResult.data?.user;
        let userError = userResult.error;

        // If getUser failed, try to recover
        if (userError) {
          // Log the actual error for debugging
          console.error("getUser() error:", userError);
          
          // Provide more specific error messages based on error type
          const errorMessage = userError.message?.toLowerCase() || "";
          
          // If it's a token/session error and we have a session, try refreshing
          if ((errorMessage.includes("jwt") || errorMessage.includes("token") || errorMessage.includes("expired")) && sessionData.data?.session) {
            // Try refreshing the session
            const { error: refreshError } = await supabase.auth.refreshSession();
            if (!refreshError) {
              // Retry getUser after refresh
              userResult = await supabase.auth.getUser();
              user = userResult.data?.user;
              userError = userResult.error;
            }
          }
          
          // If we still have an error after retry, throw appropriate error
          if (userError) {
            const retryErrorMessage = userError.message?.toLowerCase() || "";
            if (retryErrorMessage.includes("jwt") || retryErrorMessage.includes("token") || retryErrorMessage.includes("expired")) {
              throw new Error(
                "Your session has expired. Please log in again.",
              );
            } else if (retryErrorMessage.includes("network") || retryErrorMessage.includes("fetch")) {
              throw new Error(
                "Network error. Please check your internet connection and try again.",
              );
            } else {
              // Generic error with more context
              throw new Error(
                `Unable to verify your account: ${userError.message || "Please try logging in again."}`,
              );
            }
          }
        }

        if (!user) {
          finishSetup();
          clearTimeout(timeoutId);
          return;
        }

        // Check if user already has a membership
        const { data: existingMembership, error: membershipError } =
          await supabase
            .from("memberships")
            .select("id, tenant_id, role")
            .eq("user_id", user.id)
            .single();

        if (membershipError && membershipError.code !== "PGRST116") {
          console.error("Error checking membership:", membershipError);
          throw new Error(
            "Unable to verify your membership. Please try again.",
          );
        }

        if (existingMembership) {
          clearTimeout(timeoutId);
          if (await goToOnboarding(user, existingMembership)) return;
          finishSetup();
          return;
        }

        // The platform owner has no gym on purpose. Sending them down the
        // tenant-creation path below would silently create a stray "My Gym"
        // that then pollutes tenant lists and KPIs, so route them to the
        // console instead. This is routing only, not a security boundary (the
        // database gates every platform_* RPC), so a failed check falls
        // through to the normal behaviour.
        try {
          const platformStatus = await fetchPlatformAdminStatus();
          if (platformStatus !== "not_admin") {
            clearTimeout(timeoutId);
            if (!cancelled) {
              navigateRef.current("/superadmin", { replace: true });
            }
            return;
          }
        } catch (platformError) {
          console.warn("AuthSetup: platform admin check failed", platformError);
        }

        // Only an account that signed up here as a gym gets one made by opening
        // the dashboard. A personal trainer, a customer's MTDRB Go account and an
        // account that says neither go to /welcome, which sets up a trainer's
        // business or asks, except a customer, whose account is at /me: they used to be given
        // a stray "My Gym" here, which also made an app customer a gym's staff.
        if (setupKindFor(user) !== "gym") {
          clearTimeout(timeoutId);
          if (!cancelled) {
            navigateRef.current(homeWithoutBusiness(user), { replace: true });
          }
          return;
        }

        // A user without a membership may create only a new organization for
        // their own account. The database RPC ignores caller-supplied roles,
        // rejects users who already belong to an organization, and creates the
        // tenant and initial admin membership atomically. Never attach a user
        // to a tenant from browser-controlled user metadata.
        const gymName = user.user_metadata?.gym_name || "My Gym";
        const { data: newTenantId, error: newTenantError } = await supabase.rpc(
          "create_tenant_with_membership",
          {
            p_tenant_name: gymName,
            p_user_role: "admin",
            p_tenant_metadata: {
              has_plans: false,
              has_trainers: false,
              has_classes: false,
            },
          },
        );

        if (newTenantError?.hint === "paused") throw new Error(i18n.t("auth.signupsPaused"));
        if (newTenantError || !newTenantId) {
          console.error("Error creating tenant:", newTenantError);
          throw new Error("Unable to create your organization. Please try again.");
        }

        finishSetup();
        clearTimeout(timeoutId);
      } catch (err) {
        console.error("AuthSetup error:", err);
        failSetup(
          (err as Error).message ||
            "An unexpected error occurred. Please try again.",
        );
        clearTimeout(timeoutId);
      }
    };

    // Simplified: Run setup immediately
    // Check for session first, if no session, complete immediately
    const runSetup = async () => {
      try {
        // First check if there's a session
        const { data: { session } } = await supabase.auth.getSession();
        
        if (!session) {
          finishSetup();
          clearTimeout(timeoutId);
          return;
        }

        const {
          data: { user },
          error: getUserError,
        } = await supabase.auth.getUser();

        if (getUserError) {
          const errorMessage = getUserError.message?.toLowerCase() || "";
          if (errorMessage.includes("session missing") || errorMessage.includes("auth session")) {
            finishSetup();
            clearTimeout(timeoutId);
            return;
          }
          console.warn("AuthSetup: getUser() error, continuing:", getUserError);
        }

        // Membership and role are resolved from the database. Do not repair or
        // copy tenant/role values from user_metadata in the browser.
        if (user) {
          await setupUserMembership();
        } else {
          finishSetup();
          clearTimeout(timeoutId);
        }
      } catch (err) {
        console.error("AuthSetup runSetup error:", err);
        failSetup((err as Error).message || "An unexpected error occurred.");
        clearTimeout(timeoutId);
      }
    };

    runSetup();

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-white">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
          <p className="text-blue-700">{t("authSetup.working")}</p>
        </div>
      </div>
    );
  }

  if (error) {
    const isSessionError = error.toLowerCase().includes("session") || 
                          error.toLowerCase().includes("log in") ||
                          error.toLowerCase().includes("expired");
    
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-white">
        <div className="text-center max-w-md p-8 bg-white rounded-3xl shadow-lg">
          <FiAlertTriangle className="w-8 h-8 text-red-500 mx-auto mb-3" />
          <h1 className="text-xl font-bold text-red-600 mb-4">
            {isSessionError ? t("authSetup.sessionTitle") : t("authSetup.connectionTitle")}
          </h1>
          <p className="text-gray-700 mb-2">{isSessionError ? t("authSetup.sessionBody") : t("authSetup.connectionBody")}</p>
          <p className="text-xs text-gray-600 mb-6" dir="auto">{error}</p>
          <div className="flex gap-3 justify-center">
            {isSessionError ? (
              <button
                onClick={() => {
                  window.location.href = "/login";
                }}
                className="px-6 py-2 bg-blue-50 text-blue-600 rounded-full hover:bg-blue-100 transition font-medium"
              >
                {t("authSetup.toLogin")}
              </button>
            ) : (
              <button
                onClick={() => window.location.reload()}
                className="px-6 py-2 bg-blue-50 text-blue-600 rounded-full hover:bg-blue-100 transition font-medium"
              >
                {t("errorBoundary.retry")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return isSetupComplete ? children : null;
};

export default AuthSetup;
