// Demo stand-in for the owner's side of 20270131090000_recipes.sql: shared recipes, their
// reports, the word list and who may not share. Nothing runs when this is imported.
import type { PlatformRecipe } from "../types/platformAdmin";
import type { ControlsDeps, MockResult } from "./platformControlsMock";

const HOUR = 3_600_000;
const back = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const ok = (data: unknown): MockResult => ({ data, error: null });
const fail = (message: string, code = "22023"): MockResult => ({ data: null, error: { message, code } });

type Row = Omit<PlatformRecipe, "author_email" | "stopped">;
interface State {
  recipes: Row[];
  terms: { term: string; allowed: boolean }[];
  stopped: { user_id: string; reason: string; created_at: string }[];
}
let state: State | null = null;

function world(): State {
  if (state) return state;
  const ingredient = (name: string, amount: number, kcal: number, protein_g: number, carbs_g: number, fat_g: number, scanned = false) => ({
    name, amount, unit: "g", kcal, protein_g, carbs_g, fat_g, ...(scanned ? { scanned } : {}),
  });
  const recipe = (id: string, name: string, author_id: string, hours: number, extra: Partial<Row>): Row => ({
    id, code: `demo${id}`, name, servings: 4, ingredients: [], instructions: null, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0,
    named: true, author_id, shared_at: back(hours), updated_at: back(hours), state: "live", flagged: false, kept_at: null, odd: [], people: 0, reports: [], ...extra,
  });
  state = {
    recipes: [
      recipe("r1", "Chicken machboos", "demo-c-1", 400, {
        kcal: 499, protein_g: 44.8, carbs_g: 63, fat_g: 5.2, people: 38,
        ingredients: [ingredient("Chicken breast", 500, 165, 31, 0, 3.6), ingredient("White rice", 900, 130, 2.7, 28, 0.3)],
        instructions: "Fry the onions with the spices.\nAdd the chicken, then the rice.",
      }),
      recipe("r2", "Protein oats", "demo-c-2", 90, {
        named: false, servings: 1, kcal: 436, protein_g: 29.1, carbs_g: 57.5, fat_g: 9.9, people: 4, state: "waiting",
        ingredients: [ingredient("Oats", 80, 380, 13, 66, 7), ingredient("Whey powder", 30, 440, 62.3, 15.7, 14.3, true)],
        reports: [
          { reason: "copied", note: "This is from a cookbook.", created_at: back(26) },
          { reason: "figures", note: null, created_at: back(20) },
          { reason: "spam", note: null, created_at: back(4) },
        ],
      }),
      recipe("r3", "Cocoa cup", "demo-c-3", 30, {
        servings: 1, kcal: 100, protein_g: 20, carbs_g: 58, fat_g: 14, flagged: true, odd: ["Dark cocoa"],
        ingredients: [ingredient("Dark cocoa", 100, 100, 20, 58, 14)],
      }),
    ],
    terms: [
      ...["pork", "bacon", "ham", "beer", "wine", "خنزير", "الخمر"].map((term) => ({ term, allowed: false })),
      ...["beef bacon", "turkey ham", "wine vinegar"].map((term) => ({ term, allowed: true })),
    ],
    stopped: [],
  };
  return state;
}

/** Null when `name` is not one of these functions. */
export function mockPlatformRecipes(name: string, args: Record<string, unknown>, deps: ControlsDeps): MockResult | null {
  const reason = String(args.p_reason ?? "").trim();
  switch (name) {
    case "platform_list_recipes": {
      const w = world();
      const filter = String(args.p_filter ?? "reported");
      const search = String(args.p_search ?? "").trim().toLowerCase();
      const fits = (r: Row, f: string) =>
        f === "reported" ? r.reports.length > 0 : f === "hidden" ? r.state === "waiting" || r.state === "hidden" : f === "flagged" ? r.flagged : true;
      const count = (f: string) => w.recipes.filter((r) => fits(r, f)).length;
      const rows = w.recipes
        .filter((r) => fits(r, filter))
        .map((r) => ({ ...r, author_email: deps.customerEmail(r.author_id), stopped: w.stopped.some((p) => p.user_id === r.author_id) }))
        .filter((r) => !search || r.name.toLowerCase().includes(search) || (r.author_email ?? "").includes(search));
      const from = Number(args.p_offset ?? 0);
      return ok({
        total: rows.length,
        counts: { reported: count("reported"), hidden: count("hidden"), flagged: count("flagged"), all: count("all") },
        rows: rows.slice(from, from + Number(args.p_limit ?? 20)),
      });
    }
    case "platform_recipe_decide": {
      const w = world();
      const recipe = w.recipes.find((r) => r.id === args.p_id);
      if (!recipe) return fail("Recipe not found", "P0002");
      const closed = recipe.reports.length;
      recipe.reports = [];
      if (args.p_action === "keep") Object.assign(recipe, { state: "live", flagged: false, kept_at: back(0) });
      else if (args.p_action === "hide") recipe.state = "hidden";
      else {
        w.recipes.filter((r) => r.author_id === recipe.author_id).forEach((r) => (r.state = "hidden"));
        w.stopped.push({ user_id: recipe.author_id, reason, created_at: back(0) });
      }
      const action = args.p_action === "keep" ? "keep_recipe" : args.p_action === "hide" ? "hide_recipe" : "stop_recipes";
      deps.logAudit(action, null, { reason, name: recipe.name, user_id: recipe.author_id, reports: closed });
      return ok({ id: recipe.id, closed });
    }
    case "platform_recipe_rules": {
      const w = world();
      return ok({ terms: [...w.terms].sort((a, b) => a.term.localeCompare(b.term)), stopped: w.stopped.map((p) => ({ ...p, email: deps.customerEmail(p.user_id) })) });
    }
    case "platform_blocked_term_set": {
      const w = world();
      const term = String(args.p_term ?? "").trim().toLowerCase();
      if (term.length < 2) return fail("Write the word");
      w.terms = w.terms.filter((t) => t.term !== term);
      if (args.p_state !== "none") w.terms.push({ term, allowed: args.p_state === "allowed" });
      deps.logAudit("set_blocked_term", null, { reason, term, state: args.p_state });
      return ok({ term, state: args.p_state });
    }
    case "platform_recipe_allow_person": {
      const w = world();
      w.stopped = w.stopped.filter((p) => p.user_id !== args.p_user);
      deps.logAudit("allow_recipes", null, { reason, user_id: args.p_user });
      return ok(null);
    }
    default:
      return null;
  }
}
