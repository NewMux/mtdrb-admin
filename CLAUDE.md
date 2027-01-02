# CLAUDE.md

Project-specific conventions for Claude Code sessions working on this repo.

## No AI of ours, and no body photos

The owner's decision, for MTDRB Go and the website alike:

- MTDRB runs no AI model: never add a feature that calls one, or an AI key. People connect
  their own ChatGPT or Claude (`mtdrb-mcp`, "Trainers, customer portal and marketplace"), and
  Log by chat reads messages with fixed rules on the phone.
- Never ask for, take or keep a picture of anybody's body. Progress photos were removed
  (`20270123090000_no_body_photos.sql`); how somebody is doing is shown in numbers.

## Billing: the App Store (Paddle is retired)

Everything is sold through Apple in-app purchase in MTDRB Go (`DEPLOYMENT.md`, "Pricing
and billing"), each plan by the month or the year with a 7-day free trial: a trainer's MTDRB
Go Pro, a gym's one plan, MTDRB Gym (bought by the gym's admin in the app; every location and
analytics; it also opens this dashboard) and a customer's personal tracker. A free trial is
never counted as paying or as revenue (`platform_never_paid()`, `trials`). The web has no
checkout: never add one, and never link from the app to a purchase outside the App Store.
`apple-subscription-sync` is the only writer of what Apple sold.

## Database migrations

The live database once drifted from this repository (`DEPLOYMENT.md`, "Live database
drift"): SQL applied there but never committed, and old migrations run out of order, which
reopened plans and subscriptions to every staff role and broke invoice updates.

- Change the live database only through a migration file committed here first, applied in
  filename order. Never run DDL in the SQL editor, and never apply SQL that is not in a file.
- A new migration's version must be greater than every one on `origin/main`:
  `node scripts/check-migrations.mjs` (also in CI). Never rename or remove one that is
  already there.
- `supabase/tests/live_alignment.test.sql` recreates that drift and checks the repair;
  keep it passing.
- `supabase/tests/database_health.test.sql` checks the whole schema: a function that
  writes (even only `check_rate_limit()`) must be `VOLATILE`, because PostgREST runs
  `STABLE` functions read-only; every `UPDATE` and `DELETE` in a function needs its own
  `WHERE` (`WHERE only_row` for a one-row table), because Supabase's API refuses one without
  and no other connection does; every foreign key needs an index; policies use
  `(SELECT auth.uid())`; one permissive policy per table, role and command; and
  `platform_subscriptions` has no write policy (`DEPLOYMENT.md`, "Database tests").
- Live's migration history (`supabase_migrations.schema_migrations`) lists exactly these
  files, by the version in each filename, so `supabase db push` works. The Supabase MCP
  server's `apply_migration` records the time it ran instead: after using it, set that
  row's version to the file's version.

## Paddle integration (retired)

New gyms no longer subscribe through Paddle. Its code (`paddle-*` Edge Functions, the
Paddle parts of the Billing tab, Starter → Pro, extra locations, cancellation) is only
for subscriptions it billed before, and every one of those paths is limited to
`payment_provider = 'paddle'`; build nothing new on it. When touching it:

- Check current Paddle documentation via the `paddle-docs` MCP server
  before suggesting code, if it's connected in this session — the Paddle
  API and SDKs evolve. If it isn't connected (it wasn't in the session
  this integration was first written in), say so explicitly rather than
  presenting training-data recall as verified, and lean on Paddle's
  publicly documented, stable request/response shapes (Billing API v2)
  rather than anything SDK-specific you can't check.
- Backend is Deno (Supabase Edge Functions, `supabase/functions/`), not
  Node — `npm:` specifiers work (see `paddle-webhook/index.ts`'s
  `npm:@supabase/supabase-js@2` import) but this is not a Node.js project;
  don't assume Node-only tooling or `package.json`-managed deps apply to
  the functions directory.
- All development uses the sandbox environment
  (`VITE_PADDLE_ENVIRONMENT=sandbox`). Sandbox API keys contain `_sdbx`;
  sandbox client-side tokens are prefixed with `test_` — if a value a
  human pastes doesn't match the expected prefix for the environment
  they say they're in, flag it before using it rather than assuming it's
  right.
- Webhook signatures are verified in `supabase/functions/paddle-webhook/index.ts`
  (`isValidSignature`), a hand-rolled HMAC-SHA256 check against Paddle's
  publicly documented `Paddle-Signature` format
  (`ts=<unix_timestamp>;h1=<hex_hmac>` over `${ts}:${rawBody}`), not the
  official `@paddle/paddle-node-sdk`'s `webhooks.unmarshal()` — that
  swap needs the `paddle-docs` MCP server (or an equivalent way to verify
  the SDK's current API) to do safely; don't make it blind.
- For destructive account changes (updating prices, archiving products,
  canceling subscriptions) via a `paddle-sandbox`/`paddle-live` MCP
  server, if connected: ask for explicit confirmation before calling it.
- API keys and webhook secrets live in Supabase Edge Function secrets or
  Vercel env vars — never inline credentials into code. See
  `DEPLOYMENT.md` and `.env.template` for the full list of `VITE_PADDLE_*`
  (client-safe) and `PADDLE_*` (server secret) vars this integration
  needs.

## Gym set-up wizard, checklist and tour

`DEPLOYMENT.md`, "Gym set-up wizard and dashboard tour". When touching them:

- Whether a gym is set up is the gym's record, `gym_settings.metadata.setup`
  (`src/utils/gymOnboarding.ts`), never a flag on a login. Every route into the dashboard
  asks `needsGymOnboarding()`, which must keep failing open.
- The wizard is for the admin of a paid gym. It never creates a business, never writes an
  invented email or price, merges `tenants.metadata` and `gym_settings.metadata`, and keeps
  opening hours in `branches.metadata.business_hours` in `EditBranchModal`'s shape.
- A checklist tick is always worked out from real data. A new step gets a row in
  `SETUP_PAGES` (`e2e/pages.ts`).
- `user_metadata.tour_seen_at` is a preference; never decide access from it.

## Platform owner console

The owner-only `/superadmin` console is documented in `DEPLOYMENT.md`
("Platform owner console"). When touching it or anything near it:

- Never add `'superadmin'` (or any platform role) to `UserRole`,
  `memberships.role` or `has_tenant_role()` — the platform owner is a separate
  concept (`platform_admins` allowlist), and `roles.test.ts` asserts an unknown
  role string degrades to trainer.
- Deleting a business goes through the `platform-delete-business` Edge Function, which
  calls `platform_delete_gym()` as the owner and then removes the uploaded files.
- Never write a Supabase project's address into a migration, a page or a function: the alert job
  reads the Vault secret `platform_alerts_url`, and the console's logs links come from
  `VITE_SUPABASE_URL`.
- Never store platform/owner state in `platform_subscriptions.metadata`: the
  Paddle webhook replaces that object on every event. Manual grants use
  `payment_provider = 'manual'`.
- Cross-tenant access goes only through the `platform_*` SECURITY DEFINER RPCs
  (each starts with `require_platform_admin()`); never add a broad RLS bypass,
  because most client code omits tenant filters and relies on RLS.
- New `public` functions/tables must be explicitly revoked from `anon` and
  `authenticated` (Supabase default privileges grant to them directly), and
  `supabase/tests/platform_admin_console.test.sql` loops over `platform_%`
  functions to catch a miss.
- The owner's free personal tracker for a customer lives in `platform_tracking_grants`,
  written only by `platform_grant_tracking` / `platform_revoke_tracking`; never write it
  into `app_entitlements` (that is `apple-subscription-sync`'s alone). It never goes over
  a live App Store purchase or to staff. `fitness_tracking_via()` counts it as
  `'complimentary'`, and `portal_tracking_status()` reports that as `via: 'purchase'`
  plus `free_access`, because apps already in people's hands know only `purchase` and
  `business`. The customer pages show account facts only, never the food or workout log.
- App problems (`DEPLOYMENT.md`, "App problems") never say who: a report goes with the public key and
  no session, and is cleaned before it leaves and again in the database. What may be said lives in
  `app_problem_clean()` / `app_problem_place()`, `src/utils/problemReport.ts` and
  `mtdrb-go/lib/problems.ts`: change the three together, with their shared examples. A new kind needs
  its place in `platform_today_items()` and its words in `src/utils/platformLoops.ts`.
- Only the owner takes a page's name from a business; it is then held (`page_names_held`) until the
  owner gives it to one or lets it go.
- Reports, switches, announcements and hidden listings (`DEPLOYMENT.md`, "Moderation,
  controls and activity") are written only by `platform_*` functions. Never return who
  reported something, show a community post nobody reported, or let the console add an
  owner. A switch is enforced in the database (hint `paused`); screens only explain it, and
  a new part that can be paused needs a key in `platform_switches`, `app_switches()`,
  `SWITCHES` (`src/utils/platformControls.ts`) and the check where it writes.

## Freezes, cancellations and booking rules

`DEPLOYMENT.md`, "Freezing and cancelling a membership" and "Booking rules and the waitlist".

- `members.freeze_from`, `freeze_until` and `cancel_at` are written only by the `member_*`
  functions and the `member-lifecycle` job (`members_lifecycle_guard`), and
  `member_status_history` stays closed. Never end or freeze a membership by updating the row.
- Whether someone may check in or book on a day is `member_can_book_on()` and
  `member_away_on()`; use them rather than comparing `status` or `expiry_date` again.
- The booking rules are `gym_settings.metadata.booking`, written only by
  `booking_rules_save()`, with a class's own in `classes.metadata.booking`. 0 means no rule,
  and nothing restricts anybody until an admin saves one. They bind the `portal_*` functions
  only: never the front desk. Keep the limits in `src/utils/bookingRules.ts` and
  `booking_rules_of()` in step.
- Late cancellations are recorded, never refused, and strikes are worked out from bookings,
  never stored.
- A demo stand-in (`src/mocks/`) must not import from `src/api/`: that imports the Supabase
  client, which imports the stand-ins. Share pure code through `src/utils/`.

## Custom staff roles

Gym admins can define custom roles (`tenant_roles`, `memberships.custom_role_id`;
`DEPLOYMENT.md` "Team and custom roles"). When touching roles, permissions or any
function/table near them:

- A custom role is a **restriction on a built-in tier** (`employee`/`trainer`),
  never a new tier. Keep `UserRole`, `memberships.role` and `has_tenant_role()`
  at admin/employee/trainer; narrowing is done only by the `RESTRICTIVE` policies
  (`*_perm_*`) and `has_permission()`. Never add a permissive policy that grants
  by custom permission, and never let a custom role hold or imply admin (the
  `memberships_custom_role_guard` trigger clears it).
- `has_permission()` returns true for anyone without a custom role, so built-in
  roles behave exactly as before. A new table that employees can write, or a new
  `SECURITY DEFINER` function that reads/writes finance, shop, attendance, member
  or class data, needs a matching restrictive policy / an explicit
  `has_permission` check, and a case in `supabase/tests/custom_roles.test.sql`.
- Role and team changes go through the admin-only `staff_*` functions; the browser
  has no write privileges on the role tables. The UI (`can()`, `<Can>`,
  `requiredPermission`) only hides things - the database is the guarantee.
- Two-step sign-in for staff is `gym_settings.require_staff_mfa`, written only by
  `staff_mfa_set()`. The guarantee is `has_tenant_role(…, 'admin')`, which needs
  `tenant_mfa_ok()`: keep admin-only functions going through it. `StaffMfaGuard` only
  chooses the screen, and MTDRB Go reads `mfa_required` from `my_staff_access()`.
- One login belongs to one gym (the app opens the oldest membership), so invites
  refuse an email that already has an account.

## Automations and follow-ups

`DEPLOYMENT.md`, "Automations and follow-ups". When touching them:

- `automation_rules` and `automation_deliveries` are written only by their functions. The
  unique key on `automation_deliveries` (business, kind, member, period) is what stops anyone
  being told twice: never delete a row to send again, and never send outside it.
- Everything that reaches a member automatically respects `members.reminders_ok`, and only the
  member can undo their own "no" (`members_reminders_guard`). These are service messages: no
  offers in the default texts.
- A new kind needs a start and an end in `automation_due()`, words in both languages in
  `automation_kinds()`, the same in `src/mocks/automationsMock.ts` and `AUTOMATION_KINDS`, and a
  case in `supabase/tests/automations.test.sql`. Use the date of birth staff keep on the member,
  never the customer's own profile or log.
- The `member-automations` function only sends what `member_automations_claim()` gives it, with
  the row's id as Resend's idempotency key, and answers with counts only.

## Phone notifications

`DEPLOYMENT.md`, "Phone notifications". When touching them:

- `app_notices` is written only by the `notice_from_*` triggers and `notices_on_time()`, through
  `notice_add()`, which leaves out whoever did it and anyone who may not see it. Never send a push any other way, and
  keep each trigger's `EXCEPTION` block: a notice must never stop the booking that raised it.
- `notice_kinds()` decides who may see a kind, when it is made, listed and sent. A new kind also
  needs its words in both languages, `src/utils/noticeLinks.ts`, `mtdrb-go/lib/notice-routes.ts`
  and a case in `supabase/tests/phone_notifications.test.sql`.
- The words are read off a lock screen: a class, a business, a first name and an initial. Never an
  amount, a weight, an injury, a reason or anything from a customer's log. Notices are service
  messages, not adverts.
- A notice is sent at most once. Never put one back to `queued` unless Expo said it was not taken.

## Leads and promo codes

`DEPLOYMENT.md`, "Leads" and "Promo codes". When touching them:

- `leads`, `promo_codes` and `promo_code_uses` are closed: only the `lead_*`, `promo_code_*` and
  `assign_member_plan()` functions write them, and `public_enquiry()` for what arrives from a
  business's page. A lead becomes a member only through `lead_convert()`.
- A promo code is a discount on a business's own plans, used by selling the plan with it. Never
  apply one to anything MTDRB sells, take a payment with one in the app or on the web, or count a
  use anywhere but in the sale.
- A request from a customer keeps the code as typed and never says whether it works; only
  `portal_promo_quote()` does, with its hourly limit.
- Staff notes on a lead are the business's own: keep them out of `portal_export()` and the app's
  customer side.

## Public pages

`DEPLOYMENT.md`, "Public pages" (`mtdrb.net/go/<name>`, `/discover`). When touching them:

- Everything `public_page()`, `page_directory()` and `page_handles()` return is public, and so is
  what `api/go.js` writes in the document. Never add a member, a one-to-one session, a surname, or
  contact details the admin did not type for the page. A page that cannot be seen answers like a
  name nobody has.
- Nothing is sold or paid on a page, and it never shows MTDRB's own prices. It asks; the business
  answers from Leads.
- `api/` runs outside React and with the public key only: escape everything through
  `escapeHtml()` / `scriptJson()`, and never put the service role there. Files in `api/_lib/` are
  not functions. Its rewrites stay above the catch-all in `vercel.json`.
- Counts are per day and source, never per person. A new source goes into `page_source()`, the
  check on `business_page_days`, `PageSource` (`src/utils/businessPage.ts`) and the card's words.
- An old address keeps working for ever: never let another business take one. The owner's *Take away*
  in the console is the one way it ends.

## Invites and friends

`DEPLOYMENT.md`, "Invites and friends" (`mtdrb.net/j/<code>`). When touching them:

- Every code goes through `invite_open()`, `invite_use()` and `invite_ask()`. `invite_open()` is
  callable by anyone: it never names a member, and neither does the preview (`api/join.js`).
- The page connects by itself only for an account that carries the code
  (`user_metadata.invite_code`). A code found in the browser's storage only brings somebody back
  to the page, which then asks: the computer may be shared.
- A business's link connects on a confirmed address that exactly one unconnected member has.
  Everything else is a request staff answer (`join_request_matches()`, `join_request_accept()`).
- Free days live in `friend_days`, written only by the `friend_*` functions; never in
  `app_entitlements` or `platform_tracking_grants`. They are never XP, never sold, and earned by
  a friend logging anything on a few days, never by a figure they logged. An inviter sees
  numbers, never who joined.
- The offer is `friend_offer`, changed only by `platform_friend_offer_save()`: never write its
  numbers into a text or a test of the screens; they come from `invite_open()` and `my_friends()`.
- `public/.well-known/apple-app-site-association` decides which addresses open the app, and the app
  needs a screen for each (`mtdrb-go/app/j`, `app/go`): a new one needs both.

## Time zones

A business or customer with no time zone, or one that does not exist, is on `Asia/Riyadh`
everywhere: `DEFAULT_TIMEZONE` (`src/config/runtimeConfig.ts`) and
`public.fitness_time_zone()`. Never fall back to UTC or the browser's zone when working out
a business's day; `supabase/tests/platform_hygiene.test.sql` checks the database side.

## Figures, days and errors

`DEPLOYMENT.md`, "One rule for each figure" and "Uploaded files". Each figure has one rule and
one function; a second way of counting is how every page came to show a different number.

- Active members, revenue, what is owed, expenses, VAT, attendance and plan names come from the
  functions in that table. Never compare `status` or `expiry_date`, or add up invoices, in a
  component. Money counts on `paid_date`; the shop is never added to revenue.
- A day or a time is the business's (`toZonedDateString()`, `showDay()`, `showInstant()`), never
  the browser's, except in the customer's own area.
- Show a failure with `problemText()`; never `error.message`. A new refusal in SQL needs its
  sentence in both languages there, and in `mtdrb-go/lib/refusals.ts` when the app can meet it.
- Something that breaks is told to MTDRB by itself. Every shell (dashboard, `/me`, console) wraps its
  `<Outlet />` in `<ErrorBoundary path>`, so the menu stays; read the browser's storage at start only
  through `recall()` / `remember()` (`src/utils/browserStore.ts`), because some browsers refuse it.
- In the app every stack is `PageStack` or `TabStack` (`mtdrb-go/components/page-stack.tsx`), and what
  came of pressing a button is an `Answer`, which brings itself into view: never a `Notice`.
- Class bookings change only through the roster functions, in the app too. What there is to ask
  for on a membership is `membershipRequests()` here and `changesToAsk()` in the app.
- After a migration, `node scripts/gen-db-types.mjs` writes `src/types/supabase.ts` (CI checks).
- Leave CAPTCHA off in Supabase until MTDRB Go sends its token: it would lock the app out.

## Landing page

`DEPLOYMENT.md`, "Landing page". It follows the MTDRB GO brand guidelines (2027, v2.0):

- Its styles are `src/components/landing/landing.css`, all under `.go`: never style it with the
  dashboard's classes, or the dashboard with its. Sand is for the one main action and the plane
  behind it, never on Chalk. The GO mark is never redrawn, mirrored or used as a pattern.
- Names: MTDRB GO for the person who trains, MTDRB Go Pro for a coach, MTDRB Gym for a gym.
- Claim only what the app does today, and sell nothing: the buttons start an account or open the
  App Store. No testimonials, results, food counts, launch dates or shaming of missed days.
- Three phone screens are captures of the app and the others are drawn, and the footer says
  which: correct that line when one changes.

## Accessibility and browser tests

`npm run e2e` (see `DEPLOYMENT.md`, "Browser end-to-end and accessibility tests") fails on any axe finding for any screen, so when adding UI:

- Main buttons, links and selected states use `bg-accent text-on-accent` / `text-accent`, never blue, which is
  for a state or a chart; on a page that is always light use `carbon` (`DEPLOYMENT.md`, "Look").
- Text colours: on light surfaces use `text-gray-500`/`-600` or darker (the palette's 600 shades are AA-safe on white); always pair a text colour with a lighter `dark:` variant when the surface has a `dark:bg-*`. Light-only pages (plans, legal) have no dark variants on purpose, and the landing page is dark only.
- Every `<input>`, `<select>` and icon-only `<button>` needs an accessible name (`aria-label`, or a `<label htmlFor>`; `AppleInput`/`AppleSelect`/`AppleTextarea` link theirs automatically). `AppleSelect` must keep forwarding its ref — react-hook-form's `register()` needs it, and without it Add Invoice and Add Expense cannot be saved.
- Tables go in an `overflow-x-auto` wrapper, never `overflow-hidden`, so phones can scroll them; row action buttons need at least 24×24 px of hit area. Give the wrapper `relative` when the table contains an `sr-only` element: it is absolutely positioned, escapes the scroller otherwise, and makes the whole page scroll sideways.
- A flow that needs a database function the demo backend does not imitate gets a stand-in in `src/mocks/` (lazy state, no top-level side effects — `scripts/check-dist-no-mock.mjs` guards the production bundle).
- User-facing toast text lives in the `toasts` block of `src/i18n.ts` / `src/i18n.ar.ts`; code with no component (hooks, `src/api`, modals) calls `i18n.t("toasts.…")`. Never hard-code English into `toast.*` (or `showSuccess`/`showError`).
- A page that works signed out goes in `src/utils/publicPaths.ts`, or everyone it was made for gets
  the sign-in page. The demo backend is always signed in, so it does not show this:
  `publicPaths.test.ts` compares the list with the routes.
- Every `t("…")` key must exist in both `src/i18n.ts` and `src/i18n.ar.ts`: `src/i18nKeys.test.ts` fails otherwise. Don't lean on a default text in the call (`t("key", "English")`): it shows English on Arabic screens. Text the screens show is never a bare English string; values stored in the database stay in English and only their labels are translated.
- Build-only packages (Tailwind and its plugins, PostCSS, Vite) stay in `devDependencies`, so `npm audit --omit=dev` reflects what actually ships; it must stay at 0 critical/high.

## Plan gating

The Starter plan has no analytics; Pro and above do (`src/utils/planFeatures.ts`,
`canUseAnalytics` from `useSubscription()`). Starter now exists only for gyms Paddle still
bills: an App Store gym's plan is written as `pro` (it includes analytics). When touching it:

- Gate by calling `planIncludesAnalytics()` / reading `canUseAnalytics`, never by
  comparing `plan_tier` strings in a component. An unknown or missing tier is allowed;
  only `starter` is blocked, and `canUseAnalytics` is false while the plan loads.
- The Analytics and Insights routes are wrapped in `AnalyticsGuard` (upgrade page), and
  their sidebar items and the Analytics tab on Dashboard, Members, Trainers, Billing and
  Tasks are hidden. A new analytics surface needs the same treatment and a case in
  `e2e/plans.spec.ts`.
- This is a UI plan boundary, not a security boundary: the data still sits behind the
  ordinary RLS and `has_permission()` rules.
- In the demo backend, `sessionStorage["mtdrb.demoPlan"]` picks the plan (default
  enterprise); `useDemoPlan()` in `e2e/helpers.ts` sets it for tests.
- Only a legacy Paddle Starter gym can move to Pro, through the `paddle-change-plan` Edge Function (Settings →
  Billing; `DEPLOYMENT.md` "Upgrading from Starter to Pro"). It builds the whole item
  list from Paddle's copy of the subscription, so a new add-on item has to be handled
  in `buildProItems` or it will be dropped from the customer's bill. The demo backend
  stands in for it in `src/mocks/demoPlan.ts`.

## Billing tab

Settings → Billing is `components/settings/BillingTab.tsx`. For an App Store plan (`apple`)
it shows "MTDRB Gym", "Every location included" and the renewal date and says where to
cancel it (MTDRB Go → Account, or Apple Account settings): nothing on the web can change an
Apple subscription. For a
legacy Paddle plan every button has to do something real: there is no "Manage plan" (the
plan is changed by upgrading, adding locations or cancelling), the card is changed on
Paddle's hosted page via the link
`paddle-billing-info` returns, and invoices come from Paddle, not from the gym's own
`/dashboard/billing` (that screen is the gym's member invoices and has nothing to do with
this subscription). Card and invoice data is admin-only and read-only; never add a
write path for it, and keep `paddle-billing-info` returning only what the screen shows.

## Trainers, customer portal and marketplace (MTDRB Go)

MTDRB Go (the iOS app in `mtdrb-go`) shares this backend (`DEPLOYMENT.md`, "MTDRB Go:
trainers, customer app and marketplace"). When touching it:

- A personal trainer's business is an ordinary tenant with `tenants.kind = 'trainer'`;
  don't fork tables or RLS for it. The browser can never change `kind`
  (`tenants_kind_guard`).
- Customers are auth users with **no** staff membership. They reach data only through the
  `portal_*` / `marketplace_*` SECURITY DEFINER functions, never by a policy on a tenant
  table. `members.user_id` is set only by `portal_claim_invite()`, `join_request_accept()`
  and `business_connect()` (a business's own link; the `members_user_link_guard` trigger
  enforces it); never let the browser write it.
- `marketplace_search()` / `marketplace_profile()` / `marketplace_cities()` are callable by
  `anon`: anything added to their output is public. Never return member, invoice or contact
  data from them. Ratings are stars only (no review text) and their average is published
  from three ratings up (`marketplace_rating_stats`); keep both rules.
- Listing photos live in the public `marketplace-media` bucket under `listings/<tenant id>/`,
  and `marketplace_profiles_touch` refuses a `cover_path`/`logo_path` outside that folder.
- Rep and calorie tracking (`fitness_*` tables) is closed to the browser: customers use the
  `portal_fitness_*` / `portal_food_*` / `portal_workout_*` functions on their own `auth.uid()`
  rows, staff use `member_fitness` / `member_workout_*` (trainer tier + `members.manage`). A
  customer's own log stays private unless they share it with a membership
  (`fitness_shares`), and a share must follow the app link (`members_fitness_share_cleanup`);
  never let staff read it without one, and never return it from a `marketplace_*` function.
  The barcode memory (`portal_food_barcode`) answers from the caller's own entries only;
  don't make it a shared product catalogue (one person's typed-in figures are not checked),
  and the app sends only the barcode to Open Food Facts, never who is asking.
- A trainer's business runs on this dashboard too (`DEPLOYMENT.md`, "Personal trainers on
  the web"). Its words come from the overlay in `src/businessWording.ts`: add an entry when a
  screen a trainer sees says member, class, plan or gym. A gym's own pages are wrapped in
  `GymOnly`, mirroring the app's `accessFor` (`trainers` and `checkIn` are gym-only); keep the
  two in step. Opening the dashboard never makes a business for an account that didn't sign
  up here as a gym: trainers, customers' MTDRB Go accounts and anyone else go to `/welcome`
  (`setupKindFor()`).
- Customers have the web area `/me` (`DEPLOYMENT.md`, "Customers on the web"). It calls
  `portal_*` functions only, through `src/api/portal.ts`; never read a tenant table there,
  never make a business from it, and never show a price or a link to buy tracking.
  `CustomerGuard` sends staff and platform owners away. Its set-up steps are shared with the
  app: change both. A new screen gets a row in `CUSTOMER_PAGES` (`e2e/pages.ts`).
- `portal_export()` is the customer's own copy of everything kept about them (*Download my
  data*). A new table holding something about a customer is added to it and to section 9 of
  the privacy page (`src/pages/Legal.tsx`), in both languages; never put other
  members' names or a business's own notes on the member record in it.
- Gym staff can run their gym from the app's business side. The app mirrors this
  dashboard's route guards and `can()` through `my_staff_access()` (`mtdrb-go/lib/access.ts`);
  keep the two in step when a guard or permission changes here, and remember the app
  hiding something is not the protection - RLS and `has_permission()` are. A gym's plan
  is sold in the app to the gym's admin only (`/setup/subscribe`, MTDRB Gym, one product:
  every location and analytics); other staff of a gym without a plan see
  `/setup/inactive`, which sells nothing.
- Communities (`communities`, `community_*` tables) belong to app accounts, not tenants:
  never key them to a tenant or reach them through tenant RLS or `marketplace_*`. They
  are not a chat; keep members to reactions and joining events (only owners and admins
  post). Members never see each other's names, only counts; admins see names through
  `community_members_list` / `community_event_people`. Keep every table closed and
  every `community_*` function off anon, and keep the report, remove-and-ban and leave
  paths working (App Store guideline 1.2 requires them for user-generated content).
- Progress (`portal_progress`, `fitness_badges`, `fitness_goal_weeks`) and community
  challenges (`community_challenge_*`) reward showing up: logging days, workouts,
  records, goals, events and challenges. Never reward eating less or a calorie figure,
  never take XP away for missing a day, and never let XP, badges or streaks be bought,
  spent or exchanged (App Store guideline 3.1.1). Keep XP worked out from the log, with
  its daily caps and the 7-day entry window, rather than stored as a balance (levels
  reset each season; lifetime XP, badges and records never do). A
  challenge leaderboard shows only the opted-in count, and a name only when
  `show_name` is on, for admins too; never return the log behind it.
- Goals and targets (`fitness_profiles`, `fitness_goals`, `fitness_goal_history`;
  `DEPLOYMENT.md` "Fitness profile, goals and targets"): `auto` targets are worked out
  only by `fitness_targets()` in the database, with its safe limits (1200 / 1500 kcal
  floors, at most 1 kg and 1% of body weight a week, a deficit of at most 25% of TDEE,
  maintenance only under 18 or when pregnant or nursing, no weight loss under BMI 18.5);
  keep those limits, and the refusals in `manual` mode too. Previews write nothing.
  The profile and goal are set-up, so they stay outside the tracking gate, and they never
  earn XP, a badge or a streak. Wherever targets are shown, the apps show the
  not-medical-advice disclaimer.
- Body tracking (`fitness_weights`, `fitness_measurements`, `fitness_water`,
  `fitness_checkin_weeks`; `DEPLOYMENT.md` "Body tracking and goal progress"): a new day's
  weigh-in, measurements or water meets the tracking gate, while correcting an existing day,
  deleting and the weekly check-in answer stay free (the writers update before they insert).
  Weight change, measurements and calorie adherence are shown, never rewarded: keep these
  tables out of `fitness_xp_facts` and badges. A check-in suggestion keeps the calculator's
  safe limits (`fitness_adaptive_calories`), and staff see the body log only while shared.
- Apple Health (`fitness_health_*`, `portal_health_*`; `DEPLOYMENT.md` "Apple Health: watches,
  bands and scales") is read only, and only by the app. Apple's rules bind everything that came
  from it: never to an AI app (a function that reads it asks `from_ai_app()`), to advertising or to
  a `share_*` / `marketplace_*` answer, and to a business only while the log is shared. What counts
  is `fitness_health_counts()`, `fitness_health_same()` and `fitness_health_extra()`, never worked
  out again. Steps and calories earn nothing; steps, energy and workouts stay free, a weigh-in
  meets the tracking gate and never replaces a typed one. Say "Apple Health", never "HealthKit",
  to people, and promise it nowhere before the app's `full` build is in the App Store.
- A business's main goal for a member (`member_main_goals`, one active) and its weigh-ins
  (`member_body_checks`, a view of the client file's `member_measurements`; `DEPLOYMENT.md`
  "Goals and progress for staff") are written only by the `member_main_goal_*` /
  `member_body_check_*` functions. The client file's `member_goals` is something else: a
  coach's list of targets, which MTDRB Go writes with `member_goal_save`. Never copy the customer's own
  `fitness_*` goal, profile or weight into them, or show those to staff without a share; keep
  the safe-pace limits, and keep both tables out of XP and badges.
- Food from ingredients (`fitness_food.ingredients`, `fitness_meals`, `portal_food_save`,
  `portal_meal_*`): the database works an entry's totals out from its ingredients, so
  never accept totals from the app for an ingredient entry. The ingredient memory
  (`portal_ingredient_recents`) answers from the caller's own entries and meals only, like
  the barcode memory; the food list (`mtdrb-go/scripts/food-list`) is fixed reference data in the app, never
  filled from what people type.
- Community recipes (`recipes`, `recipe_*`; `DEPLOYMENT.md` "Community recipes") are copies of
  saved meals, made only by `recipe_share()`. What `recipe_search()`, `recipe_shelf()` and
  `recipe_open()` return is public: never an author's id, a barcode, or anything that ties an anonymous
  recipe to a person or to their named ones. Reading stays free; saving and logging meet the
  tracking gate; taking one back is always possible. A food or barcode somebody typed or scanned is
  still never offered to others outside a recipe. No picture, no rating and no XP for sharing.
  `food_fold()` and `fold()` (`mtdrb-go/lib/foods.ts`) change together.
- The app is in English and Arabic (right to left) for the six Gulf countries. Every
  sentence it shows is `t("English {name}", { name })` or, with a count, `tn()`, with
  its Arabic in `mtdrb-go/lib/i18n-ar.ts`; its `tests/i18n.test.ts` fails on English
  that is not wrapped or has no Arabic. Values the app stores stay in English (expense
  categories are shared with this dashboard); translate only their labels.
- The AI connector (`supabase/functions/mtdrb-mcp`, `/oauth/consent`; `DEPLOYMENT.md`
  "AI connector") gives a person's own ChatGPT or Claude an OAuth token that is a whole
  session for them. Keep a customer's tools to `portal_*` functions on the caller's own data
  and a personal trainer's to `coach_ai_*`; keep refusing gym staff and platform-owner
  logins, customers without personal tracking and trainers without a plan, in both the
  function and the page (`my_ai_account()`), and
  keep log_food sending ingredients, never totals, for an ingredient entry. Anything a
  tool returns goes to the AI app's maker: never return other members' or customers'
  names or contact details (their own gym's and coach's names, as the app shows them, are fine),
  nor the profile behind the targets (birth date, sex, pregnancy, or why someone is kept at
  maintenance). `set_goal` saves only what `preview_goal` showed (`agreed_calories` and the target weight), figures
  the calculator worked out are called estimates, and every request passes the per-person rate
  limit before the account checks. The service-role client there is for that limit and the
  error log only.
- An AI app's token carries a `client_id` claim, and `from_ai_app()` closes a business's
  data to it in `get_user_tenant_id()`, `has_tenant_role()` and `has_permission()`. Staff
  access must go through those: a new policy or function that reads `memberships` itself
  needs `NOT public.from_ai_app()`, and an Edge Function that acts for a token's owner with
  the service role needs `isAiAppToken()`. `coach_ai_*` functions start with
  `coach_ai_tenant()` and are the one way in: first names only, never contact details,
  waivers, notes, weights, money or a client's own log; injuries only when
  `gym_settings.ai_share_injuries` is on. An AI app writes programme drafts
  (`programmes.draft`), which nobody can be put on until the trainer saves them, and
  sessions the trainer reports; it never books, messages, charges, assigns or deletes. Keep
  `supabase/tests/trainer_ai_tools.test.sql` passing, and tell clients in section 9 of the
  privacy page before a tool returns anything new about them.
- App Store billing is written by `apple-subscription-sync` only: `platform_subscriptions`
  rows with `payment_provider = 'apple'` for trainers and gyms (always `plan_tier` `pro` and
  `extra_locations` 0, whatever the product id; `tenant_location_limit()` gives an `apple` row
  no location limit), and `app_entitlements` rows for the customer's tracking (`billing_period`,
  `is_trial`, `cancel_at`), with `expires_at`, the end of the period, the trial or Apple's
  grace period. What RevenueCat says is read only in `revenuecat.ts`, with a key of either
  version of its API: open is `gives_access`, never a date; test purchases are asked for by name;
  an answer that can't be read is an error, never "nothing bought". Treat a live `apple` row like a live `paddle` row: no manual grant over it (`platform_grant_access`), and nothing on the
  web can change or cancel it. The browser never writes `app_entitlements`.
- Personal tracking is the customer's subscription (monthly or yearly), until `app_entitlements.expires_at`
  (staff of a business with an active plan have it with the plan, and a customer the
  platform owner gave it free, `platform_tracking_grants`, has it until that ends). The lock is the
  `fitness_tracking_gate` trigger on new
  personal entries, so the app, Log by chat and the AI connector meet it alike; keep it in
  the database. Reading, correcting and deleting one's own entries, a trainer's sessions for
  a client, the marketplace, communities, a customer's gym or coach membership and the daily
  check-in (`portal_checkin`) stay free. A check-in or a gym visit counts as one workout on a
  day with nothing logged (`fitness_workout_days`), so free members can take part in
  challenges; the subscription buys the editors, never XP (XP still comes from the log).
- What a set is counted in (reps, time, distance) comes from the exercise's name, in
  `src/utils/exerciseMeasure.ts` and `mtdrb-go/lib/measure.ts`: change the two together. A timed set
  has `seconds` and/or `distance_m` and its `reps` are 1; show those, never "1 rep".
- A sport (`fitness_workouts.sport`, `score`; `DEPLOYMENT.md`, `20270129090000_sports.sql`) is a
  workout of one timed set, saved only by `portal_sport_save()` / `member_sport_save()`. The list is
  `fitness_sports()` and its copies in the app, the website and the connector: change the four
  together. Never reward a score, a pace or a win.
- Coaching tools (`DEPLOYMENT.md`, "Coaching and business tools"): `programme_*`,
  `member_file` and its tables, `recurring_invoices`, `share_links`, `calendar_feeds`. Every
  table is closed; staff functions start with `fitness_staff_tenant()` (trainer tier +
  `members.manage`) or `billing_staff_tenant()`. Exercises are stored by their English name
  or as typed. Reading a coach's programme and marking a session done are free; logging its
  sets in one's own log needs the tracker, as ever.
- The client file (notes, injuries, tags, questionnaire, waiver) is the business's own:
  customers get only their goals and measurements (`portal_client_progress`) and their own
  questionnaire and waiver. Never put a note, an injury, a surname or contact details into a
  `share_*` page: `share_open()` is callable by `anon`, so everything it
  returns is public. A signed waiver keeps the text that was signed.
- A new bucket gets a line in `_shared/tenant-storage.ts`, and a row that owns a file queues it
  in `storage_cleanup` when it goes; the platform-alerts job removes it from storage.
