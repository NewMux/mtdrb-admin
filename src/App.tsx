import { LazyMotion } from "framer-motion";
import { lazy, Suspense, useEffect } from "react";
// Production deployment marker for mtdrb-fit 20260817.
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import { AuthProvider } from "./contexts/AuthProvider";
import { SubscriptionProvider } from "./contexts/SubscriptionContext";
import { GymConfigProvider } from "./contexts/GymConfigProvider";
import { UIProvider } from "./contexts/UIContext";
import { ThemeProvider } from "./contexts/ThemeContext";
import { PageThemeProvider } from "./contexts/PageThemeContext";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Toaster } from "react-hot-toast";
import i18n from "./i18n";
import { errorHandler } from "./services/errorHandler";
import { ErrorContext } from "./services/errorHandler";

// Pages
const Landing = lazy(() => import("./pages/Landing"));
const Login = lazy(() => import("./pages/Login"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const OAuthConsent = lazy(() => import("./pages/OAuthConsent"));
const Signup = lazy(() => import("./pages/Signup"));
const Subscribe = lazy(() => import("./pages/Subscribe"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Welcome = lazy(() => import("./pages/Welcome"));
const SharedPage = lazy(() => import("./pages/SharedPage"));
const BusinessPage = lazy(() => import("./pages/BusinessPage"));
const Invite = lazy(() => import("./pages/Invite"));
const Discover = lazy(() => import("./pages/Discover"));
const Legal = lazy(() => import("./pages/Legal"));
const Reminders = lazy(() => import("./pages/Reminders"));
const Support = lazy(() => import("./pages/Support"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Profile = lazy(() => import("./pages/Profile"));
const Members = lazy(() => import("./pages/Members"));
const Classes = lazy(() => import("./pages/Classes"));
const Trainers = lazy(() => import("./pages/Trainers"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Attendance = lazy(() => import("./pages/Attendance"));
const Kiosk = lazy(() => import("./pages/Kiosk"));
const Settings = lazy(() => import("./pages/Settings"));
const Billing = lazy(() => import("./pages/Billing"));
const POS = lazy(() => import("./pages/POS"));
const Plans = lazy(() => import("./pages/Plans"));
const Tasks = lazy(() => import("./pages/Tasks"));
const FollowUps = lazy(() => import("./pages/FollowUps"));
const Leads = lazy(() => import("./pages/Leads"));
const Branches = lazy(() => import("./pages/Branches"));
const Insights = lazy(() => import("./pages/Insights"));
const NotFound = lazy(() => import("./pages/NotFound"));
const SuperAdminLayout = lazy(() => import("./pages/superadmin/SuperAdminLayout"));
const SuperAdminModeration = lazy(() => import("./pages/superadmin/Moderation"));
const SuperAdminControls = lazy(() => import("./pages/superadmin/Controls"));
const SuperAdminProblems = lazy(() => import("./pages/superadmin/Problems"));
const SuperAdminActivityLog = lazy(() => import("./pages/superadmin/ActivityLog"));
const SuperAdminDashboard = lazy(() => import("./pages/superadmin/Dashboard"));
const SuperAdminNeedsYou = lazy(() => import("./pages/superadmin/NeedsYou"));
const SuperAdminMoney = lazy(() => import("./pages/superadmin/Money"));
const SuperAdminGrowth = lazy(() => import("./pages/superadmin/Growth"));
const SuperAdminTenants = lazy(() => import("./pages/superadmin/Tenants"));
const SuperAdminTenantDetail = lazy(() => import("./pages/superadmin/TenantDetail"));
const SuperAdminCustomers = lazy(() => import("./pages/superadmin/Customers"));
const SuperAdminCustomerDetail = lazy(() => import("./pages/superadmin/CustomerDetail"));

// The customer area (/me): MTDRB Go on the web, for accounts without a business
const PortalLayout = lazy(() => import("./pages/portal/PortalLayout"));
const PortalSetup = lazy(() => import("./pages/portal/Setup"));
const PortalHome = lazy(() => import("./pages/portal/Home"));
const PortalLog = lazy(() => import("./pages/portal/Log"));
const PortalMemberships = lazy(() => import("./pages/portal/Memberships"));
const PortalGoal = lazy(() => import("./pages/portal/Goal"));
const PortalAccount = lazy(() => import("./pages/portal/Account"));

// Components
import Layout from "./components/Layout";
import AuthSetup from "./components/AuthSetup";
import PermissionGuard from "./components/auth/PermissionGuard";
import { AnalyticsGuard } from "./components/auth/AnalyticsGuard";
import PlatformAdminGuard from "./components/auth/PlatformAdminGuard";
import StaffMfaGuard from "./components/auth/StaffMfaGuard";
import CustomerGuard from "./components/auth/CustomerGuard";
import { PlatformAdminProvider } from "./contexts/PlatformAdminProvider";
import SecondStepGate from "./components/auth/SecondStepGate";
import { GymOnly } from "./components/auth/GymOnly";

// The animation engine arrives after the first paint (see motionFeatures.ts).
const loadMotionFeatures = () => import("./motionFeatures").then((module) => module.default);

const App = () => {
  // Global async error handling
  // React Error Boundaries don't catch async errors, so we need to handle them globally
  useEffect(() => {
    /**
     * Handle unhandled promise rejections
     * These occur when promises are rejected but no .catch() handler is attached
     */
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      // Prevent default browser error logging
      event.preventDefault();

      // Process the error through our error handler
      const error = event.reason;
      errorHandler.processError(
        error,
        ErrorContext.GENERAL,
        true, // Show toast notification
      );

      // Log to console in development
      if (import.meta.env.DEV) {
        console.error("Unhandled Promise Rejection:", error);
      }
    };

    /**
     * Handle uncaught errors in async code
     * These occur when errors are thrown in async functions without try/catch
     */
    const handleError = (event: ErrorEvent) => {
      // Only handle errors that aren't already handled by ErrorBoundary
      // ErrorBoundary handles React component errors, so we focus on async errors
      if (event.error && event.error instanceof Error) {
        errorHandler.processError(
          event.error,
          ErrorContext.GENERAL,
          true, // Show toast notification
        );
      }
    };

    // Register global error handlers
    window.addEventListener("unhandledrejection", handleUnhandledRejection);
    window.addEventListener("error", handleError);

    // Cleanup: Remove event listeners on unmount
    return () => {
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
      window.removeEventListener("error", handleError);
    };
  }, []);

  return (
    <ErrorBoundary>
      <LazyMotion features={loadMotionFeatures}>
        <ThemeProvider>
          <PageThemeProvider>
            <Router>
              <AuthProvider>
                <SubscriptionProvider>
                  <GymConfigProvider>
                  <UIProvider>
                    <Toaster
                      position="top-right"
                      containerStyle={{ top: 56, right: 12 }}
                      toastOptions={{
                        duration: 4000,
                        className: "mac-toast",
                      }}
                    />
                    <Suspense
                      fallback={
                        <div className="min-h-screen flex items-center justify-center bg-white text-slate-600">
                          {i18n.t("common.loading")}
                        </div>
                      }
                    >
                      <SecondStepGate>
                      <Routes>
                      {/* Public routes */}
                      <Route path="/" element={<Landing />} />
                      <Route path="/login" element={<Login />} />
                      <Route path="/forgot-password" element={<ForgotPassword />} />
                      <Route path="/reset-password" element={<ResetPassword />} />
                      <Route path="/signup" element={<Signup />} />
                      <Route path="/subscribe" element={<Subscribe />} />
                      {/* The old web checkout's return address: gyms now subscribe in MTDRB Go. */}
                      <Route path="/subscribe/callback" element={<Navigate to="/subscribe" replace />} />
                      <Route path="/onboarding" element={<StaffMfaGuard><Onboarding /></StaffMfaGuard>} />
                      <Route path="/welcome" element={<Welcome />} />
                      <Route path="/terms" element={<Legal initialTab="terms" />} />
                      <Route path="/privacy" element={<Legal initialTab="privacy" />} />
                      <Route path="/refund" element={<Legal initialTab="refund" />} />
                      <Route path="/support" element={<Support />} />
                      {/* A page a trainer sent to a client: no sign-in. */}
                      <Route path="/s/:token" element={<SharedPage />} />
                      {/* A gym's or trainer's own page, and the directory of them: no sign-in. */}
                      <Route path="/go/:handle" element={<BusinessPage />} />
                      <Route path="/discover" element={<Discover />} />
                      {/* What every invite opens: a gym's, a trainer's, a community's or a friend's. */}
                      <Route path="/j" element={<Invite />} />
                      <Route path="/j/:code" element={<Invite />} />
                      {/* The "stop these reminders" link in a business's emails: works signed out. */}
                      <Route path="/reminders" element={<Reminders />} />
                      <Route path="/oauth/consent" element={<OAuthConsent />} />

                      {/* Customers (no staff membership). Outside AuthSetup on purpose: that is what sets up a business. */}
                      <Route
                        path="/me"
                        element={
                          <CustomerGuard>
                            <PortalLayout />
                          </CustomerGuard>
                        }
                      >
                        <Route index element={<PortalHome />} />
                        <Route path="setup" element={<PortalSetup />} />
                        <Route path="log" element={<PortalLog />} />
                        <Route path="memberships" element={<PortalMemberships />} />
                        <Route path="goal" element={<PortalGoal />} />
                        <Route path="account" element={<PortalAccount />} />
                        <Route path="*" element={<Navigate to="/me" replace />} />
                      </Route>

                      {/* Protected routes with AuthSetup wrapper */}
                      <Route
                        path="/dashboard"
                        element={
                          <AuthSetup>
                            <StaffMfaGuard>
                              <Layout />
                            </StaffMfaGuard>
                          </AuthSetup>
                        }
                      >
                        {/* Dashboard - accessible to all authenticated users */}
                        <Route 
                          index 
                          element={
                            <PermissionGuard requiredRole="trainer" fallbackPath="/login">
                              <Dashboard />
                            </PermissionGuard>
                          } 
                        />
                        {/* Profile - accessible to all authenticated users */}
                        <Route 
                          path="profile" 
                          element={
                            <PermissionGuard requiredRole="trainer" fallbackPath="/dashboard">
                              <Profile />
                            </PermissionGuard>
                          } 
                        />
                        {/* Members - requires employee or higher */}
                        <Route 
                          path="members" 
                          element={
                            <PermissionGuard requiredRole="employee" fallbackPath="/dashboard">
                              <Members />
                            </PermissionGuard>
                          } 
                        />
                        {/* Classes - requires trainer or higher */}
                        <Route 
                          path="classes" 
                          element={
                            <PermissionGuard requiredRole="trainer" fallbackPath="/dashboard">
                              <Classes />
                            </PermissionGuard>
                          } 
                        />
                        {/* Trainers - requires employee or higher */}
                        <Route 
                          path="trainers" 
                          element={
                            <GymOnly>
                              <PermissionGuard requiredRole="employee" fallbackPath="/dashboard">
                                <Trainers />
                              </PermissionGuard>
                            </GymOnly>
                          } 
                        />
                        {/* Analytics - requires employee or higher */}
                        <Route 
                          path="analytics" 
                          element={
                            <PermissionGuard requiredRole="employee" fallbackPath="/dashboard">
                              <AnalyticsGuard>
                                <Analytics />
                              </AnalyticsGuard>
                            </PermissionGuard>
                          } 
                        />
                        {/* Attendance - requires employee or higher */}
                        <Route
                          path="attendance"
                          element={
                            <GymOnly>
                              <PermissionGuard requiredRole="employee" fallbackPath="/dashboard">
                                <Attendance />
                              </PermissionGuard>
                            </GymOnly>
                          }
                        />
                        {/* Front-desk scanner screen - requires employee or higher */}
                        <Route
                          path="attendance/kiosk"
                          element={
                            <GymOnly>
                              <PermissionGuard requiredRole="employee" requiredPermission="attendance.manage" fallbackPath="/dashboard">
                                <Kiosk />
                              </PermissionGuard>
                            </GymOnly>
                          }
                        />
                        {/* Insights - requires employee or higher; an analytics surface, so not on Starter */}
                        <Route 
                          path="insights" 
                          element={
                            <PermissionGuard requiredRole="employee" fallbackPath="/dashboard">
                              <AnalyticsGuard>
                                <Insights />
                              </AnalyticsGuard>
                            </PermissionGuard>
                          } 
                        />
                        {/* An old address some people bookmarked: the reports are on Analytics. */}
                        <Route path="reports" element={<Navigate to="/dashboard/analytics" replace />} />
                        {/* Settings - requires admin or higher */}
                        <Route 
                          path="settings" 
                          element={
                            <PermissionGuard requiredRole="admin" fallbackPath="/dashboard">
                              <Settings />
                            </PermissionGuard>
                          } 
                        />
                        {/* POS - requires employee or higher */}
                        <Route
                          path="pos"
                          element={
                            <GymOnly>
                              <PermissionGuard requiredRole="employee" requiredPermission={["pos.use", "pos.manage"]} fallbackPath="/dashboard">
                                <POS />
                              </PermissionGuard>
                            </GymOnly>
                          }
                        />
                        {/* Billing - requires employee or higher */}
                        <Route 
                          path="billing" 
                          element={
                            <PermissionGuard requiredRole="employee" requiredPermission={["billing.view", "billing.manage"]} fallbackPath="/dashboard">
                              <Billing />
                            </PermissionGuard>
                          } 
                        />
                        {/* Plans - requires admin or higher */}
                        <Route 
                          path="plans" 
                          element={
                            <PermissionGuard requiredRole="admin" fallbackPath="/dashboard">
                              <Plans />
                            </PermissionGuard>
                          } 
                        />
                        {/* Leads - employee or higher who manage members */}
                        <Route
                          path="leads"
                          element={
                            <PermissionGuard requiredRole="employee" requiredPermission="members.manage" fallbackPath="/dashboard">
                              <Leads />
                            </PermissionGuard>
                          }
                        />
                        {/* Follow-ups - employee or higher who manage members */}
                        <Route
                          path="follow-ups"
                          element={
                            <PermissionGuard requiredRole="employee" requiredPermission="members.manage" fallbackPath="/dashboard">
                              <FollowUps />
                            </PermissionGuard>
                          }
                        />
                        {/* Tasks - requires trainer or higher */}
                        <Route 
                          path="tasks" 
                          element={
                            <PermissionGuard requiredRole="trainer" fallbackPath="/dashboard">
                              <Tasks />
                            </PermissionGuard>
                          } 
                        />
                        {/* Branches - requires admin or higher */}
                        <Route 
                          path="branches" 
                          element={
                            <GymOnly>
                              <PermissionGuard requiredRole="admin" fallbackPath="/dashboard">
                                <Branches />
                              </PermissionGuard>
                            </GymOnly>
                          } 
                        />
                      </Route>

                      {/* Platform-owner console. Deliberately outside AuthSetup/Layout
                          (which auto-create a gym and need one). The guard is UX only;
                          every platform_* RPC is enforced by the database. */}
                      <Route
                        path="/superadmin"
                        element={
                          <PlatformAdminProvider>
                            <PlatformAdminGuard>
                              <SuperAdminLayout />
                            </PlatformAdminGuard>
                          </PlatformAdminProvider>
                        }
                      >
                        <Route index element={<SuperAdminDashboard />} />
                        <Route path="needs-you" element={<SuperAdminNeedsYou />} />
                        <Route path="money" element={<SuperAdminMoney />} />
                        <Route path="growth" element={<SuperAdminGrowth />} />
                        <Route path="overview" element={<Navigate to="/superadmin" replace />} />
                        <Route path="tenants" element={<SuperAdminTenants />} />
                        <Route path="tenants/:tenantId" element={<SuperAdminTenantDetail />} />
                        <Route path="customers" element={<SuperAdminCustomers />} />
                        <Route path="customers/:userId" element={<SuperAdminCustomerDetail />} />
                        <Route path="moderation" element={<SuperAdminModeration />} />
                        <Route path="problems" element={<SuperAdminProblems />} />
                        <Route path="controls" element={<SuperAdminControls />} />
                        <Route path="activity" element={<SuperAdminActivityLog />} />
                        <Route path="*" element={<Navigate to="/superadmin" replace />} />
                      </Route>

                      {/* Redirect root dashboard to /dashboard */}
                      <Route
                        path="/members"
                        element={<Navigate to="/dashboard/members" replace />}
                      />
                      <Route
                        path="/classes"
                        element={<Navigate to="/dashboard/classes" replace />}
                      />
                      <Route
                        path="/trainers"
                        element={<Navigate to="/dashboard/trainers" replace />}
                      />
                      <Route
                        path="/analytics"
                        element={<Navigate to="/dashboard/analytics" replace />}
                      />
                      <Route
                        path="/attendance"
                        element={<Navigate to="/dashboard/attendance" replace />}
                      />
                      <Route
                        path="/reports"
                        element={<Navigate to="/dashboard/reports" replace />}
                      />
                      <Route
                        path="/settings"
                        element={<Navigate to="/dashboard/settings" replace />}
                      />
                      <Route
                        path="/pos"
                        element={<Navigate to="/dashboard/pos" replace />}
                      />
                      <Route
                        path="/billing"
                        element={<Navigate to="/dashboard/billing" replace />}
                      />
                      <Route
                        path="/plans"
                        element={<Navigate to="/dashboard/plans" replace />}
                      />
                      <Route
                        path="/tasks"
                        element={<Navigate to="/dashboard/tasks" replace />}
                      />
                      <Route
                        path="/branches"
                        element={<Navigate to="/dashboard/branches" replace />}
                      />
                      <Route
                        path="/insights"
                        element={<Navigate to="/dashboard/insights" replace />}
                      />
                      <Route
                        path="/profile"
                        element={<Navigate to="/dashboard/profile" replace />}
                      />

                      {/* Catch all route */}
                      <Route path="*" element={<NotFound />} />
                      </Routes>
                      </SecondStepGate>
                    </Suspense>
                  </UIProvider>
                  </GymConfigProvider>
                </SubscriptionProvider>
              </AuthProvider>
            </Router>
          </PageThemeProvider>
        </ThemeProvider>
      </LazyMotion>
    </ErrorBoundary>
  );
};

export default App;
