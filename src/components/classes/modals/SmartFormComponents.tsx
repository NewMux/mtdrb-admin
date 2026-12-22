import React from "react";
import { m as motion } from "framer-motion";
import { FiAlertCircle } from "react-icons/fi";

interface FormFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "email" | "number" | "textarea";
  error?: string;
  required?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  error,
  required = false,
  disabled = false,
  icon,
}) => {
  const fieldId = React.useId();
  return (
    <div className="space-y-2">
      <label htmlFor={fieldId} className="block text-sm font-medium text-gray-900 dark:text-gray-200">
        {label}
        {required && <span className="text-red-500 ms-1">*</span>}
      </label>
      <div className="relative">
        {icon && (
          <div className="absolute start-3 top-1/2 transform -translate-y-1/2 text-gray-500">
            {icon}
          </div>
        )}
        {type === "textarea" ? (
          <textarea id={fieldId}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            disabled={disabled}
            className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all duration-200 ${
              icon ? "ps-10" : ""
            } ${
              error
                ? "border-red-300 bg-red-50 dark:border-red-700 dark:bg-red-900/20"
                : "border-gray-200 bg-white dark:border-gray-600 dark:bg-gray-700"
            } ${
              disabled ? "opacity-50 cursor-not-allowed" : ""
            } text-gray-900 dark:text-white`}
            rows={4}
          />
        ) : (
          <input id={fieldId}
            type={type}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            disabled={disabled}
            className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all duration-200 ${
              icon ? "ps-10" : ""
            } ${
              error
                ? "border-red-300 bg-red-50 dark:border-red-700 dark:bg-red-900/20"
                : "border-gray-200 bg-white dark:border-gray-600 dark:bg-gray-700"
            } ${
              disabled ? "opacity-50 cursor-not-allowed" : ""
            } text-gray-900 dark:text-white`}
          />
        )}
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-1 mt-1 text-red-600 dark:text-red-400"
          >
            <FiAlertCircle className="h-4 w-4" />
            <span className="text-sm">{error}</span>
          </motion.div>
        )}
      </div>
    </div>
  );
};

interface SelectFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; icon?: React.ReactNode }[];
  placeholder?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  label,
  value,
  onChange,
  options,
  placeholder,
  error,
  required = false,
  disabled = false,
}) => {
  const fieldId = React.useId();
  return (
    <div className="space-y-2">
      <label htmlFor={fieldId} className="block text-sm font-medium text-gray-900 dark:text-gray-200">
        {label}
        {required && <span className="text-red-500 ms-1">*</span>}
      </label>
      <select id={fieldId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`w-full ps-4 pe-9 py-3 border rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all duration-200 ${
          error
            ? "border-red-300 bg-red-50 dark:border-red-700 dark:bg-red-900/20"
            : "border-gray-200 bg-white dark:border-gray-600 dark:bg-gray-700"
        } ${
          disabled ? "opacity-50 cursor-not-allowed" : ""
        } text-gray-900 dark:text-white`}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-1 mt-1 text-red-600 dark:text-red-400"
        >
          <FiAlertCircle className="h-4 w-4" />
          <span className="text-sm">{error}</span>
        </motion.div>
      )}
    </div>
  );
};

interface FormSectionProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}

export const FormSection: React.FC<FormSectionProps> = ({ title, subtitle, children, icon }) => (
  <div className="space-y-4">
    <div className="flex items-center gap-3">
      {icon && <div className="text-gray-600 dark:text-gray-400">{icon}</div>}
      <div>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
        {subtitle && <p className="text-xs text-gray-600 dark:text-gray-400">{subtitle}</p>}
      </div>
    </div>
    <div className="space-y-4">{children}</div>
  </div>
);
