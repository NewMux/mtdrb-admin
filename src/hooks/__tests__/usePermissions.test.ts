import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { usePermissions } from "../usePermissions";
import { allows, type StaffPermission } from "../../config/staffPermissions";
import type { UserRole } from "../../types/roles";

const mockUseAuth = vi.fn();
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => mockUseAuth() }));

const as = (role: UserRole | null, permissions: StaffPermission[] | null = null, tenant: string | null = "tenant-a") => {
  mockUseAuth.mockReturnValue({
    userMetadata: role ? { tenant_id: tenant, role } : null,
    can: (needed: string | readonly string[]) => allows(permissions, needed),
  });
  const { isAdmin, isEmployee, canManageMembers, canSeeMoney } = renderHook(() => usePermissions()).result.current;
  return { isAdmin, isEmployee, canManageMembers, canSeeMoney };
};

describe("usePermissions", () => {
  it("lets an admin do everything", () => {
    expect(as("admin")).toEqual({ isAdmin: true, isEmployee: true, canManageMembers: true, canSeeMoney: true });
  });

  it("lets an employee manage members and money, but not be an admin", () => {
    expect(as("employee")).toEqual({ isAdmin: false, isEmployee: true, canManageMembers: true, canSeeMoney: true });
  });

  it("keeps a trainer-tier coach out of members and money, whatever their role is given", () => {
    const nothing = { isAdmin: false, isEmployee: false, canManageMembers: false, canSeeMoney: false };
    expect(as("trainer")).toEqual(nothing);
    expect(as("trainer", ["members.manage", "billing.view"])).toEqual(nothing);
  });

  it("limits a custom role to what it was given", () => {
    expect(as("employee", ["members.manage"])).toMatchObject({ canManageMembers: true, canSeeMoney: false });
    expect(as("employee", ["billing.view"])).toMatchObject({ canManageMembers: false, canSeeMoney: true });
    expect(as("employee", ["billing.manage"])).toMatchObject({ canSeeMoney: true });
  });

  it("allows nothing without a membership", () => {
    const nothing = { isAdmin: false, isEmployee: false, canManageMembers: false, canSeeMoney: false };
    expect(as(null)).toEqual(nothing);
    expect(as("admin", null, null)).toEqual(nothing);
  });
});
