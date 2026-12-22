// A trainer's private calendar address (see handler.ts). Calendar apps send no
// sign-in, so verify_jwt is off (supabase/config.toml): the token in the address
// is the key, checked by calendar_feed_events() against its hash.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { reportSoon, supabaseErrorSink } from "../_shared/report-error.ts";
import { handleFeed, type Feed } from "./handler.ts";

const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const errorSink = supabaseErrorSink(service);

Deno.serve(async (req) => {
  const result = await handleFeed(
    { method: req.method, path: new URL(req.url).pathname },
    {
      async load(token) {
        const { data, error } = await service.rpc("calendar_feed_events", { p_token: token });
        if (error) throw error;
        return data as Feed | null;
      },
      now: () => new Date(),
      log(message, detail) {
        console.error(`calendar-feed: ${message}`, detail ?? "");
        reportSoon(errorSink, "calendar-feed", message, detail);
      },
    },
  );
  return new Response(result.body, { status: result.status, headers: result.headers });
});
