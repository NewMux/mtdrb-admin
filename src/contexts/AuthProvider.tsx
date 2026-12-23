import i18n from "../i18n";
import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import type { AuthChangeEvent, AuthError, Session, User } from "@supabase/supabase-js";
import { api } from "../api/client";
import { useNavigate, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { supabase, getCurrentUser, IS_MOCK_MODE } from "../supabaseClient";
import { isValidRole } from "../types/roles";
import { withTimeout } from "../utils/withTimeout";
import { isSubscriptionEntitled } from "../utils/subscriptionEntitlement";
import { isPlatformAdminPath } from "../utils/platformAdmin";
import { isOAuthConsentPath } from "../utils/oauthConsent";
import { CUSTOMER_AREA_PATH, isCustomerAreaPath } from "../utils/customerArea";
import { needsGymOnboarding } from "../api/onboarding";
import { mayInterruptForOnboarding, ONBOARDING_PATH } from "../utils/gymOnboarding";
import { hasSignupBusiness, needsGymSetupRedirect, setupKindFor } from "../utils/ensureGym";
import {
  AuthContext,
  type AuthErrorState,
  type UserMetadata,
} from "./auth-context";
import { fetchMyStaffAccess } from "../api/staff";
import { allows } from "../config/staffPermissions";
import { toBusinessKind, type BusinessKind } from "../types/business";
import { applyBusinessWording, redrawTranslations } from "../businessWording";

const DEFAULT_ERROR: AuthErrorState = {
  code: "unknown",
  message: "An unknown error occurred",
};

/**
 * True when two auth users are the same session state. supabase-js re-emits
 * SIGNED_IN with a freshly built user object every time the tab regains focus
 * and TOKEN_REFRESHED hourly; storing each one made every consumer with `user`
 * in an effect dependency list reload its data ("the app keeps refreshing").
 */
// How long a page change may reuse the last answer for a paid business (see accountCheck).
const ACCOUNT_CHECK_TTL_MS = 30_000;

function sameAuthUser(a: User | null, b: User | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.email === b.email && a.updated_at === b.updated_at;
}

function sameMetadata(a: UserMetadata | null, b: UserMetadata): boolean {
  return (
    !!a &&
    a.tenant_id === b.tenant_id &&
    a.paid === b.paid &&
    a.role === b.role &&
    a.subscription_tier === b.subscription_tier &&
    (a.custom_role_name ?? null) === (b.custom_role_name ?? null) &&
    (a.mfa_required ?? false) === (b.mfa_required ?? false) &&
    (a.business_kind ?? "gym") === (b.business_kind ?? "gym") &&
    JSON.stringify(a.permissions ?? null) === JSON.stringify(b.permissions ?? null)
  );
}

/**
 * Provides authentication state and actions to the application.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<AuthErrorState | null>(null);
  const [userMetadata, setUserMetadata] = useState<UserMetadata | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  // The user the last SIGNED_IN redirect decision was made for. supabase-js
  // fires SIGNED_IN again on every tab refocus; those must not navigate.
  const signedInUserId = useRef<string | null>(null);
  // The last account answer (auth user + membership, plan, kind, access). checkAuth
  // runs on every page change for the redirects; between pages the account rarely
  // changes, so a recent answer for a paid business is reused (see ACCOUNT_CHECK_TTL_MS).
  const accountCheck = useRef<{ at: number; user: User; metadata: UserMetadata } | null>(null);
  const remember = useCallback((sessionUser: User | null, metadata: UserMetadata | null) => {
    accountCheck.current = sessionUser && metadata ? { at: Date.now(), user: sessionUser, metadata } : null;
  }, []);
  // The sign-in changes still being handled: each one waits for those before it.
  const authEvents = useRef<Promise<void>>(Promise.resolve());
  // The auth listener is subscribed once; it reads the page it is on from here.
  const pathnameRef = useRef(location.pathname);
  useEffect(() => {
    pathnameRef.current = location.pathname;
  }, [location.pathname]);

  // Signing out, or a gym, takes a trainer's words off the dashboard again (businessWording.ts).
  const businessKind = userMetadata?.business_kind ?? "gym";
  useEffect(() => {
    applyBusinessWording(businessKind);
    // A screen drawn just before the words changed may have missed that redraw: its
    // listener starts after paint, and it has started by the time this effect runs.
    redrawTranslations();
  }, [businessKind]);

  const handleAuthError = useCallback((error: unknown) => {
    const authError = error as AuthError;
    const errorState: AuthErrorState = {
      code: authError.name || DEFAULT_ERROR.code,
      message: authError.message || DEFAULT_ERROR.message,
      details: authError.stack,
    };
    setError(errorState);
    if (import.meta.env.DEV || errorState.code !== "DEFAULT") {
      console.error("Auth error:", errorState);
    }
    return errorState;
  }, []);

  const handleUserMetadata = useCallback(async (user: User | null) => {
    if (!user) {
      setUserMetadata(null);
      setTenantId(null);
      return null;
    }

    // Authorization state comes from the RLS-protected membership table. Auth
    // user_metadata is user-editable profile data and must never determine a
    // tenant or role.
    let membership: { tenant_id: string; role: string } | null = null;
    try {
      const { data: membershipData, error: membershipError } = await withTimeout(
        Promise.resolve(
          supabase
            .from("memberships")
            .select("tenant_id, role")
            .eq("user_id", user.id)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle(),
        ),
        8000,
        "Timed out checking organization membership",
      );

      if (membershipError) throw membershipError;
      membership = membershipData;
    } catch (err) {
      console.error("Error querying membership in handleUserMetadata:", err);
      // Unanswered is not "no business": keep what this account last told us, so a dropped
      // connection doesn't take the dashboard away from somebody in the middle of using it.
      const last = accountCheck.current;
      if (last && last.user.id === user.id) return last.metadata;
    }

    if (!membership?.tenant_id || !isValidRole(membership.role)) {
      setUserMetadata(null);
      setTenantId(null);
      return null;
    }

    const tId = membership.tenant_id;
    const validatedRole = membership.role;

    // A personal trainer's own business (tenants.kind) gets the dashboard worded and
    // arranged like MTDRB Go; missing or unreadable means a gym, as before. Asked
    // alongside the subscription and the staff access below, which don't depend on it.
    const kindRequest = (async (): Promise<BusinessKind> => {
      try {
        const { data: tenantRow } = await withTimeout(
          Promise.resolve(supabase.from("tenants").select("kind").eq("id", tId).maybeSingle()),
          8000,
          "Timed out checking the business",
        );
        return toBusinessKind((tenantRow as { kind?: unknown } | null)?.kind);
      } catch (err) {
        console.error("Error querying tenants in handleUserMetadata:", err);
        return "gym";
      }
    })();
    // A custom role's limits. Null (also when the database does not have custom
    // roles yet, or the call fails) means a built-in role: nothing is hidden, and
    // the database still decides every write. It never rejects.
    const accessRequest = fetchMyStaffAccess();

    let isPaid = false;
    let tier: UserMetadata["subscription_tier"] = "free";

    if (tId) {
      try {
        const { data: subData } = await withTimeout(
          Promise.resolve(
            supabase
              .from("platform_subscriptions")
              .select("status, plan_tier, trial_end, current_period_end, grace_until")
              .eq("tenant_id", tId)
              .maybeSingle(),
          ),
          8000,
          "Timed out checking subscription status",
        );

        if (subData) {
          isPaid = isSubscriptionEntitled(subData);
          tier = subData.plan_tier as UserMetadata["subscription_tier"];
        }
      } catch (err) {
        console.error("Error querying platform_subscriptions in handleUserMetadata:", err);
      }
    }

    const businessKind = await kindRequest;
    const access = await accessRequest;

    const metadata: UserMetadata = {
      tenant_id: tId,
      paid: isPaid,
      role: validatedRole,
      subscription_tier: tier,
      permissions: access?.permissions ?? null,
      custom_role_name: access?.customRoleName ?? null,
      business_kind: businessKind,
      mfa_required: access?.mfaRequired ?? false,
    };

    // Before the screens draw with this login, so a trainer never sees the gym words first.
    applyBusinessWording(businessKind);
    setUserMetadata((current) => (sameMetadata(current, metadata) ? current : metadata));
    setTenantId(metadata.tenant_id);

    // Compatibility mirror for older UI filters. This is local React state,
    // not a persistence or authorization source; the values above came from
    // the membership/subscription tables and all writes remain RLS-protected.
    setUser((currentUser) => {
      if (!currentUser || currentUser.id !== user.id) return currentUser;
      const mirrored = currentUser.user_metadata;
      if (
        mirrored?.tenant_id === tId &&
        mirrored?.role === validatedRole &&
        mirrored?.paid === isPaid &&
        mirrored?.subscription_tier === tier
      ) {
        return currentUser;
      }
      return {
        ...currentUser,
        user_metadata: {
          ...currentUser.user_metadata,
          tenant_id: tId,
          role: validatedRole,
          paid: isPaid,
          subscription_tier: tier,
        },
      };
    });

    return metadata;
  }, []);

  const checkAuth = useCallback(async () => {
    try {
      setError(null);

      if (IS_MOCK_MODE) {
        let loggedIn = typeof window !== "undefined" ? sessionStorage.getItem("mock_logged_in") : null;
        
        if (loggedIn === null && typeof window !== "undefined") {
          const publicRoutes = ["/", "/login", "/signup", "/reset-password", "/forgot-password", "/terms", "/privacy", "/refund", "/reminders", "/oauth/consent"];
          if (publicRoutes.includes(location.pathname)) {
            loggedIn = "false";
          } else {
            sessionStorage.setItem("mock_logged_in", "true");
            loggedIn = "true";
          }
        }
        
        if (loggedIn === "true") {
          const { data: { user: mockUser } } = await supabase.auth.getUser();
          if (mockUser) {
            setUser(mockUser);
            await handleUserMetadata(mockUser);
          } else {
            setUser(null);
            setUserMetadata(null);
            setTenantId(null);
          }
        } else {
          setUser(null);
          setUserMetadata(null);
          setTenantId(null);
        }

        const publicRoutes = [
          "/",
          "/login",
          "/signup",
          "/subscribe",
          "/onboarding",
          "/reset-password",
          "/forgot-password",
          "/terms",
          "/privacy",
          "/refund",
          "/reminders",
          "/oauth/consent",
        ];
        if (publicRoutes.includes(location.pathname)) {
          setIsLoading(false);
          return;
        }

        if (loggedIn !== "true") {
          // CustomerGuard sends a signed-out visitor to sign in, and keeps the way back.
          if (!isCustomerAreaPath(location.pathname)) navigate("/login", { replace: true });
          setIsLoading(false);
          return;
        }

        setIsLoading(false);
        return;
      }

      let user: User | null;
      let metadata: UserMetadata | null;
      const recent = accountCheck.current;
      if (recent && recent.metadata.paid && Date.now() - recent.at < ACCOUNT_CHECK_TTL_MS) {
        // A paid business a moment ago: nothing below redirects it, and the
        // database still decides every read and write.
        user = recent.user;
        metadata = recent.metadata;
      } else {
        const result = await withTimeout(
          getCurrentUser(),
          8000,
          "Timed out checking your session"
        );

        if (result.error) throw result.error;
        user = result.user;

        setUser((current) => (sameAuthUser(current, user) ? current : user));
        metadata = await handleUserMetadata(user);
        remember(user, metadata);
      }

      // Signed in but no business yet (they signed up as a gym or a personal
      // trainer and confirmed their email somewhere the inline setup never ran):
      // /welcome makes it.
      if (
        user &&
        !metadata &&
        hasSignupBusiness(user) &&
        needsGymSetupRedirect(location.pathname) &&
        !isPlatformAdminPath(location.pathname)
      ) {
        navigate("/welcome", { replace: true });
        return;
      }

      const publicRoutes = [
        "/",
        "/login",
        "/signup",
        "/subscribe",
        "/onboarding",
        "/welcome",
        "/reset-password",
        "/forgot-password",
        "/terms",
        "/privacy",
        "/refund",
        "/reminders",
        "/oauth/consent",
      ];
      if (publicRoutes.includes(location.pathname)) {
        setIsLoading(false);
        return;
      }

      // The platform-owner console is authorised by PlatformAdminGuard and the
      // database, not by the signed-in user's own gym subscription - an owner
      // whose gym is unpaid must not be bounced out of it.
      if (isPlatformAdminPath(location.pathname)) {
        return;
      }

      // The customer area belongs to accounts without a business; its own guard
      // (CustomerGuard) sends staff to the dashboard, which asks for the plan.
      if (isCustomerAreaPath(location.pathname)) {
        return;
      }

      // metadata.paid already reflects isSubscriptionEntitled() computed from
      // the RLS-protected platform_subscriptions row in handleUserMetadata.
      // Do not re-derive entitlement here from user_metadata.trial_end: it is
      // client-editable via supabase.auth.updateUser() and would let any user
      // grant themselves indefinite access by setting a future trial_end.
      if (metadata && !metadata.paid) {
        navigate("/subscribe", { replace: true });
      }
    } catch (err) {
      const errorState = handleAuthError(err);
      const publicRoutes = [
        "/",
        "/login",
        "/signup",
        "/subscribe",
        "/onboarding",
        "/welcome",
        "/reset-password",
        "/forgot-password",
        "/terms",
        "/privacy",
        "/refund",
        "/reminders",
        "/oauth/consent",
      ];
      // CustomerGuard keeps the way back when it sends someone to sign in.
      if (!publicRoutes.includes(location.pathname) && !isCustomerAreaPath(location.pathname)) {
        navigate("/login", {
          replace: true,
          state: {
            error: errorState.message,
            return_to: location.pathname,
          },
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [navigate, location.pathname, handleAuthError, handleUserMetadata, remember]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (IS_MOCK_MODE) {
      return;
    }

    const handleAuthEvent = async (event: AuthChangeEvent, session: Session | null) => {
      const sessionUser = session?.user ?? null;

      setUser((current) => (sameAuthUser(current, sessionUser) ? current : sessionUser));
      const metadata = await handleUserMetadata(sessionUser);
      remember(sessionUser, metadata);
      setIsLoading(false);

      switch (event) {
        case "SIGNED_IN":
          if (!sessionUser) break;

          // A repeat SIGNED_IN for the user we already routed (tab refocus,
          // session recovery) refreshes state above but must not move them: it
          // used to send a paid user who skipped onboarding back to it, and an
          // unpaid one back to /subscribe, every time they switched tabs.
          if (signedInUserId.current === sessionUser.id) break;
          signedInUserId.current = sessionUser.id;

          // The AI-app approval page signs people in itself and stays put.
          if (isOAuthConsentPath(window.location.pathname)) break;

          if (
            pathnameRef.current === "/signup" ||
            pathnameRef.current === "/reset-password" ||
            pathnameRef.current === "/forgot-password" ||
            pathnameRef.current === "/terms" ||
            pathnameRef.current === "/privacy" ||
            pathnameRef.current === "/refund" ||
            pathnameRef.current === "/reminders"
          ) {
            break;
          }

          // SIGNED_IN also re-fires on tab refocus and after an MFA verify, so
          // it must leave the platform console alone. Read the live location:
          // the closed-over pathname can be stale between re-subscriptions.
          if (isPlatformAdminPath(window.location.pathname)) {
            break;
          }

          if (!metadata && hasSignupBusiness(sessionUser) && needsGymSetupRedirect(window.location.pathname)) {
            navigate("/welcome");
            break;
          }

          // See the comment in checkAuth: entitlement must come only from
          // metadata.paid (derived server-side), never from user_metadata.
          if (metadata && !metadata.paid) {
            navigate("/subscribe");
            break;
          }
          // The onboarding wizard sets up a gym, so only its admin is sent there, until
          // the gym itself says it is done (needsGymOnboarding); a personal trainer's
          // business was set up by create_trainer_workspace().
          if (
            metadata?.paid &&
            metadata.business_kind !== "trainer" &&
            mayInterruptForOnboarding(window.location.pathname) &&
            (await needsGymOnboarding({ tenantId: metadata.tenant_id, role: metadata.role, user: sessionUser }))
          ) {
            navigate(ONBOARDING_PATH);
            break;
          }
          if (pathnameRef.current === "/login") {
            navigate(!metadata && setupKindFor(sessionUser) === "app_customer" ? CUSTOMER_AREA_PATH : "/dashboard");
          }
          break;

        case "SIGNED_OUT":
          signedInUserId.current = null;
          // "Not you?" on the AI-app approval page signs out and stays there.
          if (isOAuthConsentPath(window.location.pathname)) break;
          navigate("/");
          break;

        case "USER_UPDATED":
          if (sessionUser) {
            remember(sessionUser, await handleUserMetadata(sessionUser));
          }
          break;
      }
    };

    // The listener itself must return at once. supabase-js waits for it while it is still
    // starting up (or holds its session lock), and every query waits for supabase-js: a
    // query awaited in here froze the page until the 8-second timeouts gave up. The work
    // runs right after, one event at a time and in the order they came.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setTimeout(() => {
        authEvents.current = authEvents.current
          .then(() => handleAuthEvent(event, session))
          .catch((err) => console.error("Error handling a sign-in change:", err));
      }, 0);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [navigate, handleUserMetadata, remember]);

  // Fetch the tenant's configured security policy (session timeout, password
  // expiry) once the tenant is known - both live in gym_settings.metadata.
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState<
    number | null
  >(null);
  const [passwordExpiryDays, setPasswordExpiryDays] = useState<number | null>(
    null,
  );

  useEffect(() => {
    if (!tenantId || IS_MOCK_MODE) {
      setSessionTimeoutMinutes(null);
      setPasswordExpiryDays(null);
      return;
    }

    let cancelled = false;
    supabase
      .from("gym_settings")
      .select("metadata")
      .eq("tenant_id", tenantId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        const metadata = data?.metadata as
          | { security?: { session_timeout?: number; password_expiry?: number } }
          | null;
        setSessionTimeoutMinutes(metadata?.security?.session_timeout ?? null);
        setPasswordExpiryDays(metadata?.security?.password_expiry ?? null);
      });

    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  // Password-expiry enforcement: password_changed_at is set in user_metadata
  // whenever a password is successfully changed (Signup/ChangePassword/
  // ResetPassword). If it's missing entirely (accounts predating this
  // feature), don't treat that as expired - only enforce once we actually
  // know when the password was last changed.
  useEffect(() => {
    if (!passwordExpiryDays || !user || IS_MOCK_MODE) return;
    if (location.pathname.startsWith("/dashboard/settings")) return;

    const changedAt = user.user_metadata?.password_changed_at as
      | string
      | undefined;
    if (!changedAt) return;

    const ageDays = (Date.now() - new Date(changedAt).getTime()) / 86_400_000;
    if (ageDays >= passwordExpiryDays) {
      // Settings (where Change Password lives) is admin-gated, so only
      // force the redirect for admins - anyone else would just bounce back
      // via PermissionGuard's fallback into a redirect loop. Non-admins
      // still get the warning; there's no self-serve password change for
      // them yet, a separate pre-existing gap.
      if (userMetadata?.role === "admin") {
        toast.error(
          i18n.t("toasts.passwordExpiredAdmin"),
        );
        navigate("/dashboard/settings", { replace: true });
      } else {
        toast.error(
          i18n.t("toasts.passwordExpiredStaff"),
        );
      }
    }
  }, [passwordExpiryDays, user, userMetadata, location.pathname, navigate]);

  // Track user activity and force sign-out once idle past the configured
  // timeout. Pure client-side (no server session TTL change) - the same
  // caveat as useAuthAttemptLimiter's lockout: a real backstop still needs
  // Supabase Auth's own server-side session settings.
  const lastActivityRef = useRef(Date.now());

  useEffect(() => {
    if (!sessionTimeoutMinutes || !user) return;

    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const activityEvents = ["mousedown", "keydown", "touchstart", "scroll"];
    activityEvents.forEach((event) =>
      window.addEventListener(event, markActivity, { passive: true }),
    );
    markActivity();

    const intervalId = setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= sessionTimeoutMinutes * 60_000) {
        supabase.auth.signOut().finally(() => {
          setUser(null);
          setUserMetadata(null);
          setTenantId(null);
          toast.error(i18n.t("toasts.signedOutInactive"));
          navigate("/login", { replace: true });
        });
      }
    }, 30_000);

    return () => {
      activityEvents.forEach((event) =>
        window.removeEventListener(event, markActivity),
      );
      clearInterval(intervalId);
    };
  }, [sessionTimeoutMinutes, user, navigate]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      try {
        setIsLoading(true);
        setError(null);
        if (IS_MOCK_MODE) {
          if (typeof window !== "undefined") {
            sessionStorage.setItem("mock_logged_in", "true");
          }
        }
        const { error } = await api.auth.signIn(email, password);
        if (error) throw error;
        toast.success(i18n.t("toasts.signedIn"));
      } catch (err) {
        const errorState = handleAuthError(err);
        toast.error(errorState.message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [handleAuthError],
  );

  const signUp = useCallback(
    async (email: string, password: string, name: string) => {
      try {
        setIsLoading(true);
        setError(null);
        if (IS_MOCK_MODE) {
          if (typeof window !== "undefined") {
            sessionStorage.setItem("mock_logged_in", "true");
          }
        }
        const { error } = await api.auth.signUp(email, password, name);
        if (error) throw error;
        toast.success(
          i18n.t("toasts.signedUp"),
        );
      } catch (err) {
        const errorState = handleAuthError(err);
        toast.error(errorState.message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [handleAuthError],
  );

  const signOut = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);

      if (IS_MOCK_MODE) {
        if (typeof window !== "undefined") {
          sessionStorage.setItem("mock_logged_in", "false");
        }
        setUser(null);
        setUserMetadata(null);
        setTenantId(null);
        toast.success(i18n.t("toasts.signedOut"));
        navigate("/", { replace: true });
        setIsLoading(false);
        return;
      }

      accountCheck.current = null;
      const { error } = await api.auth.signOut();
      if (error) throw error;
      setUser(null);
      setUserMetadata(null);
      setTenantId(null);
      toast.success(i18n.t("toasts.signedOut"));
      navigate("/", { replace: true });
    } catch (err) {
      const errorState = handleAuthError(err);
      toast.error(errorState.message);
      setUser(null);
      setUserMetadata(null);
      setTenantId(null);
      navigate("/", { replace: true });
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [handleAuthError, navigate]);

  const hasPermission = useCallback(
    (permission: string): boolean => {
      if (!userMetadata) return false;

      const rolePermissions = {
        admin: ["all"],
        employee: ["read", "write", "manage_staff"],
        trainer: ["read", "write_classes"],
      };

      return (
        rolePermissions[userMetadata.role]?.includes(permission) ||
        rolePermissions[userMetadata.role]?.includes("all") ||
        false
      );
    },
    [userMetadata],
  );

  const can = useCallback(
    (permission: string | readonly string[]): boolean => {
      if (!userMetadata) return false;
      return allows(userMetadata.permissions, permission);
    },
    [userMetadata],
  );

  const refreshSession = useCallback(async () => {
    try {
      setIsLoading(true);
      const {
        data: { session },
        error,
      } = await supabase.auth.refreshSession();
      if (error) throw error;
      if (session) {
        setUser(session.user);
        remember(session.user, await handleUserMetadata(session.user));
      }
    } catch (err) {
      handleAuthError(err);
    } finally {
      setIsLoading(false);
    }
  }, [handleAuthError, handleUserMetadata, remember]);

  const value = useMemo(
    () => ({
      user,
      tenantId,
      isLoading,
      error,
      userMetadata,
      signIn,
      signUp,
      signOut,
      checkAuth,
      hasPermission,
      can,
      refreshSession,
    }),
    [
      user,
      tenantId,
      isLoading,
      error,
      userMetadata,
      signIn,
      signUp,
      signOut,
      checkAuth,
      hasPermission,
      can,
      refreshSession,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
