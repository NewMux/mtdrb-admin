import { publicKeyProblem } from "./publicKey.mjs";

const required = [
  ["VITE_SUPABASE_URL", "the Supabase project URL"],
  ["VITE_SUPABASE_ANON_KEY", "the project's publishable key (sb_publishable_...)"],
];

const missing = required.filter(([name]) => !process.env[name]?.trim());

if (missing.length > 0) {
  console.error("Production build cannot start because required public environment variables are missing:");
  for (const [name, description] of missing) {
    console.error(`- ${name}: ${description}`);
  }
  console.error("Configure these values in the deployment provider and run the build again.");
  process.exit(1);
}

try {
  const url = new URL(process.env.VITE_SUPABASE_URL);
  if (!/^https?:$/.test(url.protocol)) throw new Error("unsupported protocol");
} catch {
  console.error("VITE_SUPABASE_URL must be a valid http(s) URL.");
  process.exit(1);
}

const keyProblem = publicKeyProblem(process.env.VITE_SUPABASE_ANON_KEY, process.env.VITE_SUPABASE_URL);
if (keyProblem === "secret") {
  console.error("VITE_SUPABASE_ANON_KEY is a secret key, and everybody who opens the website could read it.");
  console.error("Use the project's publishable key (sb_publishable_...), and replace the secret one in Supabase if it was ever in a build.");
  process.exit(1);
}
if (keyProblem === "old") {
  console.warn("Warning: VITE_SUPABASE_ANON_KEY is Supabase's old public key, which stops working in early 2027. Put the project's publishable key in its place (DEPLOYMENT.md, \"Supabase's keys\").");
}

// No checkout settings to check: gyms subscribe in the MTDRB Go app (App Store),
// not on the web. scripts/checkoutConfig.mjs is the retired Paddle check.

// CAPTCHA works only with both halves: with the site key here and nothing in Supabase it
// protects nothing, and on in Supabase it stops MTDRB Go's email sign-in (DEPLOYMENT.md,
// "Self-serve sign-up").
if (process.env.VERCEL_ENV === "production" && process.env.VITE_TURNSTILE_SITE_KEY?.trim()) {
  console.warn("Warning: VITE_TURNSTILE_SITE_KEY is set. CAPTCHA in Supabase Auth locks out MTDRB Go's email sign-in until an app build sends a token too.");
}

console.log("Production environment check passed.");
