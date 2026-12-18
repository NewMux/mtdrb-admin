// The screens a signed-in gym admin uses (the demo backend signs in automatically).
export const MAIN_PAGES: Array<{ path: string; name: string }> = [
  { path: "/dashboard", name: "Dashboard" },
  { path: "/dashboard/members", name: "Members" },
  { path: "/dashboard/classes", name: "Classes" },
  { path: "/dashboard/trainers", name: "Trainers" },
  { path: "/dashboard/attendance", name: "Attendance" },
  { path: "/dashboard/attendance/kiosk", name: "Scanner screen" },
  { path: "/dashboard/billing", name: "Billing" },
  { path: "/dashboard/pos", name: "Point of sale" },
  { path: "/dashboard/analytics", name: "Analytics" },
  { path: "/dashboard/insights", name: "Insights" },
  { path: "/dashboard/plans", name: "Plans" },
  { path: "/dashboard/tasks", name: "Tasks" },
  { path: "/dashboard/branches", name: "Branches" },
  { path: "/dashboard/settings", name: "Settings" },
  { path: "/dashboard/settings?tab=business", name: "Settings: business" },
  { path: "/dashboard/settings?tab=team", name: "Settings: team" },
  { path: "/dashboard/settings?tab=marketplace", name: "Settings: marketplace" },
  { path: "/superadmin", name: "Owner console" },
  { path: "/superadmin/tenants", name: "Owner console: businesses" },
  { path: "/superadmin/tenants/demo-t-8", name: "Owner console: App Store gym" },
  { path: "/superadmin/tenants/demo-t-9", name: "Owner console: personal trainer" },
  { path: "/superadmin/tenants/demo-t-4", name: "Owner console: Paddle gym" },
];

export const PUBLIC_PAGES: Array<{ path: string; name: string }> = [
  { path: "/", name: "Landing" },
  { path: "/login", name: "Sign in" },
  { path: "/signup", name: "Sign up" },
  { path: "/forgot-password", name: "Forgot password" },
  { path: "/terms", name: "Terms" },
  { path: "/privacy", name: "Privacy" },
  { path: "/refund", name: "Refund policy" },
  { path: "/support", name: "Support" },
  // The demo user is a gym admin, so this shows the "use a personal account" refusal.
  { path: "/oauth/consent?authorization_id=demo", name: "AI app approval" },
];
