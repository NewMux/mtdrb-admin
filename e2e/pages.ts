// The screens a signed-in gym admin uses (the demo backend signs in automatically).
export const MAIN_PAGES: Array<{ path: string; name: string }> = [
  { path: "/dashboard", name: "Dashboard" },
  { path: "/dashboard/members", name: "Members" },
  { path: "/dashboard/members?goal=lose_weight", name: "Members by goal" },
  { path: "/dashboard/members?segment=at_risk", name: "Members needing attention" },
  { path: "/dashboard/leads", name: "Leads" },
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
  { path: "/dashboard/follow-ups", name: "Follow-ups" },
  { path: "/dashboard/branches", name: "Branches" },
  { path: "/dashboard/settings", name: "Settings" },
  { path: "/dashboard/settings?tab=business", name: "Settings: business" },
  { path: "/dashboard/settings?tab=team", name: "Settings: team" },
  { path: "/dashboard/settings?tab=marketplace", name: "Settings: marketplace" },
  { path: "/dashboard/settings?tab=automations", name: "Settings: automations" },
  { path: "/superadmin", name: "Owner console: dashboard" },
  { path: "/superadmin/needs-you", name: "Owner console: needs you" },
  { path: "/superadmin/money", name: "Owner console: money" },
  { path: "/superadmin/growth", name: "Owner console: growth and usage" },
  { path: "/superadmin/tenants", name: "Owner console: businesses" },
  { path: "/superadmin/tenants/demo-t-8", name: "Owner console: App Store gym" },
  { path: "/superadmin/tenants/demo-t-9", name: "Owner console: personal trainer" },
  { path: "/superadmin/tenants/demo-t-4", name: "Owner console: Paddle gym" },
  { path: "/superadmin/customers", name: "Owner console: customers" },
  { path: "/superadmin/customers/demo-c-2", name: "Owner console: customer with free tracker" },
  { path: "/superadmin/customers/demo-c-1", name: "Owner console: subscribed customer" },
  { path: "/superadmin/moderation", name: "Owner console: community reports" },
  { path: "/superadmin/moderation?tab=communities", name: "Owner console: communities" },
  { path: "/superadmin/moderation?tab=recipes", name: "Owner console: shared recipes" },
  { path: "/superadmin/moderation?tab=marketplace", name: "Owner console: marketplace listings" },
  { path: "/superadmin/moderation?tab=names", name: "Owner console: page names" },
  { path: "/superadmin/problems?problem=demo-p-1", name: "Owner console: app problems" },
  { path: "/superadmin/controls", name: "Owner console: controls" },
  { path: "/superadmin/activity", name: "Owner console: activity" },
];

// The gym set-up wizard, as a gym that has been through it sees each step.
export const SETUP_PAGES: Array<{ path: string; name: string }> = [
  "gym", "location", "team", "plans", "members", "checkIn", "listing", "app",
].map((step) => ({ path: `/onboarding?step=${step}`, name: `Gym set-up: ${step}` }));

export const PUBLIC_PAGES: Array<{ path: string; name: string }> = [
  { path: "/", name: "Landing" },
  { path: "/login", name: "Sign in" },
  { path: "/signup", name: "Sign up" },
  { path: "/forgot-password", name: "Forgot password" },
  { path: "/terms", name: "Terms" },
  { path: "/privacy", name: "Privacy" },
  { path: "/refund", name: "Refund policy" },
  { path: "/support", name: "Support" },
  { path: "/go/demo-gym", name: "A gym's page" },
  { path: "/go/coach-sara", name: "A trainer's page" },
  { path: "/go/iron-house", name: "A page of a gym that is full" },
  { path: "/go/nobody-here", name: "A page nobody has" },
  { path: "/discover", name: "Find a gym or trainer" },
  { path: "/s/demo-workout", name: "Shared workout" },
  { path: "/s/demo-month-ar", name: "Shared month (Arabic)" },
  { path: "/s/demo-invoice", name: "Shared invoice" },
  { path: "/s/closed", name: "Shared page that is closed" },
  { path: "/reminders?m=00000000-0000-4000-8000-00000000a001", name: "Stop reminders" },
  // The demo user is a gym admin, so this shows the "use a personal account" refusal.
  { path: "/oauth/consent?authorization_id=demo", name: "AI app approval" },
];

// What an invite opens for somebody who is not signed in (/j/<code>, src/mocks/invitesMock.ts).
export const INVITE_PAGES: Array<{ path: string; name: string }> = [
  { path: "/j", name: "An invite: typing the code" },
  { path: "/j/MEMB-ER22", name: "An invite for one member" },
  { path: "/j/GYML-NK22", name: "An invite for everyone at a gym" },
  { path: "/j/FRND-DAYS", name: "An invite from a friend" },
  { path: "/j/CLUB-RUN2", name: "An invite to a community" },
  { path: "/j/MEMB-ERUS", name: "An invite that was used" },
  { path: "/j/NBDY-HERE", name: "An invite nobody made" },
];

// The customer area. "free" is a customer without personal tracking.
export const CUSTOMER_PAGES: Array<{ path: string; name: string; account: "customer" | "free" | "new_customer" }> = [
  { path: "/me", name: "My account: home", account: "customer" },
  { path: "/me", name: "My account: home without tracking", account: "free" },
  { path: "/me/setup", name: "My account: set-up", account: "new_customer" },
  { path: "/me/log", name: "My account: log", account: "customer" },
  { path: "/me/goal", name: "My account: goal", account: "customer" },
  { path: "/me/memberships", name: "My account: memberships", account: "customer" },
  { path: "/me/account", name: "My account: account", account: "free" },
];
