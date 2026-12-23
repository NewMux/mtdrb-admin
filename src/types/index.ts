// Re-export Member from member.ts to avoid conflicts
export type { Member, MemberFormData } from "./member";
export {
  MEMBERSHIP_TYPES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  FITNESS_GOALS,
  COMMON_TAGS,
} from "./member";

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
export type InvoiceStatus = "draft" | "pending" | "paid" | "overdue" | "cancelled";

export type ExpenseCategory =
  | "Salaries"
  | "Rent"
  | "Utilities"
  | "Equipment"
  | "Cleaning"
  | "Subscriptions"
  | "Marketing"
  | "Insurance"
  | "Maintenance"
  | "Software"
  | "Office Supplies"
  | "Other";

// The values the `expenses_status_check` CHECK constraint accepts.
export type ExpenseStatus = "pending" | "approved" | "rejected" | "cancelled";

export type RecurringFrequency = "weekly" | "monthly" | "quarterly" | "yearly";

// A tax rate in percent. Gyms configure their own (config/gymConfig.ts), so this
// is not limited to a fixed list.
export type VatRate = number;

export interface LineItem {
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: VatRate;
  discount_percentage: number;
  total: number;
}

export interface Invoice {
  id?: string;
  invoice_number?: string;
  member_id?: string;
  tenant_id?: string;
  type?: InvoiceType;
  status?: InvoiceStatus;
  issue_date?: string;
  due_date?: string;
  line_items?: LineItem[];
  subtotal?: number;
  vat_total?: number;
  discount_total?: number;
  total?: number;
  payment_method?: PaymentMethodType;
  paid_amount?: number;
  currency?: string;
  notes?: string;
  attachments?: string[];
  created_at?: string;
  updated_at?: string;
  title?: string;
  amount?: number;
  member?: {
    id: string;
    name: string;
    email: string;
    phone: string;
    vat_number?: string;
  };
  audit_trail?: {
    action: string;
    timestamp: string;
    user: string;
    details: string;
  }[];
  metadata?: Record<string, unknown>;
}

export interface Expense {
  id: string;
  tenant_id: string;
  created_by: string;
  title: string;
  date: string;
  amount: number;
  category: ExpenseCategory;
  payment_method: PaymentMethodType;
  vendor?: string;
  description?: string;
  receipt_url?: string;
  status: ExpenseStatus;
  currency: string;
  recurring: boolean;
  recurring_frequency?: RecurringFrequency;
  internal_notes?: string;
  public_notes?: string;
  created_at: string;
  updated_at: string;
  country_code?: string;
  vat_amount?: number;
  updated_by?: string;
}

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

