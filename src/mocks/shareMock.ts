// Stand-in for share_open() in the demo: /s/demo-workout, /s/demo-month and
// /s/demo-invoice, with -ar for Arabic. Any other link is closed.

const pages: Record<string, { kind: string; page: unknown }> = {
  "demo-workout": {
    kind: "workout",
    page: {
      day: "2026-12-20", title: "Leg day", duration_min: 55, notes: "Great depth on the squats.",
      sets: [
        { exercise: "Back Squat", reps: 8, weight_kg: 80, record: false },
        { exercise: "Back Squat", reps: 5, weight_kg: 92.5, record: true },
        { exercise: "Assault Bike", reps: 1, weight_kg: null, record: false, seconds: 750, distance_m: 6200 },
        { exercise: "Plank", reps: 1, weight_kg: null, record: false, seconds: 45 },
      ],
    },
  },
  "demo-month": {
    kind: "month",
    page: {
      month: "2026-11", comment: "A strong month. Keep the protein up.", sessions: 9, workouts: 11,
      lifts: [{ exercise: "Back Squat", weight_kg: 92.5, before_kg: 85 }, { exercise: "Bench Press", weight_kg: 60, before_kg: null }],
      measurements: [{ what: "weight", unit: "kg", value: 81.4, before: 83 }, { what: "Waist", unit: "cm", value: 88, before: 91 }],
      goals: [
        { kind: "measurement", what: "weight", title: "", start: 85, target: 78, current: 81.4, status: "active" },
        { kind: "other", what: "", title: "First pull-up", start: null, target: null, current: null, status: "reached" },
      ],
    },
  },
  "demo-invoice": {
    kind: "invoice",
    page: {
      number: "INV-20261220-AB12CD34", issue_date: "2026-12-20", due_date: "2026-12-27", paid_date: null, status: "pending", currency: "BHD",
      net: 100, tax: 10, total: 110, paid: 40, items: [{ description: "Ten training sessions", quantity: 1, unit_price: 100 }],
    },
  },
};

export function mockShareRpc(name: string, args?: Record<string, unknown>) {
  if (name !== "share_open") return null;
  const token = String(args?.p_token ?? "");
  const found = pages[token.replace(/-ar$/, "")];
  return {
    data: found ? { ...found, lang: token.endsWith("-ar") ? "ar" : "en", business: "Peak Performance Coaching", first_name: "Sara" } : null,
    error: null,
  };
}
