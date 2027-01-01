import * as React from "react";
import {
  FiMapPin,
  FiPhone,
  FiMail,
  FiUser,
  FiCheckCircle,
  FiXCircle,
} from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { SmartButton } from "../../ui/DesignSystem";
import { Branch, BusinessHours } from "../../../types";

const DAYS_OF_WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

interface ViewBranchModalProps {
  isOpen: boolean;
  onClose: () => void;
  branch: Branch;
  onEdit?: () => void;
}

export default function ViewBranchModal({
  isOpen,
  onClose,
  branch,
  onEdit,
}: ViewBranchModalProps) {
  const { t } = useTranslation();

  const handleEdit = () => {
    onClose();
    onEdit?.();
  };

  const footer = (
    <>
      <SmartButton variant="secondary" onClick={onClose}>
        {t("common.close")}
      </SmartButton>
      {onEdit && (
        <SmartButton
          variant="primary"
          onClick={handleEdit}
          className="bg-accent hover:bg-accent-hover"
        >
          {t("common.edit")}
        </SmartButton>
      )}
    </>
  );

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("branches.branchDetails")}
      subtitle={branch.name}
      footer={footer}
      maxWidth="4xl"
      slideFrom="right"
    >
      <div className="space-y-8">
        {/* Status Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg ${branch.is_active ? 'bg-green-500' : 'bg-gray-400'}`}>
              {branch.is_active ? (
                <FiCheckCircle className="h-5 w-5 text-white" />
              ) : (
                <FiXCircle className="h-5 w-5 text-white" />
              )}
            </div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("branches.status")}
            </h3>
          </div>

          <div className="flex items-center justify-start gap-2">
            {branch.is_active ? (
              <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300">
                <FiCheckCircle className="w-4 h-4 me-1" />
                {t("branches.active")}
              </span>
            ) : (
              <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-300">
                <FiXCircle className="w-4 h-4 me-1" />
                {t("branches.inactive")}
              </span>
            )}
          </div>
        </section>

        {/* Branch Information Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("branches.branchInformation")}
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div className="bg-gray-50 dark:bg-gray-700 rounded-xl p-4">
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 text-start">
                {t("branches.branchName")}
              </label>
              <p className="text-base font-semibold text-gray-900 dark:text-white text-start">
                {branch.name}
              </p>
            </div>

            {branch.address && (
              <div className="bg-gray-50 dark:bg-gray-700 rounded-xl p-4">
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 flex items-center gap-1 text-start">
                  <FiMapPin className="w-3 h-3" />
                  {t("branches.address")}
                </label>
                <p className="text-base text-gray-900 dark:text-white text-start">
                  {branch.address}
                </p>
              </div>
            )}

            {branch.phone && (
              <div className="bg-gray-50 dark:bg-gray-700 rounded-xl p-4">
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 flex items-center gap-1 text-start">
                  <FiPhone className="w-3 h-3" />
                  {t("branches.phone")}
                </label>
                <p className="text-base text-gray-900 dark:text-white text-start">
                  <bdi dir="ltr">{branch.phone}</bdi>
                </p>
              </div>
            )}

            {branch.email && (
              <div className="bg-gray-50 dark:bg-gray-700 rounded-xl p-4">
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 flex items-center gap-1 text-start">
                  <FiMail className="w-3 h-3" />
                  {t("branches.email")}
                </label>
                <p className="text-base text-gray-900 dark:text-white text-start">
                  {branch.email}
                </p>
              </div>
            )}

            {branch.manager_name && (
              <div className="bg-gray-50 dark:bg-gray-700 rounded-xl p-4">
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 flex items-center gap-1 text-start">
                  <FiUser className="w-3 h-3" />
                  {t("branches.managerName")}
                </label>
                <p className="text-base text-gray-900 dark:text-white text-start">
                  {branch.manager_name}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Business Hours Section */}
        {branch.business_hours && (
          <section className="space-y-6">
            <div className="flex items-center gap-3">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                {t("branches.businessHours")}
              </h3>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {DAYS_OF_WEEK.map((day) => {
                const dayHours = branch.business_hours?.[day as keyof BusinessHours];
                return (
                  <div
                    key={day}
                    className="flex items-center justify-between p-3 rounded-lg bg-gray-50 dark:bg-gray-700"
                  >
                    <span className="text-sm font-medium text-gray-900 dark:text-white capitalize w-24">
                      {t(`branches.days.${day}`)}
                    </span>
                    {dayHours?.is_open ? (
                      <span className="text-sm text-gray-600 dark:text-gray-300">
                        {dayHours.open_time} - {dayHours.close_time}
                      </span>
                    ) : (
                      <span className="text-sm text-gray-500 dark:text-gray-400 italic">
                        {t("branches.closed")}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

      </div>
    </UnifiedModal>
  );
}
