import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, Transition } from "@headlessui/react";
import { supabase } from "../../supabaseClient";
import { SmartButton } from "../ui/DesignSystem";
import { FiEdit2, FiUsers } from "react-icons/fi";
import { Class } from "../../types";
import dayjs from "dayjs";
import {
  createClassReview,
  getClassReviews,
  type ClassReview,
} from "../../api/class";
import { useAuth } from "../../contexts/AuthContext";

/**
 * Props for ClassDetailsDrawer
 */
interface ClassDetailsDrawerProps {
  isOpen: boolean;
  classData: Class;
  onClose: () => void;
  onEdit?: (classData: Class) => void;
  onRefresh?: () => void;
  onWaitlist?: (classData: Class) => void;
}

interface MemberRecord {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
}

interface MemberSummary extends MemberRecord {
  name: string;
}

interface BookingRow {
  id: string;
  member_id: string;
  status?: string | null;
  booked_at?: string | null;
  attended?: boolean | null;
  notes?: string | null;
  member?: MemberSummary | null;
}

interface WaitlistRow {
  id: string;
  member_id: string;
  status?: string | null;
  created_at?: string | null;
  member?: MemberSummary | null;
}

const TABS = [
  { id: "details", label: "details" },
  { id: "bookings", label: "bookings" },
  { id: "waitlist", label: "waitlist" },
  { id: "reviews", label: "reviews" },
];

/**
 * Apple-style drawer for viewing class details, bookings, and waitlist.
 * Includes Waitlist button for staff to manage class waitlist.
 */
const ClassDetailsDrawer: React.FC<ClassDetailsDrawerProps> = ({
  isOpen,
  classData,
  onClose,
  onEdit,
  onRefresh,
  onWaitlist,
}) => {
  const { t } = useTranslation();
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState("details");
  const [reviews, setReviews] = useState<ClassReview[]>([]);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);

  useEffect(() => {
    if (isOpen && classData?.id) {
      fetchClassDetails();
      getClassReviews(classData.id).then(setReviews);
    } else {
      setBookings([]);
      setWaitlist([]);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, classData?.id]);

  const fetchClassDetails = async () => {
    setLoading(true);
    setError(null);
    try {
      // Fetch bookings without member join
      const { data: bookingData, error: bookingError } = await supabase
        .from("class_bookings")
        .select("id, member_id, status, booked_at, attended, notes")
        .eq("class_id", classData.id)
        .order("booked_at", { ascending: true });
      if (bookingError) throw bookingError;

      // Fetch waitlist without member join
      const { data: waitlistData, error: waitlistError } = await supabase
        .from("class_waitlist")
        .select("id, member_id, status, created_at")
        .eq("class_id", classData.id)
        .order("created_at", { ascending: true });
      if (waitlistError) throw waitlistError;

      // Get all unique member IDs
      const memberIds = [
        ...(bookingData || []).map((b) => b.member_id),
        ...(waitlistData || []).map((w) => w.member_id),
      ].filter((id, index, arr) => arr.indexOf(id) === index); // Remove duplicates

      // Fetch member details for all IDs
      let memberDetails: MemberSummary[] = [];
      if (memberIds.length > 0) {
        const { data: membersData, error: membersError } = await supabase
          .from("members")
          .select("id, first_name, last_name, email, phone")
          .in("id", memberIds);
        if (membersError) throw membersError;
        memberDetails = (membersData || []).map((member) => ({
          ...member,
          name:
            `${member.first_name || ""} ${member.last_name || ""}`.trim() ||
            member.email ||
            "Unknown",
        }));
      }

      // Create a map for quick member lookup
      const memberMap = new Map(
        memberDetails.map((member) => [member.id, member])
      );

      // Combine booking data with member details
      const bookingsWithMembers = (bookingData || []).map((booking) => ({
        ...booking,
        member: memberMap.get(booking.member_id) || null,
      }));

      // Combine waitlist data with member details
      const waitlistWithMembers = (waitlistData || []).map((waitlist) => ({
        ...waitlist,
        member: memberMap.get(waitlist.member_id) || null,
      }));

      setBookings(bookingsWithMembers);
      setWaitlist(waitlistWithMembers);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : t("classes.drawer.loadFailed");
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const refreshDetails = async () => {
    await fetchClassDetails();
    if (typeof onRefresh === "function") onRefresh();
  };

  const promoteWaitlist = async (waitlistEntry: WaitlistRow) => {
    if (!classData || bookings.length >= (classData.capacity || Infinity))
      return;
    setActionLoading(true);
    setActionError(null);
    try {
      // Add booking
      const { error: bookingError } = await supabase
        .from("class_bookings")
        .insert({
          class_id: classData.id,
          member_id: waitlistEntry.member_id,
          status: "booked",
        });
      if (bookingError) throw bookingError;
      // Remove from waitlist
      await supabase.from("class_waitlist").delete().eq("id", waitlistEntry.id);
      await refreshDetails();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : t("classes.drawer.promoteFailed");
      setActionError(message);
    } finally {
      setActionLoading(false);
    }
  };

  const removeBooking = async (booking: BookingRow) => {
    setActionLoading(true);
    setActionError(null);
    try {
      await supabase.from("class_bookings").delete().eq("id", booking.id);
      await refreshDetails();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : t("classes.drawer.removeBookingFailed");
      setActionError(message);
    } finally {
      setActionLoading(false);
    }
  };

  const removeWaitlist = async (waitlistEntry: WaitlistRow) => {
    setActionLoading(true);
    setActionError(null);
    try {
      await supabase.from("class_waitlist").delete().eq("id", waitlistEntry.id);
      await refreshDetails();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : t("classes.drawer.removeWaitlistFailed");
      setActionError(message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleReviewSubmit = async () => {
    setReviewLoading(true);
    try {
      if (!user) {
        setActionError("Please sign in to submit a review.");
        return;
      }
      await createClassReview(classData.id, user.id, rating, comment);
      setComment("");
      setRating(5);
      setReviews(await getClassReviews(classData.id));
    } catch (e) {
      // handle error (toast, etc)
    } finally {
      setReviewLoading(false);
    }
  };

  // Utility to get class status and color
  function getClassStatus(cls: Class) {
    const now = dayjs();
    const start = dayjs(cls.start_time);
    const end = dayjs(cls.end_time);
    const statusCandidate = cls as Class & {
      cancelled?: boolean;
      status?: string;
    };
    if (statusCandidate.cancelled || statusCandidate.status === "cancelled")
      return { label: t("classes.drawer.status.cancelled"), color: "bg-gray-300 text-gray-600" };
    if (now.isBefore(start))
      return { label: t("classes.drawer.status.upcoming"), color: "bg-blue-100 text-blue-700" };
    if (now.isAfter(end))
      return { label: t("classes.drawer.status.completed"), color: "bg-green-100 text-green-700" };
    if (now.isAfter(start) && now.isBefore(end))
      return { label: t("classes.drawer.status.live"), color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300" };
    return { label: t("classes.drawer.status.unknown"), color: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300" };
  }

  if (!classData) return null;

  return (
    <Transition.Root show={isOpen} as={React.Fragment}>
      <Dialog
        as="div"
        className="fixed inset-0 overflow-hidden z-50"
        onClose={onClose}
      >
        <div className="absolute inset-0 overflow-hidden">
          <Transition.Child
            as={React.Fragment}
            enter="transform transition ease-in-out duration-300"
            enterFrom="translate-x-full"
            enterTo="translate-x-0"
            leave="transform transition ease-in-out duration-200"
            leaveFrom="translate-x-0"
            leaveTo="translate-x-full"
          >
            <Dialog.Panel className="absolute right-0 top-0 h-full w-full max-w-4xl bg-white shadow-2xl rounded-l-3xl flex flex-col">
              <div className="sticky top-0 z-10 flex items-center justify-between px-8 py-6 bg-white border-b border-gray-100">
                <Dialog.Title className="text-2xl font-bold text-gray-900">
                  {t("classes.drawer.title")}
                </Dialog.Title>
                <div className="flex items-center gap-2">
                  {onWaitlist && (
                    <SmartButton
                      onClick={() => onWaitlist(classData)}
                      variant="secondary"
                      size="sm"
                      icon={<FiUsers className="mr-1" />}
                    >
                      {t("classes.detailsView.waitlist")}
                    </SmartButton>
                  )}
                  <button
                    onClick={onClose}
                    className="text-gray-500 dark:text-gray-400 hover:text-gray-600 focus:outline-none"
                    aria-label={t("common.close")}
                  >
                    <span className="sr-only">{t("common.close")}</span>×
                  </button>
                </div>
              </div>
              {/* Tabs */}
              <div className="flex border-b bg-blue-50 px-6">
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    className={`px-4 py-2.5 text-sm font-semibold rounded-xl transition-all duration-200 ${
                      activeTab === tab.id
                        ? "bg-blue-50 border-b-2 border-blue-600 text-blue-700"
                        : "text-gray-500 hover:text-blue-600 hover:bg-gray-50"
                    }`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {t(`classes.drawer.tabs.${tab.label}`)}
                  </button>
                ))}
              </div>
              {/* Tab Content */}
              <div className="flex-1 overflow-y-auto p-6">
                {activeTab === "details" && (
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900 mb-1 flex items-center gap-2">
                      {classData.name}
                      {/* Status badge */}
                      {(() => {
                        const s = getClassStatus(classData);
                        return (
                          <span
                            className={`ml-2 px-2 py-0.5 rounded-full text-xs font-semibold ${s.color}`}
                          >
                            {s.label}
                          </span>
                        );
                      })()}
                    </h2>
                    <div className="flex items-center space-x-2 mb-2">
                      {classData.type && (
                        <span className="px-2 py-1 rounded-full bg-blue-100 text-blue-800 text-xs font-medium">
                          {classData.type}
                        </span>
                      )}
                      {classData.color && (
                        <span
                          className="inline-block w-4 h-4 rounded-full"
                          style={{ backgroundColor: classData.color }}
                        />
                      )}
                    </div>
                    {classData.description && (
                      <p className="text-gray-700 mb-2">
                        {classData.description}
                      </p>
                    )}
                  </div>
                )}
                {activeTab === "bookings" && (
                  <div>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-gray-900">
                          {t("classes.detailsView.bookings")}
                        </h3>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {bookings.length} / {classData.capacity || "∞"} booked
                        </span>
                      </div>
                      {loading ? (
                        <div className="text-gray-500 dark:text-gray-400 text-sm">
                          {t("classes.drawer.loadingBookings")}
                        </div>
                      ) : error ? (
                        <div className="text-red-500 text-sm">{error}</div>
                      ) : bookings.length === 0 ? (
                        <div className="text-gray-500 dark:text-gray-400 text-sm">
                          {t("classes.detailsView.noBookings")}
                        </div>
                      ) : (
                        <ul className="divide-y divide-gray-100">
                          {bookings.map((b) => (
                            <li
                              key={b.id}
                              className="py-2 flex items-center justify-between"
                            >
                              <div>
                                <div className="font-medium text-gray-900">
                                  {b.member?.name || b.member_id}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                  {b.status} {b.attended ? "• Attended" : ""}
                                </div>
                              </div>
                              <div className="flex items-center space-x-2">
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                  {b.booked_at
                                    ? new Date(b.booked_at).toLocaleString()
                                    : ""}
                                </div>
                                <button
                                  className="ml-2 text-xs text-red-500 hover:underline"
                                  onClick={() => removeBooking(b)}
                                  disabled={actionLoading}
                                >
                                  {t("classes.drawer.remove")}
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
                {activeTab === "waitlist" && (
                  <div>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-gray-900">
                          {t("classes.detailsView.waitlist")}
                        </h3>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {waitlist.length} waiting
                        </span>
                      </div>
                      {loading ? (
                        <div className="text-gray-500 dark:text-gray-400 text-sm">
                          {t("classes.drawer.loadingWaitlist")}
                        </div>
                      ) : error ? (
                        <div className="text-red-500 text-sm">{error}</div>
                      ) : waitlist.length === 0 ? (
                        <div className="text-gray-500 dark:text-gray-400 text-sm">
                          {t("classes.drawer.emptyWaitlist")}
                        </div>
                      ) : (
                        <ul className="divide-y divide-gray-100">
                          {waitlist.map((w) => (
                            <li
                              key={w.id}
                              className="py-2 flex items-center justify-between"
                            >
                              <div>
                                <div className="font-medium text-gray-900">
                                  {w.member?.name || w.member_id}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                  {w.status}
                                </div>
                              </div>
                              <div className="flex items-center space-x-2">
                                {bookings.length <
                                  (classData.capacity || Infinity) && (
                                  <button
                                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                                    onClick={() => promoteWaitlist(w)}
                                    disabled={actionLoading}
                                  >
                                    {t("classes.drawer.promote")}
                                  </button>
                                )}
                                <button
                                  className="text-xs text-red-500 hover:underline"
                                  onClick={() => removeWaitlist(w)}
                                  disabled={actionLoading}
                                >
                                  {t("classes.drawer.remove")}
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      {actionError && (
                        <div className="text-red-500 text-xs mt-2">
                          {actionError}
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {activeTab === "reviews" && (
                  <div>
                    <h3 className="font-semibold text-lg mb-2">
                      {t("classes.drawer.reviews")}
                    </h3>
                    <div className="flex items-center mb-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          className={
                            n <= rating ? "text-yellow-400" : "text-gray-300"
                          }
                          onClick={() => setRating(n)}
                          type="button"
                        >
                          ★
                        </button>
                      ))}
                    </div>
                    <textarea
                      className="w-full border rounded p-2 mb-2"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder={t("classes.drawer.commentPlaceholder")}
                    />
                    <button
                      className="bg-blue-500 text-white rounded px-4 py-2"
                      onClick={handleReviewSubmit}
                      disabled={reviewLoading}
                    >
                      {t("classes.drawer.submitReview")}
                    </button>
                    <div className="mt-4">
                      {reviews.length === 0 ? (
                        <p className="text-gray-500 dark:text-gray-400">{t("classes.drawer.noReviews")}</p>
                      ) : (
                        reviews.map((r) => (
                          <div key={r.id} className="border-b py-2">
                            <div className="flex items-center">
                              <span className="text-yellow-400 mr-2">
                                {"★".repeat(r.rating)}
                              </span>
                              <span className="text-xs text-gray-500 dark:text-gray-400 ml-auto">
                                {new Date(r.created_at).toLocaleString()}
                              </span>
                            </div>
                            {r.comment && (
                              <div className="text-gray-700">{r.comment}</div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div className="border-t px-6 py-4 flex justify-end space-x-2">
                {onEdit && (
                  <SmartButton
                    onClick={() => onEdit(classData)}
                    variant="primary"
                    size="sm"
                    icon={<FiEdit2 className="w-4 h-4" />}
                  >
                    {t("classes.drawer.edit")}
                  </SmartButton>
                )}
                <button
                  className="inline-flex justify-center rounded-xl border border-transparent px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-sm font-semibold text-white shadow-sm hover:shadow-md transition-all duration-300 ease-in-out min-h-[44px]"
                  onClick={onClose}
                >
                  {t("common.close")}
                </button>
              </div>
            </Dialog.Panel>
          </Transition.Child>
        </div>
      </Dialog>
    </Transition.Root>
  );
};

export default ClassDetailsDrawer;
