/**
 * Dev-only stand-in for the public pages (public_page, page_directory, public_enquiry,
 * my_page_*), used by the mock Supabase client: /go/demo-gym is the demo gym's own page,
 * made of the demo's plans, classes and branches, and what is sent there arrives in its
 * Leads. /go/coach-sara and the others in the directory are invented. The refusals follow
 * supabase/migrations/20270121090000_public_pages.sql, simplified.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { whatsAppDigits } from "../utils/whatsappLink";
import { readDemoKind } from "./demoKind";
import { isDemoNewGym } from "./demoSetup";
import { demoLeads, phoneKey } from "./leadsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string; hint?: string } | null };

const ok = (data: unknown): MockResult => ({ data, error: null });
const refuse = (message: string, code: string, hint?: string): MockResult => ({ data: null, error: { message, code, hint } });
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const hours = (open: string, close: string, friday: { open: string; close: string } | null) =>
  Object.fromEntries(WEEK.map((day) => [day, day === "friday" ? friday : { open, close }]));

/** Others in the marketplace. Nobody here is real. */
const others = (): Row[] => [
  {
    handle: "coach-sara", kind: "trainer", name: "Coach Sara", headline: "Strength training for women, at home or online", city: "Manama", country_code: "BH",
    bio: "I help women get strong without living in the gym. Three sessions a week, a plan you can follow on your phone, and a check-in every Friday.",
    specialties: ["Strength", "Pre and postnatal"], languages: ["Arabic", "English"], price_from: 45, currency: "BHD", offers_online: true, offer: "First session free",
    rating_avg: 4.9, rating_count: 31, whatsapp: "97333000000", instagram: "coach.sara.demo",
    plans: [
      { id: "c0ac4000-0000-4000-8000-000000000001", name: "Online coaching", description: "A new programme every month and a weekly check-in.", price: 45, duration_days: 30 },
      { id: "c0ac4000-0000-4000-8000-000000000002", name: "12 sessions, in person", description: null, price: 180, duration_days: 60 },
    ],
  },
  {
    handle: "iron-house", kind: "gym", name: "Iron House", headline: "A small gym for people who lift", city: "Riffa", country_code: "BH", bio: null,
    specialties: ["Powerlifting"], languages: ["English"], price_from: 30, currency: "BHD", offers_online: false, offer: null, rating_avg: 4.7, rating_count: 12, accepting: false,
    plans: [{ id: "c0ac4000-0000-4000-8000-000000000003", name: "Monthly", description: null, price: 30, duration_days: 30 }],
    team: [{ first_name: "Yousif", specialties: ["Powerlifting"] }],
  },
  {
    handle: "nabd-studio", kind: "gym", name: "استوديو نبض", headline: "يوغا وبيلاتس للسيدات في الرياض", city: "Riyadh", country_code: "SA", bio: null,
    specialties: ["يوغا", "بيلاتس"], languages: ["العربية"], price_from: 350, currency: "SAR", offers_online: false, offer: "خصم 20% على الشهر الأول", rating_avg: null, rating_count: 0,
    plans: [{ id: "c0ac4000-0000-4000-8000-000000000004", name: "اشتراك شهري", description: null, price: 350, duration_days: 30 }],
  },
  {
    handle: "coach-hamad", kind: "trainer", name: "Hamad PT", headline: "Lose the weight and keep it off", city: "Doha", country_code: "QA", bio: null,
    specialties: ["Weight loss", "Boxing"], languages: ["Arabic", "English"], price_from: 900, currency: "QAR", offers_online: true, offer: null, rating_avg: 4.8, rating_count: 9, plans: [],
  },
];

interface DemoPage {
  handle: string | null;
  old_links: string[];
  on: boolean;
  whatsapp: string | null;
  instagram: string | null;
  show_classes: boolean;
  show_locations: boolean;
  sources: Array<{ source: string; views: number; contacts: number; enquiries: number }>;
}

/** The demo business's own page. A gym that has only just subscribed has none yet. */
function mine(tables: MockTables): DemoPage {
  const rows = tables.rows("demo_business_page");
  if (rows.length === 0) {
    rows.push((isDemoNewGym()
      ? { handle: null, old_links: [], on: true, whatsapp: null, instagram: null, show_classes: false, show_locations: false, sources: [] }
      : {
          handle: "demo-gym", old_links: [], on: true, whatsapp: "97333000000", instagram: "demo.gym", show_classes: true, show_locations: true,
          sources: [
            { source: "instagram", views: 214, contacts: 31, enquiries: 9 },
            { source: "qr", views: 88, contacts: 12, enquiries: 6 },
            { source: "whatsapp", views: 41, contacts: 9, enquiries: 3 },
            { source: "google", views: 37, contacts: 2, enquiries: 1 },
            { source: "direct", views: 20, contacts: 1, enquiries: 0 },
          ],
        }) as unknown as Row);
  }
  return rows[0] as unknown as DemoPage;
}

const published = (tables: MockTables): Row | undefined => tables.rows("marketplace_profiles").find((p) => p.published === true);

/** The demo business as its visitors see it. */
function ownPage(tables: MockTables): Row {
  const page = mine(tables);
  const listing = tables.rows("marketplace_profiles")[0] ?? {};
  const settings = tables.rows("gym_settings")[0] ?? {};
  const gym = readDemoKind() === "gym";
  const name = ((settings.metadata as { general?: { gym_name?: string } } | undefined)?.general?.gym_name) ?? "MTDRB Fitness";
  const now = Date.now();
  const coaches = new Map(tables.rows("trainers").map((t) => [t.id, String(t.first_name ?? "")]));
  return {
    handle: page.handle, tenant_id: "00000000-0000-0000-0000-000000000000", listed: Boolean(published(tables)), kind: readDemoKind(), name,
    headline: listing.headline ?? "Train with people who know your name", city: listing.city ?? "Riyadh", country_code: listing.country_code ?? "SA",
    bio: listing.bio ?? "Two floors, a women's area with its own entrance, and coaches who write your plan with you.\n\nCome and look around before you decide.",
    specialties: listing.specialties ?? ["Strength", "HIIT", "Yoga"], languages: listing.languages ?? ["Arabic", "English"],
    price_from: Math.min(...tables.rows("plans").filter((p) => p.status === "active").map((p) => Number(p.price))), currency: settings.currency ?? "SAR", offers_in_person: true, offers_online: listing.offers_online === true,
    accepting: listing.accepting_clients !== false, cover_path: listing.cover_path ?? null, logo_path: listing.logo_path ?? null, offer: listing.offer ?? "First month half price",
    rating_avg: 4.6, rating_count: 23, whatsapp: page.whatsapp, instagram: page.instagram, time_zone: "Asia/Riyadh",
    plans: tables.rows("plans").filter((p) => p.status === "active").map((p) => ({ id: p.id, name: p.name, description: p.description ?? null, price: p.price, duration_days: p.duration })),
    team: gym ? tables.rows("trainers").filter((t) => t.status === "active").map((t) => ({ first_name: t.first_name, specialties: t.specialties ?? [] })) : [],
    classes: gym && page.show_classes
      ? tables.rows("classes")
          .filter((c) => c.status === "scheduled" && Number(c.capacity) > 1 && Date.parse(String(c.start_time)) > now && Date.parse(String(c.start_time)) < now + 7 * 86_400_000)
          .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
          .map((c) => ({ id: c.id, name: c.name, starts_at: c.start_time, ends_at: c.end_time, coach: coaches.get(c.trainer_id) ?? null, full: Number(c.current_bookings) >= Number(c.capacity) }))
      : [],
    locations: gym && page.show_locations
      ? tables.rows("branches").filter((b) => b.is_active === true).map((b, i) => ({ name: b.name, address: b.address ?? null, hours: hours("05:00", i === 0 ? "00:30" : "23:00", i === 0 ? { open: "14:00", close: "23:00" } : null) }))
      : [],
  };
}

function findPage(tables: MockTables, handle: unknown): Row | null {
  const name = String(handle ?? "").trim().toLowerCase();
  const page = mine(tables);
  if (page.on && name !== "" && (name === page.handle || page.old_links.includes(name))) return ownPage(tables);
  const other = others().find((o) => o.handle === name);
  return other
    ? { tenant_id: `demo-${name}`, listed: true, accepting: true, offers_in_person: true, cover_path: null, logo_path: null, whatsapp: null, instagram: null, team: [], classes: [], locations: [], time_zone: "Asia/Riyadh", ...other }
    : null;
}

function count(tables: MockTables, handle: unknown, source: unknown, what: "views" | "contacts" | "enquiries"): void {
  const page = mine(tables);
  if (String(handle) !== page.handle) return;
  const from = text(source) ?? "direct";
  let row = page.sources.find((s) => s.source === from);
  if (!row) {
    row = { source: from, views: 0, contacts: 0, enquiries: 0 };
    page.sources.push(row);
  }
  row[what] += 1;
  tables.persist();
}

function myPage(tables: MockTables): MockResult {
  const page = mine(tables);
  const sum = (key: "views" | "contacts" | "enquiries") => page.sources.reduce((n, s) => n + s[key], 0);
  return ok({
    state: !page.handle ? "none" : page.on ? "live" : "off", handle: page.handle, suggested: page.handle ? null : "demo-gym", old_links: page.old_links,
    whatsapp: page.whatsapp, instagram: page.instagram, show_classes: page.show_classes, show_locations: page.show_locations, listed: Boolean(published(tables)), has_photo: tables.rows("marketplace_profiles").some((p) => p.cover_path || p.logo_path), can_edit: true,
    views: sum("views"), contacts: sum("contacts"), enquiries: sum("enquiries"), joined: page.sources.length ? 4 : 0,
    sources: [...page.sources].sort((a, b) => b.views - a.views),
  });
}

export function mockBusinessPagesRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  switch (name) {
    case "public_page":
      return ok(findPage(tables, args.p_handle));

    case "public_page_seen":
      count(tables, args.p_handle, args.p_source, args.p_contact === true ? "contacts" : "views");
      return ok(null);

    case "marketplace_cities": {
      const cities = new Map<string, Row>();
      for (const o of others()) cities.set(String(o.city), { country_code: o.country_code, city: o.city, listings: 1 });
      return ok([...cities.values()]);
    }

    case "page_directory": {
      const words = String(args.p_query ?? "").toLowerCase().trim();
      const own = published(tables) && mine(tables).on && mine(tables).handle ? [ownPage(tables)] : [];
      const items = [...own, ...others()]
        .filter((o) => !args.p_kind || o.kind === args.p_kind)
        .filter((o) => !args.p_city || o.city === args.p_city)
        .filter((o) => !words || [o.name, o.headline, o.city, ...(o.specialties as string[])].join(" ").toLowerCase().includes(words));
      return ok({ items, next: null });
    }

    case "public_enquiry": {
      const page = findPage(tables, args.p_handle);
      const phone = text(args.p_phone);
      const email = text(args.p_email)?.toLowerCase() ?? null;
      const message = text(args.p_message);
      const [first, ...rest] = (text(args.p_name) ?? "").split(/\s+/);
      if (!page) return refuse("This page is not available", "P0002", "page_gone");
      if (page.accepting === false) return refuse("Not taking new people right now", "55000", "page_closed");
      if (!first) return refuse("A name is needed", "22023", "lead_name");
      if (!phone && !email) return refuse("A phone number or an email address is needed", "22023", "lead_contact");
      if (phone && phoneKey(phone).length < 7) return refuse("This phone number is not complete", "22023", "lead_phone");
      if (email && !/^\S+@\S+\.\S+$/.test(email)) return refuse("This email address is not complete", "22023", "lead_email");
      if (message && /:\/\/|www\./i.test(message)) return refuse("Please send the message without links", "22023", "page_links");
      if (page.handle === mine(tables).handle) {
        const chosen = (page.classes as Row[]).find((c) => c.id === args.p_class_id);
        const rows = demoLeads(tables);
        const known = rows.find((r) => !["won", "lost"].includes(String(r.stage)) && ((email && r.email === email) || (phone && r.phone && phoneKey(r.phone) === phoneKey(phone))));
        const asked = { message, plan_id: args.p_plan_id ?? null, class: chosen?.name ?? null, class_at: chosen?.starts_at ?? null };
        if (known) Object.assign(known, asked, { next_on: new Date().toISOString().slice(0, 10) });
        else {
          const from = String(args.p_source ?? "");
          rows.push({
            id: crypto.randomUUID(), first_name: first, last_name: rest.join(" "), phone, email, stage: "new", note: null, next_on: null, lost_reason: null, member_id: null,
            source: ["instagram", "tiktok", "snapchat", "google", "whatsapp"].includes(from) ? from : "website", from_page: true,
            contacted_at: null, closed_at: null, created_at: new Date().toISOString(), ...asked,
          });
          count(tables, page.handle, args.p_source, "enquiries");
        }
        tables.persist();
      }
      return ok({ sent: true });
    }

    case "my_page":
      return myPage(tables);

    case "my_page_save": {
      const digits = whatsAppDigits(String(args.p_whatsapp ?? ""), String(tables.rows("gym_settings")[0]?.currency ?? "SAR"));
      const account = String(args.p_instagram ?? "").trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?(instagram\.com\/)?@?/, "").replace(/[/?#].*$/, "");
      if (digits && !/^[1-9]\d{9,14}$/.test(digits)) return refuse("The WhatsApp number needs its country code", "22023", "page_whatsapp");
      if (account && !/^[a-z0-9._]{1,30}$/.test(account)) return refuse("This is not an Instagram name", "22023", "page_instagram");
      Object.assign(mine(tables), { on: args.p_page_on === true, whatsapp: digits || null, instagram: account || null, show_classes: args.p_show_classes === true, show_locations: args.p_show_locations === true });
      tables.persist();
      return myPage(tables);
    }

    case "my_page_link": {
      const handle = String(args.p_handle ?? "").trim().toLowerCase();
      const page = mine(tables);
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(handle) || handle.length < 3 || handle.length > 30) return refuse("Use 3 to 30 letters, numbers and dashes", "22023", "page_name_bad");
      if (others().some((o) => o.handle === handle)) return refuse("This name is taken", "23505", "page_name_taken");
      if (/mtdrb|newmux/.test(handle) || ["admin", "support", "gym", "coach"].includes(handle)) return refuse("This name cannot be used", "22023", "page_name_reserved");
      if (handle !== page.handle) {
        page.old_links = [...(page.handle ? [page.handle] : []), ...page.old_links].filter((l) => l !== handle);
        page.handle = handle;
      }
      tables.persist();
      return myPage(tables);
    }

    default:
      return undefined;
  }
}
