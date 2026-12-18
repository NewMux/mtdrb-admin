import React from "react";
import { Link } from "react-router-dom";
import { SmartButton } from "../ui";
import { fetchGymsByCountry } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { countryName } from "../../utils/platformAdmin";

/**
 * Where the platform's businesses are - gyms and personal trainers - from the
 * country each chose in its setup. Paying leaves test (sandbox) purchases out.
 * Fetches on its own so a failure here never hides the rest of the overview.
 */
export default function GymsByCountryCard() {
  const { data, error, loading, refresh } = useRemoteData(fetchGymsByCountry, []);
  // A database from before 20261223090000 counts every business as a gym.
  const hasKinds = !!data && data.rows.every((r) => r.businesses !== undefined && r.trainers !== undefined);

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white text-start">Businesses by country</h2>
        {data && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {data.countries} {data.countries === 1 ? "country" : "countries"} · {data.total}{" "}
            {data.total === 1 ? "business" : "businesses"}
          </p>
        )}
      </div>

      {!data && loading && <p className="text-sm text-gray-500 dark:text-gray-400">Loading…</p>}

      {!data && !loading && (
        <div className="text-start">
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            {error ?? "Could not load businesses by country."}
          </p>
          <SmartButton className="mt-3" size="sm" onClick={refresh}>
            Try again
          </SmartButton>
        </div>
      )}

      {data &&
        (data.rows.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 text-start">No businesses yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs uppercase text-gray-500 dark:text-gray-400">
                  <th className="py-2 pe-3 text-start font-medium">Country</th>
                  <th className="px-3 py-2 text-end font-medium">Businesses</th>
                  {hasKinds && <th className="px-3 py-2 text-end font-medium">Gyms</th>}
                  {hasKinds && <th className="px-3 py-2 text-end font-medium">Trainers</th>}
                  <th className="px-3 py-2 text-end font-medium">Paying</th>
                  <th className="ps-3 py-2 text-end font-medium">Members &amp; clients</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {data.rows.map((r) => (
                  <tr key={r.country ?? "unknown"} className="text-gray-900 dark:text-gray-100">
                    <td className="py-2 pe-3 text-start">
                      <Link
                        to={`/superadmin/tenants?country=${r.country ?? "none"}`}
                        className="hover:underline"
                      >
                        {countryName(r.country)}
                      </Link>
                      {r.country && <span className="ms-2 text-xs text-gray-500 dark:text-gray-400">{r.country}</span>}
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">{r.businesses ?? r.gyms}</td>
                    {hasKinds && <td className="px-3 py-2 text-end tabular-nums">{r.gyms}</td>}
                    {hasKinds && <td className="px-3 py-2 text-end tabular-nums">{r.trainers}</td>}
                    <td className="px-3 py-2 text-end tabular-nums">{r.paid}</td>
                    <td className="ps-3 py-2 text-end tabular-nums">{r.members}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
