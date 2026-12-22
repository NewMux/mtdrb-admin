import React from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import MfaGate from "./MfaGate";
import { staffMfaCopy } from "./mfaCopy";

/**
 * Asks staff for a code before the dashboard opens, when their business has two-step
 * sign-in on (Settings -> Security). Which screen to show is all this decides: the
 * database refuses the admin tier to a session without the second step
 * (20270108090000_staff_mfa.sql).
 */
export default function StaffMfaGuard({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const { userMetadata, refreshSession } = useAuth();
  if (userMetadata?.mfa_required) return <MfaGate copy={staffMfaCopy(t)} onVerified={refreshSession} />;
  return <>{children}</>;
}
