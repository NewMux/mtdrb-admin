import * as React from "react";
import {
  FiMapPin,
  FiClock,
} from "react-icons/fi";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { SmartButton } from "../../ui/DesignSystem";
import { AppleInput } from "../../AppleStyleModal";
import { api } from "../../../api/client";
import { supabase } from "../../../supabaseClient";
import { isLocationLimitError } from "../../../api/locations";
import { Branch, BusinessHours, DayBusinessHours } from "../../../types";

interface AddBranchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  /** The database refused the branch because the plan's location limit is reached. */
  onLimitReached?: () => void;
}

const defaultDayHours: DayBusinessHours = {
  is_open: true,
  open_time: "06:00",
  close_time: "22:00",
};

const defaultClosedDay: DayBusinessHours = {
  is_open: false,
  open_time: undefined,
  close_time: undefined,
};

const defaultBusinessHours: BusinessHours = {
  sunday: { ...defaultDayHours },
  monday: { ...defaultDayHours },
  tuesday: { ...defaultDayHours },
  wednesday: { ...defaultDayHours },
  thursday: { ...defaultDayHours },
  friday: { ...defaultClosedDay }, // Friday often closed in Middle East
  saturday: { ...defaultDayHours },
};

interface BranchFormData {
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  manager_name?: string;
  is_active: boolean;
  business_hours: BusinessHours;
}

const DAYS_OF_WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

export default function AddBranchModal({
  isOpen,
  onClose,
  onSuccess,
  onLimitReached,
}: AddBranchModalProps) {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const [activeSection, setActiveSection] = React.useState<'info' | 'hours'>('info');
  const [formData, setFormData] = React.useState<BranchFormData>({
    name: "",
    address: "",
    phone: "",
    email: "",
    manager_name: "",
    is_active: true,
    business_hours: { ...defaultBusinessHours },
  });
  const [loading, setLoading] = React.useState(false);
  const [errors, setErrors] = React.useState<Partial<Record<keyof BranchFormData, string>>>({});

  const handleInputChange = (
    field: keyof BranchFormData,
    value: string | boolean,
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    // Clear error when user starts typing
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleBusinessHoursChange = (
    day: keyof BusinessHours,
    field: keyof DayBusinessHours,
    value: boolean | string,
  ) => {
    setFormData((prev) => ({
      ...prev,
      business_hours: {
        ...prev.business_hours,
        [day]: {
          ...prev.business_hours[day],
          [field]: value,
        },
      },
    }));
  };

  const validateForm = (): boolean => {
    const newErrors: Partial<Record<keyof BranchFormData, string>> = {};

    if (!formData.name.trim()) {
      newErrors.name = t("branches.errors.nameRequired") || "Branch name is required";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validateForm()) {
      toast.error(t("branches.errors.fillRequiredFields") || "Please fill in all required fields");
      return;
    }

    setLoading(true);

    try {
      // Get current user and tenant_id
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const { data: membershipData, error: membershipError } = await supabase
        .from("memberships")
        .select("tenant_id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (membershipError) throw membershipError;
      const tenantId = membershipData?.tenant_id;
      if (!tenantId) throw new Error("No organization membership found");

      const branchData: Omit<Branch, "id" | "created_at" | "updated_at"> = {
        tenant_id: tenantId,
        name: formData.name.trim(),
        address: formData.address?.trim() || undefined,
        phone: formData.phone?.trim() || undefined,
        email: formData.email?.trim() || undefined,
        manager_name: formData.manager_name?.trim() || undefined,
        is_active: formData.is_active,
        business_hours: formData.business_hours,
      };

      const { error } = await api.branches.create(branchData);

      if (error) throw error;

      toast.success(t("branches.branchAddedSuccessfully") || "Branch added successfully!");
      setLoading(false);
      resetForm();
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Error adding branch:", error);
      if (isLocationLimitError(error)) {
        // The page's numbers were stale: hand over to the purchase prompt.
        toast.error(t("branches.locations.limitReached"));
        setLoading(false);
        onLimitReached?.();
        return;
      }
      toast.error(
        (error instanceof Error ? error.message : undefined) ||
          t("branches.errors.failedToAddBranch") ||
          "Failed to add branch"
      );
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (loading) return;
    resetForm();
    onClose();
  };

  const resetForm = () => {
    setFormData({
      name: "",
      address: "",
      phone: "",
      email: "",
      manager_name: "",
      is_active: true,
      business_hours: { ...defaultBusinessHours },
    });
    setActiveSection('info');
    setErrors({});
  };

  const handleInputChangeEvent = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;
    handleInputChange(
      name as keyof BranchFormData,
      type === "checkbox" ? checked : value
    );
  };

  const footer = (
    <>
      <SmartButton variant="secondary" onClick={handleClose} disabled={loading}>
        {t("common.cancel") || "Cancel"}
      </SmartButton>
      <SmartButton
        variant="primary"
        onClick={handleSubmit}
        loading={loading}
        className="bg-blue-600 hover:bg-blue-700"
      >
        {loading ? (t("branches.adding") || "Adding...") : (t("branches.addBranch") || "Add Branch")}
      </SmartButton>
    </>
  );

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("branches.addBranch") || "Add New Branch"}
      subtitle={t("branches.addBranchDesc") || "Create a new branch location with all necessary information"}
      footer={footer}
      maxWidth="4xl"
      slideFrom="right"
    >
      <form onSubmit={(e) => { e.preventDefault(); handleSubmit(); }} className="space-y-6">
        {/* Section Tabs */}
        <div className="flex space-x-1 bg-gray-100 dark:bg-gray-700 rounded-xl p-1">
          <button
            type="button"
            onClick={() => setActiveSection('info')}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-medium transition-all ${
              activeSection === 'info'
                ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <FiMapPin className="w-4 h-4" />
            {t("branches.branchInfo") || "Branch Info"}
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('hours')}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-medium transition-all ${
              activeSection === 'hours'
                ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <FiClock className="w-4 h-4" />
            {t("branches.businessHours") || "Business Hours"}
          </button>
        </div>

        {/* Branch Information Section */}
        {activeSection === 'info' && (
          <section className="space-y-6">
            <div className="flex items-center gap-3">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                {t("branches.branchInformation") || "Branch Information"}
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <AppleInput
                  label={t("branches.branchName") || "Branch Name"}
                  name="name"
                  value={formData.name}
                  onChange={handleInputChangeEvent}
                  required
                  aria-label={t("branches.branchName") || "Branch Name"}
                  error={errors.name}
                  placeholder={t("branches.branchNamePlaceholder") || "Main Branch"}
                />
              </div>

              <div className="md:col-span-2">
                <AppleInput
                  label={t("branches.address") || "Address"}
                  name="address"
                  value={formData.address || ""}
                  onChange={handleInputChangeEvent}
                  aria-label={t("branches.address") || "Address"}
                  placeholder={t("branches.addressPlaceholder") || "123 Main Street, City, Country"}
                />
              </div>

              <AppleInput
                label={t("branches.phone") || "Phone"}
                name="phone"
                type="tel"
                value={formData.phone || ""}
                onChange={handleInputChangeEvent}
                aria-label={t("branches.phone") || "Phone"}
                placeholder={t("branches.phonePlaceholder") || "+966 50 123 4567"}
              />

              <AppleInput
                label={t("branches.email") || "Email"}
                name="email"
                type="email"
                value={formData.email || ""}
                onChange={handleInputChangeEvent}
                aria-label={t("branches.email") || "Email"}
                placeholder={t("branches.emailPlaceholder") || "branch@example.com"}
              />

              <AppleInput
                label={t("branches.managerName") || "Manager Name"}
                name="manager_name"
                value={formData.manager_name || ""}
                onChange={handleInputChangeEvent}
                aria-label={t("branches.managerName") || "Manager Name"}
                placeholder={t("branches.managerNamePlaceholder") || "John Doe"}
              />

              <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} space-x-3 pt-8`}>
                <input
                  type="checkbox"
                  id="is_active"
                  checked={formData.is_active}
                  onChange={(e) => handleInputChange("is_active", e.target.checked)}
                  className="w-4 h-4 text-blue-600 dark:text-blue-400 border-gray-300 rounded focus:ring-blue-500"
                />
                <label
                  htmlFor="is_active"
                  className="text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  {t("branches.isActive") || "Active"}
                </label>
              </div>
            </div>
          </section>
        )}

        {/* Business Hours Section */}
        {activeSection === 'hours' && (
          <section className="space-y-6">
            <div className="flex items-center gap-3">
              <div>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                  {t("branches.businessHours") || "Business Hours"}
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                  {t("branches.businessHoursDesc") || "Set operating hours for each day of the week"}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {DAYS_OF_WEEK.map((day) => (
                <div
                  key={day}
                  className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} gap-4 p-4 rounded-xl bg-white dark:bg-white/[0.04] `}
                >
                  <div className="w-28 flex-shrink-0">
                    <span className="text-sm font-medium text-gray-900 dark:text-white capitalize">
                      {t(`branches.days.${day}`) || day}
                    </span>
                  </div>

                  <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} space-x-3`}>
                    <input
                      type="checkbox"
                      id={`${day}-open`}
                      checked={formData.business_hours[day].is_open}
                      onChange={(e) => handleBusinessHoursChange(day, 'is_open', e.target.checked)}
                      className="w-4 h-4 text-blue-600 dark:text-blue-400 border-gray-300 rounded focus:ring-blue-500"
                    />
                    <label htmlFor={`${day}-open`} className="text-sm text-gray-600 dark:text-gray-400 min-w-[50px]">
                      {formData.business_hours[day].is_open 
                        ? (t("branches.open") || "Open") 
                        : (t("branches.closed") || "Closed")}
                    </label>
                  </div>

                  {formData.business_hours[day].is_open && (
                    <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} space-x-2 flex-1`}>
                      <input
                        type="time"
                        value={formData.business_hours[day].open_time || "06:00"}
                        onChange={(e) => handleBusinessHoursChange(day, 'open_time', e.target.value)}
                        className="px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                      <span className="text-gray-500 dark:text-gray-400">-</span>
                      <input
                        type="time"
                        value={formData.business_hours[day].close_time || "22:00"}
                        onChange={(e) => handleBusinessHoursChange(day, 'close_time', e.target.value)}
                        className="px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

      </form>
    </UnifiedModal>
  );
}
