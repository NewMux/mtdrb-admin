// The key the website is built with is there for everybody who opens it to read, so it has to be
// Supabase's public one: the publishable key (sb_publishable_...). Run by scripts/check-env.mjs.

const roleOf = (jwt) => {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).role;
  } catch {
    return undefined;
  }
};

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

/**
 * What is wrong with the key, or null.
 * - "secret": one that opens everything and must never leave the server.
 * - "old": the "anon" key (eyJ...), which Supabase ends in early 2027. Only for a project at
 *   supabase.co: a copy of Supabase you run yourself still works with it (SELF_HOSTING.md).
 */
export function publicKeyProblem(key, url) {
  const value = (key ?? "").trim();
  if (value.startsWith("sb_secret_") || roleOf(value) === "service_role") return "secret";
  return value.startsWith("eyJ") && hostOf(url ?? "").endsWith(".supabase.co") ? "old" : null;
}
