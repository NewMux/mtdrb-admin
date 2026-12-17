import React from "react";
import { Navigate } from "react-router-dom";
import { useBusinessKind } from "../../hooks/useBusinessKind";

/**
 * Pages a personal trainer's business doesn't have, as in MTDRB Go: the staff list,
 * front-desk check-in, the point of sale and branches. A trainer opening one (an old
 * link, a bookmark) goes to the dashboard. Arrangement only: the database rules are
 * the same for both kinds of business.
 */
export function GymOnly({ children }: { children: React.ReactNode }) {
  const { isTrainer } = useBusinessKind();
  if (isTrainer) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

export default GymOnly;
