// Written by scripts/gen-db-types.mjs from the database the migrations build: do not edit by hand.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      activities: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          type: "member" | "payment" | "class" | "signup" | "renewal" | "booking" | "login";
          title: string;
          description: string;
          user: string | null;
          amount: string | null;
          status: "success" | "pending" | "failed" | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          type: "member" | "payment" | "class" | "signup" | "renewal" | "booking" | "login";
          title: string;
          description: string;
          user?: string | null;
          amount?: string | null;
          status?: "success" | "pending" | "failed" | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          type?: "member" | "payment" | "class" | "signup" | "renewal" | "booking" | "login";
          title?: string;
          description?: string;
          user?: string | null;
          amount?: string | null;
          status?: "success" | "pending" | "failed" | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "activities_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      attendance_connectors: {
        Row: {
          id: string;
          tenant_id: string;
          branch_id: string | null;
          provider: string;
          connection_type: "webhook" | "cloud_api" | "local_gateway" | "csv" | "manual";
          status: "pending" | "active" | "error" | "revoked";
          credentials_ref: string | null;
          last_sync_at: string | null;
          metadata: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          branch_id?: string | null;
          provider?: string;
          connection_type?: "webhook" | "cloud_api" | "local_gateway" | "csv" | "manual";
          status?: "pending" | "active" | "error" | "revoked";
          credentials_ref?: string | null;
          last_sync_at?: string | null;
          metadata?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          branch_id?: string | null;
          provider?: string;
          connection_type?: "webhook" | "cloud_api" | "local_gateway" | "csv" | "manual";
          status?: "pending" | "active" | "error" | "revoked";
          credentials_ref?: string | null;
          last_sync_at?: string | null;
          metadata?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_connectors_branch_id_fkey";
            columns: ["branch_id"];
            isOneToOne: false;
            referencedRelation: "branches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_connectors_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      attendance_devices: {
        Row: {
          id: string;
          tenant_id: string;
          branch_id: string | null;
          connector_id: string | null;
          name: string;
          device_type: "kiosk" | "terminal" | "gateway" | "qr" | "nfc" | "manual";
          external_device_id: string | null;
          status: "active" | "paused" | "revoked";
          last_seen_at: string | null;
          metadata: Record<string, unknown>;
          created_at: string;
          updated_at: string;
          direction: "check_in" | "check_out" | "auto";
          key_hint: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          branch_id?: string | null;
          connector_id?: string | null;
          name: string;
          device_type?: "kiosk" | "terminal" | "gateway" | "qr" | "nfc" | "manual";
          external_device_id?: string | null;
          status?: "active" | "paused" | "revoked";
          last_seen_at?: string | null;
          metadata?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
          direction?: "check_in" | "check_out" | "auto";
          key_hint?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          branch_id?: string | null;
          connector_id?: string | null;
          name?: string;
          device_type?: "kiosk" | "terminal" | "gateway" | "qr" | "nfc" | "manual";
          external_device_id?: string | null;
          status?: "active" | "paused" | "revoked";
          last_seen_at?: string | null;
          metadata?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
          direction?: "check_in" | "check_out" | "auto";
          key_hint?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_devices_branch_id_fkey";
            columns: ["branch_id"];
            isOneToOne: false;
            referencedRelation: "branches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_devices_connector_id_fkey";
            columns: ["connector_id"];
            isOneToOne: false;
            referencedRelation: "attendance_connectors";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_devices_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      attendance_events: {
        Row: {
          id: string;
          tenant_id: string;
          branch_id: string | null;
          member_id: string;
          connector_id: string | null;
          device_id: string | null;
          external_event_id: string;
          occurred_at: string;
          received_at: string;
          direction: "check_in" | "check_out" | "access";
          method: "qr" | "pin" | "passkey" | "nfc" | "vendor_biometric" | "staff";
          source_type: "web" | "device" | "gateway" | "vendor_cloud" | "import";
          status: "accepted" | "duplicate" | "unresolved" | "rejected" | "review";
          metadata: Record<string, unknown>;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          branch_id?: string | null;
          member_id: string;
          connector_id?: string | null;
          device_id?: string | null;
          external_event_id: string;
          occurred_at?: string;
          received_at?: string;
          direction?: "check_in" | "check_out" | "access";
          method?: "qr" | "pin" | "passkey" | "nfc" | "vendor_biometric" | "staff";
          source_type?: "web" | "device" | "gateway" | "vendor_cloud" | "import";
          status?: "accepted" | "duplicate" | "unresolved" | "rejected" | "review";
          metadata?: Record<string, unknown>;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          branch_id?: string | null;
          member_id?: string;
          connector_id?: string | null;
          device_id?: string | null;
          external_event_id?: string;
          occurred_at?: string;
          received_at?: string;
          direction?: "check_in" | "check_out" | "access";
          method?: "qr" | "pin" | "passkey" | "nfc" | "vendor_biometric" | "staff";
          source_type?: "web" | "device" | "gateway" | "vendor_cloud" | "import";
          status?: "accepted" | "duplicate" | "unresolved" | "rejected" | "review";
          metadata?: Record<string, unknown>;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_events_branch_id_fkey";
            columns: ["branch_id"];
            isOneToOne: false;
            referencedRelation: "branches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_events_connector_id_fkey";
            columns: ["connector_id"];
            isOneToOne: false;
            referencedRelation: "attendance_connectors";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_events_device_id_fkey";
            columns: ["device_id"];
            isOneToOne: false;
            referencedRelation: "attendance_devices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_events_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_events_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      attendance_member_identities: {
        Row: {
          id: string;
          tenant_id: string;
          member_id: string;
          connector_id: string | null;
          identity_type: "vendor_user_id" | "badge_uid_hash" | "qr_token_hash" | "passkey_credential";
          external_identifier: string;
          status: "active" | "revoked" | "pending";
          last_used_at: string | null;
          metadata: Record<string, unknown>;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          member_id: string;
          connector_id?: string | null;
          identity_type: "vendor_user_id" | "badge_uid_hash" | "qr_token_hash" | "passkey_credential";
          external_identifier: string;
          status?: "active" | "revoked" | "pending";
          last_used_at?: string | null;
          metadata?: Record<string, unknown>;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          member_id?: string;
          connector_id?: string | null;
          identity_type?: "vendor_user_id" | "badge_uid_hash" | "qr_token_hash" | "passkey_credential";
          external_identifier?: string;
          status?: "active" | "revoked" | "pending";
          last_used_at?: string | null;
          metadata?: Record<string, unknown>;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_member_identities_connector_id_fkey";
            columns: ["connector_id"];
            isOneToOne: false;
            referencedRelation: "attendance_connectors";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_member_identities_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_member_identities_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      branches: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          address: string | null;
          phone: string | null;
          email: string | null;
          is_active: boolean | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          address?: string | null;
          phone?: string | null;
          email?: string | null;
          is_active?: boolean | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          address?: string | null;
          phone?: string | null;
          email?: string | null;
          is_active?: boolean | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "branches_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      class_bookings: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          class_id: string;
          member_id: string;
          status: "booked" | "checked_in" | "completed" | "cancelled" | "no_show";
          check_in_time: string | null;
          check_out_time: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          class_id: string;
          member_id: string;
          status?: "booked" | "checked_in" | "completed" | "cancelled" | "no_show";
          check_in_time?: string | null;
          check_out_time?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          class_id?: string;
          member_id?: string;
          status?: "booked" | "checked_in" | "completed" | "cancelled" | "no_show";
          check_in_time?: string | null;
          check_out_time?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "class_bookings_class_id_fkey";
            columns: ["class_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "class_bookings_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "class_bookings_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      class_waitlist: {
        Row: {
          id: string;
          tenant_id: string;
          class_id: string;
          member_id: string;
          position: number;
          status: "waiting" | "notified" | "enrolled" | "expired" | "cancelled" | null;
          created_at: string | null;
          updated_at: string | null;
          notified_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          class_id: string;
          member_id: string;
          position?: number;
          status?: "waiting" | "notified" | "enrolled" | "expired" | "cancelled" | null;
          created_at?: string | null;
          updated_at?: string | null;
          notified_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          class_id?: string;
          member_id?: string;
          position?: number;
          status?: "waiting" | "notified" | "enrolled" | "expired" | "cancelled" | null;
          created_at?: string | null;
          updated_at?: string | null;
          notified_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "class_waitlist_class_id_fkey";
            columns: ["class_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "class_waitlist_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "class_waitlist_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      classes: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          name: string;
          description: string | null;
          trainer_id: string;
          start_time: string;
          end_time: string;
          capacity: number;
          current_bookings: number | null;
          status: "scheduled" | "in_progress" | "completed" | "cancelled";
          room: string | null;
          price: number | null;
          metadata: Record<string, unknown> | null;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          name: string;
          description?: string | null;
          trainer_id: string;
          start_time: string;
          end_time: string;
          capacity: number;
          current_bookings?: number | null;
          status?: "scheduled" | "in_progress" | "completed" | "cancelled";
          room?: string | null;
          price?: number | null;
          metadata?: Record<string, unknown> | null;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          name?: string;
          description?: string | null;
          trainer_id?: string;
          start_time?: string;
          end_time?: string;
          capacity?: number;
          current_bookings?: number | null;
          status?: "scheduled" | "in_progress" | "completed" | "cancelled";
          room?: string | null;
          price?: number | null;
          metadata?: Record<string, unknown> | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "classes_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "classes_trainer_id_fkey";
            columns: ["trainer_id"];
            isOneToOne: false;
            referencedRelation: "trainers";
            referencedColumns: ["id"];
          },
        ];
      };
      expenses: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          description: string;
          amount: number;
          vat_amount: number | null;
          category: string | null;
          date: string;
          status: "pending" | "approved" | "rejected" | "cancelled" | null;
          payment_method: string | null;
          vendor: string | null;
          receipt_url: string | null;
          metadata: Record<string, unknown> | null;
          title: string;
          recurring: boolean | null;
          recurring_frequency: "weekly" | "monthly" | "quarterly" | "yearly" | null;
          country_code: string | null;
          internal_notes: string | null;
          public_notes: string | null;
          created_by: string | null;
          updated_by: string | null;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          description: string;
          amount: number;
          vat_amount?: number | null;
          category?: string | null;
          date: string;
          status?: "pending" | "approved" | "rejected" | "cancelled" | null;
          payment_method?: string | null;
          vendor?: string | null;
          receipt_url?: string | null;
          metadata?: Record<string, unknown> | null;
          title: string;
          recurring?: boolean | null;
          recurring_frequency?: "weekly" | "monthly" | "quarterly" | "yearly" | null;
          country_code?: string | null;
          internal_notes?: string | null;
          public_notes?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          description?: string;
          amount?: number;
          vat_amount?: number | null;
          category?: string | null;
          date?: string;
          status?: "pending" | "approved" | "rejected" | "cancelled" | null;
          payment_method?: string | null;
          vendor?: string | null;
          receipt_url?: string | null;
          metadata?: Record<string, unknown> | null;
          title?: string;
          recurring?: boolean | null;
          recurring_frequency?: "weekly" | "monthly" | "quarterly" | "yearly" | null;
          country_code?: string | null;
          internal_notes?: string | null;
          public_notes?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "expenses_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      gym_settings: {
        Row: {
          id: string;
          tenant_id: string;
          currency: string;
          vat_rate: number | null;
          vat_enabled: boolean | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
          require_staff_mfa: boolean;
          ai_share_injuries: boolean;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          currency?: string;
          vat_rate?: number | null;
          vat_enabled?: boolean | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
          require_staff_mfa?: boolean;
          ai_share_injuries?: boolean;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          currency?: string;
          vat_rate?: number | null;
          vat_enabled?: boolean | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
          require_staff_mfa?: boolean;
          ai_share_injuries?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "gym_settings_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      health_check: {
        Row: {
          id: string;
          created_at: string | null;
          status: "healthy" | "unhealthy";
          message: string | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          status: "healthy" | "unhealthy";
          message?: string | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          status?: "healthy" | "unhealthy";
          message?: string | null;
        };
        Relationships: [];
      };
      invoices: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          member_id: string;
          type: "membership" | "class" | "personal_training" | "product" | "other" | null;
          status: "draft" | "pending" | "paid" | "overdue" | "cancelled";
          issue_date: string | null;
          due_date: string;
          paid_date: string | null;
          payment_method: "cash" | "card" | "bank_transfer" | "online" | "other" | null;
          amount: number;
          total: number | null;
          paid_amount: number | null;
          vat_total: number | null;
          currency: string;
          items: Json;
          line_items: Json | null;
          metadata: Record<string, unknown> | null;
          tax_breakdown: Json | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          member_id: string;
          type?: "membership" | "class" | "personal_training" | "product" | "other" | null;
          status?: "draft" | "pending" | "paid" | "overdue" | "cancelled";
          issue_date?: string | null;
          due_date: string;
          paid_date?: string | null;
          payment_method?: "cash" | "card" | "bank_transfer" | "online" | "other" | null;
          amount: number;
          total?: number | null;
          paid_amount?: number | null;
          vat_total?: number | null;
          currency?: string;
          items?: Json;
          line_items?: Json | null;
          metadata?: Record<string, unknown> | null;
          tax_breakdown?: Json | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          member_id?: string;
          type?: "membership" | "class" | "personal_training" | "product" | "other" | null;
          status?: "draft" | "pending" | "paid" | "overdue" | "cancelled";
          issue_date?: string | null;
          due_date?: string;
          paid_date?: string | null;
          payment_method?: "cash" | "card" | "bank_transfer" | "online" | "other" | null;
          amount?: number;
          total?: number | null;
          paid_amount?: number | null;
          vat_total?: number | null;
          currency?: string;
          items?: Json;
          line_items?: Json | null;
          metadata?: Record<string, unknown> | null;
          tax_breakdown?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoices_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      join_requests: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string | null;
          first_name: string;
          last_name: string;
          email: string;
          phone: string | null;
          plan_id: string | null;
          message: string | null;
          status: "pending" | "accepted" | "declined" | "withdrawn";
          member_id: string | null;
          response_note: string | null;
          created_at: string;
          resolved_at: string | null;
          resolved_by: string | null;
          promo_code: string | null;
          via: "marketplace" | "link";
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id?: string | null;
          first_name: string;
          last_name?: string;
          email: string;
          phone?: string | null;
          plan_id?: string | null;
          message?: string | null;
          status?: "pending" | "accepted" | "declined" | "withdrawn";
          member_id?: string | null;
          response_note?: string | null;
          created_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          promo_code?: string | null;
          via?: "marketplace" | "link";
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string | null;
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string | null;
          plan_id?: string | null;
          message?: string | null;
          status?: "pending" | "accepted" | "declined" | "withdrawn";
          member_id?: string | null;
          response_note?: string | null;
          created_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          promo_code?: string | null;
          via?: "marketplace" | "link";
        };
        Relationships: [
          {
            foreignKeyName: "join_requests_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "join_requests_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "join_requests_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      marketplace_profiles: {
        Row: {
          tenant_id: string;
          published: boolean;
          headline: string | null;
          bio: string | null;
          city: string | null;
          country_code: string | null;
          specialties: string[];
          languages: string[];
          price_from: number | null;
          currency: string | null;
          offers_in_person: boolean;
          offers_online: boolean;
          show_plans: boolean;
          accepting_clients: boolean;
          created_at: string;
          updated_at: string;
          cover_path: string | null;
          logo_path: string | null;
          offer: string | null;
        };
        Insert: {
          tenant_id: string;
          published?: boolean;
          headline?: string | null;
          bio?: string | null;
          city?: string | null;
          country_code?: string | null;
          specialties?: string[];
          languages?: string[];
          price_from?: number | null;
          currency?: string | null;
          offers_in_person?: boolean;
          offers_online?: boolean;
          show_plans?: boolean;
          accepting_clients?: boolean;
          created_at?: string;
          updated_at?: string;
          cover_path?: string | null;
          logo_path?: string | null;
          offer?: string | null;
        };
        Update: {
          tenant_id?: string;
          published?: boolean;
          headline?: string | null;
          bio?: string | null;
          city?: string | null;
          country_code?: string | null;
          specialties?: string[];
          languages?: string[];
          price_from?: number | null;
          currency?: string | null;
          offers_in_person?: boolean;
          offers_online?: boolean;
          show_plans?: boolean;
          accepting_clients?: boolean;
          created_at?: string;
          updated_at?: string;
          cover_path?: string | null;
          logo_path?: string | null;
          offer?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "marketplace_profiles_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      member_main_goals: {
        Row: {
          id: string;
          tenant_id: string;
          member_id: string;
          goal_type: "lose_weight" | "gain_muscle" | "maintain" | "get_stronger" | "endurance" | "flexibility" | "general_fitness" | "rehab" | "sport";
          start_weight_kg: number | null;
          target_weight_kg: number | null;
          target_date: string | null;
          weekly_sessions_target: number | null;
          notes: string;
          status: "active" | "achieved" | "abandoned" | "replaced";
          started_on: string;
          ended_on: string | null;
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          member_id: string;
          goal_type: "lose_weight" | "gain_muscle" | "maintain" | "get_stronger" | "endurance" | "flexibility" | "general_fitness" | "rehab" | "sport";
          start_weight_kg?: number | null;
          target_weight_kg?: number | null;
          target_date?: string | null;
          weekly_sessions_target?: number | null;
          notes?: string;
          status?: "active" | "achieved" | "abandoned" | "replaced";
          started_on?: string;
          ended_on?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          member_id?: string;
          goal_type?: "lose_weight" | "gain_muscle" | "maintain" | "get_stronger" | "endurance" | "flexibility" | "general_fitness" | "rehab" | "sport";
          start_weight_kg?: number | null;
          target_weight_kg?: number | null;
          target_date?: string | null;
          weekly_sessions_target?: number | null;
          notes?: string;
          status?: "active" | "achieved" | "abandoned" | "replaced";
          started_on?: string;
          ended_on?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "member_main_goals_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "member_main_goals_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      member_tasks: {
        Row: {
          id: string;
          created_at: string | null;
          updated_at: string | null;
          tenant_id: string;
          member_id: string;
          title: string;
          description: string | null;
          type: "follow_up" | "payment_reminder" | "renewal" | "check_in" | "other";
          priority: "low" | "medium" | "high" | "urgent";
          status: "pending" | "in_progress" | "completed" | "cancelled";
          due_date: string | null;
          assigned_to: string | null;
          created_by: string;
          completed_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          updated_at?: string | null;
          tenant_id: string;
          member_id: string;
          title: string;
          description?: string | null;
          type?: "follow_up" | "payment_reminder" | "renewal" | "check_in" | "other";
          priority?: "low" | "medium" | "high" | "urgent";
          status?: "pending" | "in_progress" | "completed" | "cancelled";
          due_date?: string | null;
          assigned_to?: string | null;
          created_by: string;
          completed_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          updated_at?: string | null;
          tenant_id?: string;
          member_id?: string;
          title?: string;
          description?: string | null;
          type?: "follow_up" | "payment_reminder" | "renewal" | "check_in" | "other";
          priority?: "low" | "medium" | "high" | "urgent";
          status?: "pending" | "in_progress" | "completed" | "cancelled";
          due_date?: string | null;
          assigned_to?: string | null;
          created_by?: string;
          completed_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "member_tasks_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "member_tasks_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      members: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          first_name: string;
          last_name: string;
          email: string;
          phone: string | null;
          status: "active" | "inactive" | "pending" | "suspended";
          membership_type: string;
          membership_status: "active" | "inactive" | "trial" | "expired" | "suspended" | null;
          join_date: string;
          expiry_date: string | null;
          trainer_id: string | null;
          assigned_branch_id: string | null;
          metadata: Record<string, unknown> | null;
          plan_id: string | null;
          user_id: string | null;
          updated_at: string | null;
          freeze_from: string | null;
          freeze_until: string | null;
          cancel_at: string | null;
          reminders_ok: boolean;
          reminders_off_by: "member" | "staff" | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          first_name: string;
          last_name: string;
          email: string;
          phone?: string | null;
          status?: "active" | "inactive" | "pending" | "suspended";
          membership_type: string;
          membership_status?: "active" | "inactive" | "trial" | "expired" | "suspended" | null;
          join_date: string;
          expiry_date?: string | null;
          trainer_id?: string | null;
          assigned_branch_id?: string | null;
          metadata?: Record<string, unknown> | null;
          plan_id?: string | null;
          user_id?: string | null;
          updated_at?: string | null;
          freeze_from?: string | null;
          freeze_until?: string | null;
          cancel_at?: string | null;
          reminders_ok?: boolean;
          reminders_off_by?: "member" | "staff" | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string | null;
          status?: "active" | "inactive" | "pending" | "suspended";
          membership_type?: string;
          membership_status?: "active" | "inactive" | "trial" | "expired" | "suspended" | null;
          join_date?: string;
          expiry_date?: string | null;
          trainer_id?: string | null;
          assigned_branch_id?: string | null;
          metadata?: Record<string, unknown> | null;
          plan_id?: string | null;
          user_id?: string | null;
          updated_at?: string | null;
          freeze_from?: string | null;
          freeze_until?: string | null;
          cancel_at?: string | null;
          reminders_ok?: boolean;
          reminders_off_by?: "member" | "staff" | null;
        };
        Relationships: [
          {
            foreignKeyName: "members_assigned_branch_id_fkey";
            columns: ["assigned_branch_id"];
            isOneToOne: false;
            referencedRelation: "branches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "members_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "members_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "members_trainer_id_fkey";
            columns: ["trainer_id"];
            isOneToOne: false;
            referencedRelation: "trainers";
            referencedColumns: ["id"];
          },
        ];
      };
      membership_requests: {
        Row: {
          id: string;
          tenant_id: string;
          member_id: string;
          user_id: string | null;
          kind: "renew" | "freeze" | "cancel";
          plan_id: string | null;
          note: string | null;
          status: "pending" | "approved" | "declined" | "withdrawn";
          response_note: string | null;
          created_at: string;
          resolved_at: string | null;
          resolved_by: string | null;
          freeze_from: string | null;
          freeze_until: string | null;
          promo_code: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          member_id: string;
          user_id?: string | null;
          kind: "renew" | "freeze" | "cancel";
          plan_id?: string | null;
          note?: string | null;
          status?: "pending" | "approved" | "declined" | "withdrawn";
          response_note?: string | null;
          created_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          freeze_from?: string | null;
          freeze_until?: string | null;
          promo_code?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          member_id?: string;
          user_id?: string | null;
          kind?: "renew" | "freeze" | "cancel";
          plan_id?: string | null;
          note?: string | null;
          status?: "pending" | "approved" | "declined" | "withdrawn";
          response_note?: string | null;
          created_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          freeze_from?: string | null;
          freeze_until?: string | null;
          promo_code?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "membership_requests_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "membership_requests_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "membership_requests_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      memberships: {
        Row: {
          id: string;
          user_id: string;
          tenant_id: string;
          role: "admin" | "employee" | "trainer";
          created_at: string | null;
          updated_at: string | null;
          custom_role_id: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          tenant_id: string;
          role?: "admin" | "employee" | "trainer";
          created_at?: string | null;
          updated_at?: string | null;
          custom_role_id?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          tenant_id?: string;
          role?: "admin" | "employee" | "trainer";
          created_at?: string | null;
          updated_at?: string | null;
          custom_role_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "memberships_custom_role_id_fkey";
            columns: ["custom_role_id"];
            isOneToOne: false;
            referencedRelation: "tenant_roles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "memberships_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          id: string;
          tenant_id: string;
          title: string;
          message: string | null;
          body: string | null;
          type: "info" | "success" | "warning" | "error" | "system" | null;
          read_at: string | null;
          is_read: boolean | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          title: string;
          message?: string | null;
          body?: string | null;
          type?: "info" | "success" | "warning" | "error" | "system" | null;
          read_at?: string | null;
          is_read?: boolean | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          title?: string;
          message?: string | null;
          body?: string | null;
          type?: "info" | "success" | "warning" | "error" | "system" | null;
          read_at?: string | null;
          is_read?: boolean | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      plans: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          description: string | null;
          price: number;
          duration: number;
          features: Json | null;
          status: "active" | "inactive" | "archived" | null;
          members_count: number | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          description?: string | null;
          price?: number;
          duration?: number;
          features?: Json | null;
          status?: "active" | "inactive" | "archived" | null;
          members_count?: number | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          description?: string | null;
          price?: number;
          duration?: number;
          features?: Json | null;
          status?: "active" | "inactive" | "archived" | null;
          members_count?: number | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "plans_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_subscriptions: {
        Row: {
          id: string;
          tenant_id: string;
          status: "active" | "failed" | "cancelled" | "expired" | "trialing" | "past_due";
          plan_tier: "starter" | "pro" | "enterprise" | "demo";
          payment_reference: string | null;
          amount: number;
          currency: string;
          trial_end: string | null;
          current_period_end: string | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
          payment_provider: string;
          provider_event_at: string | null;
          extra_locations: number;
          cancel_at: string | null;
          grace_until: string | null;
          paddle_event_at: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          status?: "active" | "failed" | "cancelled" | "expired" | "trialing" | "past_due";
          plan_tier?: "starter" | "pro" | "enterprise" | "demo";
          payment_reference?: string | null;
          amount?: number;
          currency?: string;
          trial_end?: string | null;
          current_period_end?: string | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
          payment_provider?: string;
          provider_event_at?: string | null;
          extra_locations?: number;
          cancel_at?: string | null;
          grace_until?: string | null;
          paddle_event_at?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          status?: "active" | "failed" | "cancelled" | "expired" | "trialing" | "past_due";
          plan_tier?: "starter" | "pro" | "enterprise" | "demo";
          payment_reference?: string | null;
          amount?: number;
          currency?: string;
          trial_end?: string | null;
          current_period_end?: string | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
          payment_provider?: string;
          provider_event_at?: string | null;
          extra_locations?: number;
          cancel_at?: string | null;
          grace_until?: string | null;
          paddle_event_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "platform_subscriptions_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_categories: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          color: string;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          color?: string;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          color?: string;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pos_categories_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_products: {
        Row: {
          id: string;
          tenant_id: string;
          category_id: string | null;
          name: string;
          sku: string;
          barcode: string | null;
          description: string | null;
          price: number;
          cost_price: number;
          vat_rate: number;
          stock_quantity: number;
          reorder_level: number;
          track_inventory: boolean;
          image_url: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          category_id?: string | null;
          name: string;
          sku: string;
          barcode?: string | null;
          description?: string | null;
          price: number;
          cost_price?: number;
          vat_rate?: number;
          stock_quantity?: number;
          reorder_level?: number;
          track_inventory?: boolean;
          image_url?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          category_id?: string | null;
          name?: string;
          sku?: string;
          barcode?: string | null;
          description?: string | null;
          price?: number;
          cost_price?: number;
          vat_rate?: number;
          stock_quantity?: number;
          reorder_level?: number;
          track_inventory?: boolean;
          image_url?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pos_products_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "pos_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_products_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_return_items: {
        Row: {
          id: string;
          tenant_id: string;
          return_id: string;
          sale_item_id: string;
          product_id: string | null;
          quantity: number;
          line_total: number;
          created_at: string;
          vat_amount: number;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          return_id: string;
          sale_item_id: string;
          product_id?: string | null;
          quantity: number;
          line_total: number;
          created_at?: string;
          vat_amount?: number;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          return_id?: string;
          sale_item_id?: string;
          product_id?: string | null;
          quantity?: number;
          line_total?: number;
          created_at?: string;
          vat_amount?: number;
        };
        Relationships: [
          {
            foreignKeyName: "pos_return_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "pos_products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_return_items_return_id_fkey";
            columns: ["return_id"];
            isOneToOne: false;
            referencedRelation: "pos_returns";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_return_items_sale_item_id_fkey";
            columns: ["sale_item_id"];
            isOneToOne: false;
            referencedRelation: "pos_sale_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_return_items_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_returns: {
        Row: {
          id: string;
          tenant_id: string;
          sale_id: string;
          return_number: string;
          cashier_id: string;
          reason: string | null;
          status: "completed" | "cancelled";
          total: number;
          created_at: string;
          vat_total: number;
          tax_breakdown: Json | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          sale_id: string;
          return_number: string;
          cashier_id: string;
          reason?: string | null;
          status?: "completed" | "cancelled";
          total?: number;
          created_at?: string;
          vat_total?: number;
          tax_breakdown?: Json | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          sale_id?: string;
          return_number?: string;
          cashier_id?: string;
          reason?: string | null;
          status?: "completed" | "cancelled";
          total?: number;
          created_at?: string;
          vat_total?: number;
          tax_breakdown?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "pos_returns_sale_id_fkey";
            columns: ["sale_id"];
            isOneToOne: false;
            referencedRelation: "pos_sales";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_returns_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_sale_items: {
        Row: {
          id: string;
          tenant_id: string;
          sale_id: string;
          product_id: string | null;
          product_name: string;
          sku: string;
          unit_price: number;
          cost_price: number;
          vat_rate: number;
          quantity: number;
          returned_quantity: number;
          line_subtotal: number;
          line_discount: number;
          line_vat: number;
          line_total: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          sale_id: string;
          product_id?: string | null;
          product_name: string;
          sku: string;
          unit_price: number;
          cost_price?: number;
          vat_rate?: number;
          quantity: number;
          returned_quantity?: number;
          line_subtotal: number;
          line_discount?: number;
          line_vat?: number;
          line_total: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          sale_id?: string;
          product_id?: string | null;
          product_name?: string;
          sku?: string;
          unit_price?: number;
          cost_price?: number;
          vat_rate?: number;
          quantity?: number;
          returned_quantity?: number;
          line_subtotal?: number;
          line_discount?: number;
          line_vat?: number;
          line_total?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pos_sale_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "pos_products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_sale_items_sale_id_fkey";
            columns: ["sale_id"];
            isOneToOne: false;
            referencedRelation: "pos_sales";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_sale_items_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_sales: {
        Row: {
          id: string;
          tenant_id: string;
          sale_number: string;
          member_id: string | null;
          cashier_id: string;
          status: "completed" | "partially_returned" | "returned" | "voided";
          subtotal: number;
          discount_total: number;
          vat_total: number;
          total: number;
          currency: string;
          payment_method: "cash" | "card" | "bank_transfer" | "digital_wallet" | "other";
          payment_reference: string | null;
          notes: string | null;
          created_at: string;
          tax_breakdown: Json | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          sale_number: string;
          member_id?: string | null;
          cashier_id: string;
          status?: "completed" | "partially_returned" | "returned" | "voided";
          subtotal: number;
          discount_total?: number;
          vat_total?: number;
          total: number;
          currency?: string;
          payment_method: "cash" | "card" | "bank_transfer" | "digital_wallet" | "other";
          payment_reference?: string | null;
          notes?: string | null;
          created_at?: string;
          tax_breakdown?: Json | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          sale_number?: string;
          member_id?: string | null;
          cashier_id?: string;
          status?: "completed" | "partially_returned" | "returned" | "voided";
          subtotal?: number;
          discount_total?: number;
          vat_total?: number;
          total?: number;
          currency?: string;
          payment_method?: "cash" | "card" | "bank_transfer" | "digital_wallet" | "other";
          payment_reference?: string | null;
          notes?: string | null;
          created_at?: string;
          tax_breakdown?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "pos_sales_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_sales_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      pos_stock_movements: {
        Row: {
          id: string;
          tenant_id: string;
          product_id: string;
          movement_type: "opening" | "purchase" | "sale" | "return" | "adjustment" | "damage";
          quantity_delta: number;
          quantity_before: number;
          quantity_after: number;
          reason: string | null;
          reference_type: string | null;
          reference_id: string | null;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          product_id: string;
          movement_type: "opening" | "purchase" | "sale" | "return" | "adjustment" | "damage";
          quantity_delta: number;
          quantity_before: number;
          quantity_after: number;
          reason?: string | null;
          reference_type?: string | null;
          reference_id?: string | null;
          created_by: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          product_id?: string;
          movement_type?: "opening" | "purchase" | "sale" | "return" | "adjustment" | "damage";
          quantity_delta?: number;
          quantity_before?: number;
          quantity_after?: number;
          reason?: string | null;
          reference_type?: string | null;
          reference_id?: string | null;
          created_by?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pos_stock_movements_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "pos_products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pos_stock_movements_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      rooms: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          capacity: number;
          equipment: string[] | null;
          is_active: boolean;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          capacity?: number;
          equipment?: string[] | null;
          is_active?: boolean;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          capacity?: number;
          equipment?: string[] | null;
          is_active?: boolean;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "rooms_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      subscriptions: {
        Row: {
          id: string;
          tenant_id: string;
          member_id: string | null;
          plan_id: string | null;
          status: "active" | "paused" | "cancelled" | "expired" | null;
          start_date: string;
          end_date: string | null;
          payment_method: string | null;
          amount: number | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          member_id?: string | null;
          plan_id?: string | null;
          status?: "active" | "paused" | "cancelled" | "expired" | null;
          start_date?: string;
          end_date?: string | null;
          payment_method?: string | null;
          amount?: number | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          member_id?: string | null;
          plan_id?: string | null;
          status?: "active" | "paused" | "cancelled" | "expired" | null;
          start_date?: string;
          end_date?: string | null;
          payment_method?: string | null;
          amount?: number | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "subscriptions_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subscriptions_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tasks: {
        Row: {
          id: string;
          tenant_id: string;
          title: string;
          description: string | null;
          type: "onboarding" | "class_setup" | "maintenance" | "cleaning" | "equipment_check" | "member_support" | "admin" | "custom";
          priority: "low" | "medium" | "high" | "urgent";
          status: "pending" | "in_progress" | "paused" | "completed" | "cancelled";
          assigned_to: string | null;
          created_by: string | null;
          member_id: string | null;
          due_date: string | null;
          completed_at: string | null;
          tags: string[] | null;
          automation: Json | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          title: string;
          description?: string | null;
          type?: "onboarding" | "class_setup" | "maintenance" | "cleaning" | "equipment_check" | "member_support" | "admin" | "custom";
          priority?: "low" | "medium" | "high" | "urgent";
          status?: "pending" | "in_progress" | "paused" | "completed" | "cancelled";
          assigned_to?: string | null;
          created_by?: string | null;
          member_id?: string | null;
          due_date?: string | null;
          completed_at?: string | null;
          tags?: string[] | null;
          automation?: Json | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          title?: string;
          description?: string | null;
          type?: "onboarding" | "class_setup" | "maintenance" | "cleaning" | "equipment_check" | "member_support" | "admin" | "custom";
          priority?: "low" | "medium" | "high" | "urgent";
          status?: "pending" | "in_progress" | "paused" | "completed" | "cancelled";
          assigned_to?: string | null;
          created_by?: string | null;
          member_id?: string | null;
          due_date?: string | null;
          completed_at?: string | null;
          tags?: string[] | null;
          automation?: Json | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "tasks_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_roles: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          base_role: "employee" | "trainer";
          permissions: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          base_role: "employee" | "trainer";
          permissions?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          base_role?: "employee" | "trainer";
          permissions?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_roles_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenants: {
        Row: {
          id: string;
          name: string;
          created_at: string | null;
          updated_at: string | null;
          has_plans: boolean | null;
          has_trainers: boolean | null;
          has_classes: boolean | null;
          metadata: Record<string, unknown> | null;
          kind: "gym" | "trainer";
        };
        Insert: {
          id?: string;
          name: string;
          created_at?: string | null;
          updated_at?: string | null;
          has_plans?: boolean | null;
          has_trainers?: boolean | null;
          has_classes?: boolean | null;
          metadata?: Record<string, unknown> | null;
          kind?: "gym" | "trainer";
        };
        Update: {
          id?: string;
          name?: string;
          created_at?: string | null;
          updated_at?: string | null;
          has_plans?: boolean | null;
          has_trainers?: boolean | null;
          has_classes?: boolean | null;
          metadata?: Record<string, unknown> | null;
          kind?: "gym" | "trainer";
        };
        Relationships: [];
      };
      trainer_schedule: {
        Row: {
          id: string;
          tenant_id: string;
          trainer_id: string;
          day_of_week: number | null;
          start_time: string | null;
          end_time: string | null;
          is_available: boolean | null;
          specific_date: string | null;
          created_at: string | null;
          updated_at: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          trainer_id: string;
          day_of_week?: number | null;
          start_time?: string | null;
          end_time?: string | null;
          is_available?: boolean | null;
          specific_date?: string | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          trainer_id?: string;
          day_of_week?: number | null;
          start_time?: string | null;
          end_time?: string | null;
          is_available?: boolean | null;
          specific_date?: string | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "trainer_schedule_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "trainer_schedule_trainer_id_fkey";
            columns: ["trainer_id"];
            isOneToOne: false;
            referencedRelation: "trainers";
            referencedColumns: ["id"];
          },
        ];
      };
      trainers: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          first_name: string;
          last_name: string;
          email: string;
          phone: string | null;
          status: "active" | "inactive" | "on_leave";
          specialties: string[] | null;
          rating: number | null;
          hourly_rate: number;
          metadata: Record<string, unknown> | null;
          max_members: number;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          first_name: string;
          last_name: string;
          email: string;
          phone?: string | null;
          status?: "active" | "inactive" | "on_leave";
          specialties?: string[] | null;
          rating?: number | null;
          hourly_rate?: number;
          metadata?: Record<string, unknown> | null;
          max_members?: number;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string | null;
          status?: "active" | "inactive" | "on_leave";
          specialties?: string[] | null;
          rating?: number | null;
          hourly_rate?: number;
          metadata?: Record<string, unknown> | null;
          max_members?: number;
        };
        Relationships: [
          {
            foreignKeyName: "trainers_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      vat_returns: {
        Row: {
          id: string;
          created_at: string | null;
          tenant_id: string;
          period: string;
          period_start: string;
          period_end: string;
          status: "draft" | "submitted" | "approved" | "rejected" | null;
          vat_collected: number | null;
          vat_paid: number | null;
          net_vat_payable: number | null;
          due_date: string | null;
          filing_deadline: string | null;
          filed_date: string | null;
          metadata: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          created_at?: string | null;
          tenant_id: string;
          period: string;
          period_start: string;
          period_end: string;
          status?: "draft" | "submitted" | "approved" | "rejected" | null;
          vat_collected?: number | null;
          vat_paid?: number | null;
          net_vat_payable?: number | null;
          due_date?: string | null;
          filing_deadline?: string | null;
          filed_date?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          created_at?: string | null;
          tenant_id?: string;
          period?: string;
          period_start?: string;
          period_end?: string;
          status?: "draft" | "submitted" | "approved" | "rejected" | null;
          vat_collected?: number | null;
          vat_paid?: number | null;
          net_vat_payable?: number | null;
          due_date?: string | null;
          filing_deadline?: string | null;
          filed_date?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [
          {
            foreignKeyName: "vat_returns_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<never, never>;
    // Functions are called through the typed wrappers in src/api, which check what comes back.
    Functions: Record<string, { Args: Record<string, unknown>; Returns: unknown }>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
