import { useId } from "react";

export interface TrainerOption {
  id: string;
  name: string;
  /** What helps choose between them; empty ones are left out. */
  facts: string[];
  warning?: string;
}

/** Pick one trainer from a list. A warning is only pointed out: nobody is refused. */
export default function TrainerChoice({ label, options, value, onChange }: { label: string; options: TrainerOption[]; value: string; onChange: (id: string) => void }) {
  const group = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">{label}</legend>
      {options.map((option) => (
        <label key={option.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3 hover:border-gray-300 dark:border-gray-600">
          <input type="radio" name={group} checked={value === option.id} onChange={() => onChange(option.id)} className="mt-1 text-blue-600 focus:ring-blue-500" />
          <span className="min-w-0 text-sm">
            <span className="block font-medium text-gray-900 dark:text-white">{option.name}</span>
            <span className="block text-gray-600 dark:text-gray-400">{option.facts.filter(Boolean).join(" · ")}</span>
            {option.warning && <span className="mt-1 block font-medium text-amber-800 dark:text-amber-300">{option.warning}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
