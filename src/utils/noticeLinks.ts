// Where a notice leads on the website. The app has its own (mtdrb-go/lib/notice-routes.ts):
// the database says what a notice is about, never which screen (app_notices.about).

export interface NoticeTarget {
  kind: string;
  memberName: string | null;
}

/** On the dashboard. Null: there is nothing to open. */
export function staffNoticeLink({ kind, memberName }: NoticeTarget): string | null {
  switch (kind) {
    case "lead":
      return "/dashboard/leads";
    case "join_request":
    case "membership_request":
      return "/dashboard/members?tab=requests";
    case "client_booked":
    case "client_cancelled":
    case "day_ahead":
      return "/dashboard/classes";
    case "programme_done":
    case "form_filled":
    case "client_linked":
      return memberName ? `/dashboard/members?search=${encodeURIComponent(memberName)}` : "/dashboard/members";
    case "task":
      return "/dashboard/tasks";
    default:
      return null;
  }
}

/** In the customer's area, /me. Programmes, goals set by a coach and communities are in the app only. */
export function customerNoticeLink({ kind }: NoticeTarget): string | null {
  switch (kind) {
    case "message":
    case "booked":
    case "place_free":
    case "booking_cancelled":
    case "class_cancelled":
    case "class_back":
    case "class_moved":
    case "class_soon":
    case "join_accepted":
    case "join_declined":
    case "request_approved":
    case "request_declined":
      return "/me/memberships";
    case "free_tracking":
      return "/me/log";
    // Inviting friends: the link, who joined and the free days are all on one card.
    case "friend_joined":
    case "friend_days":
    case "free_days_ending":
      return "/me/account";
    default:
      return null;
  }
}
