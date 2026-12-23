/**
 * Dev-only stand-in for the bell (my_notices, my_notices_read), used by the mock Supabase
 * client. A few notices for each kind of account, in the words the database uses
 * (supabase/migrations/20270120090000_phone_notifications.sql).
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

type MockResult = { data: unknown; error: null };
type Audience = "gyms" | "trainers" | "customers";

interface Demo {
  id: string;
  kind: string;
  hoursAgo: number;
  member?: string;
  title: [string, string];
  body: [string, string];
}

const DEMO: Record<Audience, Demo[]> = {
  gyms: [
    { id: "g1", kind: "lead", hoursAgo: 0.4, title: ["New enquiry", "استفسار جديد"], body: ["Noor S. is asking about your gym.", "استفسار من Noor S. عن ناديك."] },
    { id: "g2", kind: "task", hoursAgo: 5, title: ["New task for you", "مهمة جديدة لك"], body: ["Order resistance bands", "Order resistance bands"] },
    { id: "g3", kind: "task", hoursAgo: 28, title: ["New task for you", "مهمة جديدة لك"], body: ["Check the first-aid box", "Check the first-aid box"] },
  ],
  trainers: [
    { id: "t1", kind: "client_booked", hoursAgo: 0.6, member: "Emily Chen", title: ["New booking", "حجز جديد"], body: ["Emily C.: PT session, tomorrow, 18:00.", "حجز جديد من Emily C.: PT session، غدًا، 18:00."] },
    { id: "t4", kind: "day_ahead", hoursAgo: 2, title: ["Tomorrow: 4 sessions", "جلسات الغد: 4"], body: ["The first is at 07:00: PT session.", "أولها الساعة 07:00: PT session."] },
    { id: "t2", kind: "programme_done", hoursAgo: 3, member: "Emily Chen", title: ["Training done", "اكتمل التمرين"], body: ["Emily C. finished Day A.", "اكتمل يوم من برنامج Emily C.: Day A."] },
    { id: "t3", kind: "form_filled", hoursAgo: 30, member: "Emily Chen", title: ["Health form filled in", "نموذج صحي جديد"], body: ["Emily C. filled in the health form. Read it before you train together.", "نموذج صحي من Emily C. اقرأه قبل التدريب معًا."] },
  ],
  customers: [
    { id: "c1", kind: "place_free", hoursAgo: 1, title: ["You have a place", "أصبح لك مكان"], body: ["You got a place from the waitlist: Yoga, tomorrow, 18:00.", "حصلت على مكان من قائمة الانتظار: Yoga، غدًا، 18:00."] },
    { id: "c3", kind: "class_soon", hoursAgo: 23, title: ["Your class starts at 18:00", "حصتك تبدأ الساعة 18:00"], body: ["HIIT, Iron House", "HIIT، Iron House"] },
    { id: "c4", kind: "friend_days", hoursAgo: 25, title: ["You earned 30 days free", "حصلت على 30 يومًا مجانًا"], body: ["A friend you invited is under way. Start your free days whenever you like.", "صديق دعوته بدأ يسجّل نشاطه. ابدأ أيامك المجانية متى شئت."] },
    { id: "c2", kind: "programme", hoursAgo: 26, title: ["New programme", "برنامج جديد"], body: ["Your coach has a programme for you: Strength.", "لديك برنامج من مدربك: Strength."] },
  ],
};

/** Read in this tab; the newest of each list starts unread. */
let read: Set<string> | null = null;
const seen = () => (read ??= new Set(Object.values(DEMO).flatMap((list) => list.slice(1).map((n) => n.id))));

export function mockNoticesRpc(name: string, args: Record<string, unknown> | undefined, audience: Audience): MockResult | null {
  if (name === "my_notices_read") {
    const ids = Array.isArray(args?.p_ids) ? args.p_ids.map(String) : DEMO[audience].map((n) => n.id);
    ids.forEach((id) => seen().add(id));
    return { data: null, error: null };
  }
  if (name !== "my_notices") return null;
  const language = args?.p_language === "ar" ? 1 : 0;
  const items = DEMO[audience].map((n) => ({
    id: n.id,
    kind: n.kind,
    title: n.title[language],
    body: n.body[language],
    member_id: null,
    member_name: n.member ?? null,
    about: {},
    at: new Date(Date.now() - n.hoursAgo * 3_600_000).toISOString(),
    read: seen().has(n.id),
  }));
  return { data: { unread: items.filter((n) => !n.read).length, items }, error: null };
}
