'use client';

import { useEffect, useState } from 'react';
import { getDefinitionRounds } from '@/src/services/definitionService';
import type { DefinitionRound } from '@/src/types/challenge';

export const LIVE_DEFINITION_ID: number = parseInt(process.env.NEXT_PUBLIC_DEFINITION_ID || '225');
export const LIVE_SERIES_ID: number = parseInt(process.env.NEXT_PUBLIC_SERIES_ID || '1373');

/** The oldest active round of the live definition, shown on the home page and on /live. */
export function useLiveRound(): { round: DefinitionRound | null; loading: boolean } {
  const [round, setRound] = useState<DefinitionRound | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getDefinitionRounds(LIVE_DEFINITION_ID, { status: 'active' })
      .then((response) => {
        if (cancelled || !response.items?.length) return;
        const oldest = [...response.items].sort(
          (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
        )[0];
        setRound(oldest);
      })
      .catch((error) => console.error('Error fetching active rounds:', error))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { round, loading };
}
