import React from "react";
import { useTranslation } from "react-i18next";
// Initialises the translations for screens (and tests) that reach this guard first.
import "../../i18n";
import { Navigate } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { hasRole, UserRole } from "../../types/roles";

interface PermissionGuardProps {
  /**
   * The content to render if user has permission
   */
  children: React.ReactNode;

  /**
   * The minimum role required to access this content
   */
  requiredRole: UserRole;

  /**
   * Optional: a permission (or any of several) a custom role must hold on top of
   * the tier. A built-in role always passes. Hides the screen only; the database
   * decides every read and write.
   */
  requiredPermission?: string | readonly string[];

  /**
   * Optional path to redirect to if user lacks permission
   * If not provided, shows an "Unauthorized" message
   */
  fallbackPath?: string;

  /**
   * Optional custom unauthorized message component
   */
  unauthorizedComponent?: React.ReactNode;
}

/**
 * PermissionGuard Component
 * 
 * Protects routes and components by checking if the user has the required role.
 * 
 * @example
 * ```tsx
 * <PermissionGuard requiredRole="admin" fallbackPath="/dashboard">
 *   <AdminPanel />
 * </PermissionGuard>
 * ```
 * 
 * @example
 * ```tsx
 * <PermissionGuard requiredRole="employee">
 *   <EmployeeDashboard />
 * </PermissionGuard>
 * ```
 */
export default function PermissionGuard({
  children,
  requiredRole,
  requiredPermission,
  fallbackPath,
  unauthorizedComponent,
}: PermissionGuardProps) {
  const { userMetadata, isLoading, can } = useAuth();
  const { t } = useTranslation();

  // Show loading state while checking auth
  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  // If no database-backed membership metadata, fail closed. A browser
  // session alone is not enough to establish tenant access.
  if (!userMetadata?.tenant_id) {
    if (fallbackPath) {
      return <Navigate to={fallbackPath} replace />;
    }
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <h2 className="text-lg font-semibold text-gray-900 mb-2">
            {t("guards.signInTitle")}
          </h2>
          <p className="text-gray-600">
            {t("guards.signInBody")}
          </p>
        </div>
      </div>
    );
  }

  // The role was resolved from the membership table by AuthProvider.
  const userRole = userMetadata.role as UserRole;

  // Check if user has required role
  const hasPermission =
    hasRole(userRole, requiredRole) && (requiredPermission === undefined || can(requiredPermission));

  if (!hasPermission) {
    // Redirect if fallback path is provided
    if (fallbackPath) {
      return <Navigate to={fallbackPath} replace />;
    }

    // Show custom unauthorized component if provided
    if (unauthorizedComponent) {
      return <>{unauthorizedComponent}</>;
    }

    // Default unauthorized message
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="text-center max-w-md mx-auto p-8 bg-white rounded-xl shadow-lg">
          <div className="mb-4">
            <svg
              className="mx-auto h-12 w-12 text-red-500"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <h2 className="text-lg font-semibold text-gray-900 mb-2">
            {t("guards.deniedTitle")}
          </h2>
          <p className="text-gray-600 mb-4">
            {t("guards.deniedBody")}
          </p>
          <p className="text-sm text-gray-500">
            {t("guards.requiredRole")} <span className="font-semibold">{["admin", "employee", "trainer"].includes(requiredRole) ? t(`team.builtIn.${requiredRole}`) : requiredRole}</span>
            <br />
            {t("guards.yourRole")} <span className="font-semibold">{userRole && ["admin", "employee", "trainer"].includes(userRole) ? t(`team.builtIn.${userRole}`) : userRole}</span>
          </p>
          <button
            onClick={() => window.history.back()}
            className="mt-6 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            {t("guards.goBack")}
          </button>
        </div>
      </div>
    );
  }

  // User has permission, render children
  return <>{children}</>;
}

