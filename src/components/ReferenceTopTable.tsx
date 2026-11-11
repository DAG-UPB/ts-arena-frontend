'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import type { ArenaScoreRow, ScoreMetric } from '@/src/services/modelService';
import WithReason from '@/src/components/WithReason';
import {
  describeRank,
  formatInterval,
  formatScore,
  isListed,
  maseThirtyDays,
  sqlThirtyDays,
} from '@/src/lib/arenaScore';
import { filterByTrack } from '@/src/lib/tracks';

interface ReferenceTopTableProps {
  rankings: ArenaScoreRow[];
  metric: ScoreMetric;
  limit?: number;
}

/** Compact top-N board of the Reference Track: rank, model, Arena Score and one 30-day error. */
export default function ReferenceTopTable({ rankings, metric, limit = 10 }: ReferenceTopTableProps) {
  const rows = useMemo(
    () =>
      filterByTrack(rankings.filter(isListed), 'reference')
        .slice()
        .sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity))
        .slice(0, limit),
    [rankings, limit]
  );

  const errorLabel = metric === 'point' ? 'MASE 30d' : 'SQL 30d';
  const errorOf = metric === 'point' ? maseThirtyDays : sqlThirtyDays;

  if (rows.length === 0) {
    return (
      <div className="rounded-lg bg-white p-8 text-center text-sm text-gray-500 shadow-md">
        No Reference Track models in this ranking.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg bg-white shadow-md">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-500">
          <tr>
            <th scope="col" className="w-12 py-2 pl-3 pr-1 text-left sm:pl-4">#</th>
            <th scope="col" className="py-2 px-2 text-left">Model</th>
            <th scope="col" className="py-2 px-2 text-right">Score</th>
            <th scope="col" className="whitespace-nowrap py-2 pl-2 pr-3 text-right sm:pr-4">{errorLabel}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((row) => {
            const rank = describeRank(row, 'reference');
            const interval = formatInterval(row.ci_lower, row.ci_upper);
            const error = errorOf(row);
            const href = `/models/${row.model_id}`;
            return (
              <tr key={row.model_id} className="relative hover:bg-gray-50">
                <td className="py-2 pl-3 pr-1 sm:pl-4">
                  <WithReason
                    reason={rank.title}
                    className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-indigo-50 px-1.5 text-xs font-bold ${
                      rank.bounds ? 'text-indigo-700' : 'text-gray-400'
                    }`}
                  >
                    {rank.bounds ? rank.bounds.place ?? rank.bounds.best : '–'}
                  </WithReason>
                </td>
                <td className="max-w-0 w-full py-2 px-2">
                  {/* The link's overlay makes the whole row clickable. */}
                  <Link
                    href={href}
                    className="block truncate font-medium text-gray-900 after:absolute after:inset-0 hover:text-blue-600"
                    title={row.model_name}
                  >
                    {row.model_name}
                  </Link>
                  {row.organization_name && (
                    <span className="block truncate text-xs text-gray-500">{row.organization_name}</span>
                  )}
                </td>
                <td className="whitespace-nowrap py-2 px-2 text-right">
                  <span className="font-semibold text-gray-900">
                    {row.score === null ? '–' : formatScore(row.score)}
                  </span>
                  {interval && <span className="hidden text-xs text-gray-400 sm:block">{interval}</span>}
                </td>
                <td className="whitespace-nowrap py-2 pl-2 pr-3 text-right tabular-nums text-gray-700 sm:pr-4">
                  {error.text ?? (
                    <WithReason reason={error.hint} className="text-gray-400">
                      –
                    </WithReason>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
