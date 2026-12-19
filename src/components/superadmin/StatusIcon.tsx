import React from "react";
import { FiAlertTriangle, FiCheckCircle, FiXOctagon } from "react-icons/fi";

export type HealthStatus = "good" | "warning" | "critical";

// The console's status colours. Colour is never the only signal: each status has
// its own icon shape and a written label.
const STATUS = {
  good: { Icon: FiCheckCircle, color: "#0aac23" },
  warning: { Icon: FiAlertTriangle, color: "#fbb315" },
  critical: { Icon: FiXOctagon, color: "#dc3c3d" },
} as const;

interface StatusIconProps {
  status: HealthStatus;
  /** Always shown next to the icon, e.g. "Working", "2 checks failed". */
  label: React.ReactNode;
  className?: string;
}

export default function StatusIcon({ status, label, className = "" }: StatusIconProps) {
  const { Icon, color } = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm text-gray-700 dark:text-gray-200 ${className}`}>
      <Icon className="h-4 w-4 shrink-0" style={{ color }} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
