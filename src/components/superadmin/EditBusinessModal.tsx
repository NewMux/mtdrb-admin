import React, { useId, useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import { panelInput, panelLabel } from "./panelStyles";
import { updateBusiness } from "../../api/platformAdmin";
import { REGION_PRESETS, countryName, getRegionPreset, listCurrencies, listTimezones } from "../../config/regions";
import type { PlatformBusinessSettings, UpdateBusinessInput } from "../../types/platformAdmin";

interface EditBusinessModalProps {
  business: PlatformBusinessSettings;
  onClose: () => void;
  onDone: () => void;
}

/** Corrects a business's name, country, time zone or currency for it. Mount it only while it is open. */
export default function EditBusinessModal({ business, onClose, onDone }: EditBusinessModalProps) {
  const id = useId();
  const [name, setName] = useState(business.name);
  const [country, setCountry] = useState(business.country ?? "");
  const [timezone, setTimezone] = useState(business.timezone ?? "");
  const [currency, setCurrency] = useState(business.currency ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // What is stored stays in each list, even when it isn't one of the usual choices.
  const countries = useMemo(() => {
    const codes = new Set(REGION_PRESETS.map((r) => r.code));
    if (business.country) codes.add(business.country);
    return [...codes].map((code) => ({ code, label: countryName(code, "en") })).sort((a, b) => a.label.localeCompare(b.label));
  }, [business.country]);
  const timezones = useMemo(() => [...new Set([...(business.timezone ? [business.timezone] : []), ...listTimezones()])].sort(), [business.timezone]);
  const currencies = useMemo(() => [...new Set([...(business.currency ? [business.currency] : []), ...listCurrencies()])].sort(), [business.currency]);

  const pickCountry = (code: string) => {
    setCountry(code);
    const preset = getRegionPreset(code);
    if (!preset) return;
    setTimezone(preset.timezone);
    if (!business.currency_locked) setCurrency(preset.currency);
  };

  const changes: Omit<UpdateBusinessInput, "tenantId" | "reason"> = {
    ...(name.trim() !== business.name && { name: name.trim() }),
    ...(country !== (business.country ?? "") && { country }),
    ...(timezone !== (business.timezone ?? "") && { timezone }),
    ...(currency !== (business.currency ?? "") && { currency }),
  };
  const canSave = name.trim().length > 0 && reason.trim().length >= 3 && Object.keys(changes).length > 0 && !saving;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await updateBusiness({ tenantId: business.tenant_id, reason, ...changes });
      toast.success("Details saved");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn’t work. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen
      onClose={onClose}
      title="Edit details"
      subtitle={business.name}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form={`${id}-form`} loading={saving} disabled={!canSave}>
            Save
          </SmartButton>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} className="space-y-4 text-start">
        <div>
          <label htmlFor={`${id}-name`} className={panelLabel}>
            Name
          </label>
          <input id={`${id}-name`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={`${panelInput} mt-1`} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-country`} className={panelLabel}>
              Country
            </label>
            <select id={`${id}-country`} value={country} onChange={(e) => pickCountry(e.target.value)} className={`${panelInput} mt-1 pr-9`}>
              {!business.country && <option value="">Not set</option>}
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-currency`} className={panelLabel}>
              Currency
            </label>
            <select
              id={`${id}-currency`}
              value={currency}
              disabled={business.currency_locked}
              aria-describedby={business.currency_locked ? `${id}-currency-hint` : undefined}
              onChange={(e) => setCurrency(e.target.value)}
              className={`${panelInput} mt-1 pr-9 disabled:opacity-60`}
            >
              {!business.currency && <option value="">Not set</option>}
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        {business.currency_locked && (
          <p id={`${id}-currency-hint`} className="text-xs text-gray-600 dark:text-gray-400">
            The currency can’t change any more: this business already has money recorded in it.
          </p>
        )}
        <div>
          <label htmlFor={`${id}-timezone`} className={panelLabel}>
            Time zone
          </label>
          <select id={`${id}-timezone`} value={timezone} onChange={(e) => setTimezone(e.target.value)} className={`${panelInput} mt-1 pr-9`}>
            {!business.timezone && <option value="">Not set</option>}
            {timezones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-reason`} className={panelLabel}>
            Reason (saved in the activity log)
          </label>
          <textarea id={`${id}-reason`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={`${panelInput} mt-1`} />
        </div>
        {error && (
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
