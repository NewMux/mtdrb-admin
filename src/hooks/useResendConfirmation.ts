import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import type { CaptchaState } from "./useCaptcha";

const COOLDOWN_SECONDS = 60;

/**
 * "Resend the email" after a sign-up that has to be confirmed. Supabase limits resends, so
 * there is a minute between two, after a failure as well.
 */
export function useResendConfirmation(email: string, emailRedirectTo: string, captcha: CaptchaState) {
  const [seconds, setSeconds] = useState(0);
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const resend = async () => {
    if (seconds > 0) return;
    setState("idle");
    const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo, captchaToken: captcha.token } });
    captcha.reset();
    setState(error ? "error" : "sent");
    setSeconds(COOLDOWN_SECONDS);
  };

  return { seconds, state, resend, wait: () => setSeconds(COOLDOWN_SECONDS) };
}
