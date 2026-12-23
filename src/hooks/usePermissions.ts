import { useAuth } from "../contexts/AuthContext";
import { hasRole, UserRole } from "../types/roles";

/**
 * What the signed-in person may do, for showing or hiding things (the database is the
 * guarantee). The role comes from the membership table; without it nothing is allowed.
 */
export function usePermissions() {
  const { userMetadata, can } = useAuth();
  const role = userMetadata?.tenant_id ? (userMetadata.role as UserRole | undefined) : undefined;
  const isAtLeast = (required: UserRole): boolean => role !== undefined && hasRole(role, required);

  const isAdmin = isAtLeast("admin");
  const isEmployee = isAtLeast("employee");

  return {
    isAdmin,
    isEmployee,
    /** Custom-role limits: can("billing.view") or can(["pos.use", "pos.manage"]) for any-of. */
    can,
    /** Adding, changing and removing members: employees and up, and a custom role needs members.manage. */
    canManageMembers: isEmployee && can("members.manage"),
    /**
     * The business's money: revenue, invoices and targets for them. As in MTDRB Go
     * (lib/access.ts), it is for employees and up, never a trainer-tier coach, and a
     * custom role needs one of the billing permissions.
     */
    canSeeMoney: isEmployee && can(["billing.view", "billing.manage"]),
  };
}
