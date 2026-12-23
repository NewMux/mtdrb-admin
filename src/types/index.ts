import { UserRole } from "./roles";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  metadata: {
    paid: boolean;
    tenantId: string;
  };
}

export interface Class {
  id: string;
  tenant_id: string;
  name: string;
  /** Older callers; a class keeps its type in `metadata.type` and its place in `room`. */
  type?: string;
  start_time: string;
  end_time: string;
  location?: string;
  trainer_id?: string;
  capacity: number;
  price?: number | null;
  description?: string | null;
  created_at: string | null;
  status?: string;
  room?: string | null;
  /** Places taken (booked, checked in or completed); the database keeps it. */
  current_bookings?: number | null;
  metadata?: { type?: string | null } | null;
  /** The joined trainer, when the query asks for it. */
  trainers?: { first_name?: string | null; last_name?: string | null; email?: string | null } | null;
}

export type PaymentMethodType =
  | "cash"
  | "card"
  | "bank_transfer"
  | "online"
  | "other"
  // Expenses only: an invoice takes the methods in utils/invoiceFields.ts.
  | "cheque"
  | "digital_wallet";

// The values the `invoices_type_check` CHECK constraint accepts.
export type InvoiceType = "membership" | "personal_training" | "class" | "product" | "other";

// Matches the live database's `invoices_status_check` CHECK constraint
// exactly - see src/utils/invoiceStatus.ts. Any other casing (e.g.
// "Paid", "Unpaid") is rejected by Postgres on write.
export interface ApiResponse<T> {
  data: T | null;
  error: Error | null;
}

export interface ApiError {
  message: string;
  code: string;
  details?: string;
}

export interface Trainer {
  id: string;
  tenant_id: string;
  name: string;
  email: string;
  phone: string;
  status: "active" | "inactive" | "on_leave";
  specialties: string[];
  bio: string;
  profile_image_url: string;
  hourly_rate: number;
  rating: number;
  created_at: string;
  classes?: Class[];
  performance?: TrainerPerformance[];
}

export interface TrainerPerformance {
  id: string;
  trainer_id: string;
  month: string;
  total_classes: number;
  total_revenue: number;
  average_rating: number;
  attendance_rate: number;
  created_at: string;
}

export interface Task {
  id: string;
  tenant_id: string;
  member_id: string;
  title: string;
  description: string;
  type: "follow_up" | "payment_reminder" | "renewal" | "check_in" | "other";
  priority: "low" | "medium" | "high" | "urgent";
  status: "pending" | "in_progress" | "completed" | "cancelled";
  due_date: string;
  assigned_to: string;
  tags?: string[];
  created_by: string;
  created_at: string;
  updated_at: string;
  completed_at?: string;
}

/** Business hours for a single day */
export interface DayBusinessHours {
  is_open: boolean;
  open_time?: string; // HH:mm format
  close_time?: string; // HH:mm format
}

/** Weekly business hours configuration */
export interface BusinessHours {
  sunday: DayBusinessHours;
  monday: DayBusinessHours;
  tuesday: DayBusinessHours;
  wednesday: DayBusinessHours;
  thursday: DayBusinessHours;
  friday: DayBusinessHours;
  saturday: DayBusinessHours;
}

/** Booking policies configuration */
export interface Branch {
  id: string;
  tenant_id: string;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  manager_name?: string;
  is_active: boolean;
  business_hours?: BusinessHours;
  created_at?: string;
  updated_at?: string;
}

