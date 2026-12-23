import React from "react";
import { FiAlertCircle, FiCheck, FiChevronDown } from "react-icons/fi";

interface FormFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  type?: "text" | "email" | "tel" | "password";
  required?: boolean;
  disabled?: boolean;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  name,
  value,
  onChange,
  error,
  placeholder,
  type = "text",
  required = false,
  disabled = false,
}) => {
  const fieldId = React.useId();
  return (
    <div className="space-y-2">
      <label htmlFor={fieldId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        {label}
        {required && <span className="text-red-600 dark:text-red-400 ms-1">*</span>}
      </label>
      <div className="relative">
        <input id={fieldId}
          type={type}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className={`
            w-full px-3 py-2 border rounded-lg transition-colors duration-200
            focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent
            ${
              error
                ? "border-red-300 dark:border-red-500 bg-red-50 dark:bg-red-900/20"
                : "border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500"
            }
            ${disabled ? "bg-gray-100 dark:bg-gray-700 cursor-not-allowed" : "bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"}
          `}
        />
        {error && (
          <div className="absolute end-3 top-1/2 transform -translate-y-1/2">
            <FiAlertCircle className="h-4 w-4 text-red-500 dark:text-red-400" />
          </div>
        )}
      </div>
      {error && (
        <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
          <FiAlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
};



interface SelectFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  error?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  label,
  name,
  value,
  onChange,
  options,
  error,
  placeholder = "Select an option",
  required = false,
  disabled = false,
}) => {
  const fieldId = React.useId();
  return (
    <div className="space-y-2">
      <label htmlFor={fieldId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        {label}
        {required && <span className="text-red-600 dark:text-red-400 ms-1">*</span>}
      </label>
      <div className="relative">
        <select id={fieldId}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={`
            w-full ps-3 pe-9 py-2 border rounded-lg appearance-none transition-colors duration-200
            focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent
            ${
              error
                ? "border-red-300 dark:border-red-500 bg-red-50 dark:bg-red-900/20"
                : "border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500"
            }
            ${disabled ? "bg-gray-100 dark:bg-gray-700 cursor-not-allowed" : "bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"}
          `}
        >
          <option value="">{placeholder}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="absolute end-3 top-1/2 transform -translate-y-1/2 pointer-events-none">
          <FiChevronDown className="h-4 w-4 text-gray-500 dark:text-gray-400" />
        </div>
      </div>
      {error && (
        <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
          <FiAlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
};

interface TextAreaFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  rows?: number;
  required?: boolean;
  disabled?: boolean;
}

export const TextAreaField: React.FC<TextAreaFieldProps> = ({
  label,
  name,
  value,
  onChange,
  error,
  placeholder,
  rows = 3,
  required = false,
  disabled = false,
}) => {
  const fieldId = React.useId();
  return (
    <div className="space-y-2">
      <label htmlFor={fieldId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        {label}
        {required && <span className="text-red-600 dark:text-red-400 ms-1">*</span>}
      </label>
      <textarea id={fieldId}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        disabled={disabled}
        className={`
          w-full px-3 py-2 border rounded-lg transition-colors duration-200 resize-none
          focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent
          ${
            error
              ? "border-red-300 dark:border-red-500 bg-red-50 dark:bg-red-900/20"
              : "border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500"
          }
          ${disabled ? "bg-gray-100 dark:bg-gray-700 cursor-not-allowed" : "bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"}
        `}
      />
      {error && (
        <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
          <FiAlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
};

interface CheckboxFieldProps {
  label: string;
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  disabled?: boolean;
}

export const CheckboxField: React.FC<CheckboxFieldProps> = ({
  label,
  name,
  checked,
  onChange,
  description,
  disabled = false,
}) => {
  const fieldId = React.useId();
  return (
    <div className="flex items-start gap-x-3">
      <input
        id={fieldId}
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        className="mt-1 h-4 w-4 text-blue-600 dark:text-blue-400 border-gray-300 dark:border-gray-600 rounded focus:ring-blue-500 dark:bg-gray-700"
      />
      <div className="flex-1">
        <label htmlFor={fieldId} className="text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
        {description && (
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{description}</p>
        )}
      </div>
    </div>
  );
};

interface FormSectionProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}

export const FormSection: React.FC<FormSectionProps> = ({
  title,
  subtitle,
  children,
  className = "",
}) => {
  return (
    <div className={`space-y-4 ${className}`}>
      <div>
        <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
        {subtitle && <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{subtitle}</p>}
      </div>
      <div className="space-y-4">{children}</div>
    </div>
  );
};

interface ValidationSummaryProps {
  errors: { field: string; message: string }[];
}

export const ValidationSummary: React.FC<ValidationSummaryProps> = ({
  errors,
}) => {
  if (errors.length === 0) return null;

  return (
    <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
      <h4 className="text-sm font-medium text-red-800 dark:text-red-300 mb-2">
        Please fix the following errors:
      </h4>
      <ul className="space-y-1">
        {errors.map((error, index) => (
          <li
            key={index}
            className="text-sm text-red-700 dark:text-red-400 flex items-center gap-1"
          >
            <FiAlertCircle className="h-3 w-3" />
            {error.message}
          </li>
        ))}
      </ul>
    </div>
  );
};

interface SuccessMessageProps {
  message: string;
}

export const SuccessMessage: React.FC<SuccessMessageProps> = ({ message }) => {
  return (
    <div className="bg-green-50 border border-green-200 rounded-lg p-4">
      <div className="flex items-center gap-2">
        <FiCheck className="h-4 w-4 text-green-500" />
        <p className="text-sm text-green-700">{message}</p>
      </div>
    </div>
  );
};

// Create a default export that includes all form components
const SmartFormComponents = {
  FormField,
  SelectField,
  TextAreaField,
  CheckboxField,
  FormSection,
  ValidationSummary,
  SuccessMessage,
};

export default SmartFormComponents;
