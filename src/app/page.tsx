'use client';

import { useState, useEffect, useRef } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { ChevronDown, Info } from 'lucide-react';
import Breadcrumbs from '@/src/components/Breadcrumbs';
import RankingTableArenaScore from '@/src/components/RankingTableArenaScore';
import RankingLegend from '@/src/components/RankingLegend';
import CancelledRoundsNotice, { CancelledRoundsBanner } from '@/src/components/CancelledRoundsNotice';
import SectionNav, { NavSection } from '@/src/components/SectionNav';
import LiveForecastPreview from '@/src/components/LiveForecastPreview';
import ReferenceTopTable from '@/src/components/ReferenceTopTable';
import MetricSwitch from '@/src/components/MetricSwitch';
import ArenaParetoChart from '@/src/components/ArenaParetoChart';
import MaseTrendChart from '@/src/components/MaseTrendChart';
import {
  getArenaScores,
  getArenaScoreFilters,
  ArenaScoreFilters,
  ArenaScoreRow,
  ChallengeDefinition,
  FilterOptions,
  ScoreMetric,
} from '@/src/services/modelService';
import { LIVE_DEFINITION_ID, LIVE_SERIES_ID, useLiveRound } from '@/src/hooks/useLiveRound';
import { REFERENCE_MODELS_REPO_URL, type TrackView } from '@/src/lib/tracks';

/**
 * Jump-menu entries, in page order — the `id` of each has to match the
 * corresponding `<section>` below. Module scope, not an inline literal:
 * SectionNav re-subscribes its observer whenever this array's identity changes.
 */
const PAGE_SECTIONS: NavSection[] = [
  { id: 'live-forecast', label: 'Live Forecast' },
  { id: 'reference-top', label: 'Reference Top 10' },
  { id: 'overall-ranking', label: 'Overall Ranking' },
  { id: 'mase-trend', label: 'MASE over Time' },
  { id: 'pareto-front', label: 'Size vs. Score' },
  { id: 'rankings-by-challenge', label: 'By Challenge' },
  { id: 'rankings-by-frequency-horizon', label: 'By Frequency & Horizon' },
];

/**
 * Rows each board shows before the reader expands it. The three sections used to
 * run to full length, which pushed the two lower ones out of sight entirely.
 */
const COLLAPSED_ROWS = 10;

/** Stands in for a board while its rankings are in flight. */
function RankingPlaceholder() {
  return (
    <div className="bg-white rounded-lg shadow-md p-8 text-center text-gray-500">
      Loading ranking...
    </div>
  );
}

/** Stands in for a board whose rankings could not be loaded. */
function RankingUnavailable() {
  return (
    <div className="bg-white rounded-lg shadow-md p-8 text-center text-gray-500">
      The ranking could not be loaded right now. Please try again later.
    </div>
  );
}

interface Boards {
  overall: ArenaScoreRow[];
  byDefinition: Record<number, ArenaScoreRow[]>;
  byFrequencyHorizon: Record<string, ArenaScoreRow[]>;
}

const NO_BOARDS: Boards = { overall: [], byDefinition: {}, byFrequencyHorizon: {} };

/** Group a bulk (scope_type) response by definition id. */
function groupByDefinition(rankings: ArenaScoreRow[]): Record<number, ArenaScoreRow[]> {
  const grouped: Record<number, ArenaScoreRow[]> = {};
  rankings.forEach((r) => {
    const id = r.definition_id ?? (r.scope_id != null ? Number(r.scope_id) : undefined);
    if (id === undefined || Number.isNaN(id)) return;
    (grouped[id] ??= []).push(r);
  });
  return grouped;
}

/** Group a bulk (scope_type) response by frequency/horizon scope id. */
function groupByFrequencyHorizon(rankings: ArenaScoreRow[]): Record<string, ArenaScoreRow[]> {
  const grouped: Record<string, ArenaScoreRow[]> = {};
  rankings.forEach((r) => {
    if (r.scope_id == null) return;
    (grouped[r.scope_id] ??= []).push(r);
  });
  return grouped;
}

/**
 * The three boards of the page for one Arena Score. The known scopes are seeded
 * first, so a scope without rankings still renders as empty.
 */
async function loadBoards(
  metric: ScoreMetric,
  filters: ArenaScoreFilters,
  options: FilterOptions
): Promise<Boards> {
  // One bulk request per scope type, not one per definition or frequency/horizon.
  const [overall, definitions, frequencyHorizons] = await Promise.all([
    getArenaScores({ ...filters, metric }),
    getArenaScores({ ...filters, metric, scope_type: 'definition' }),
    getArenaScores({ ...filters, metric, scope_type: 'frequency_horizon' }),
  ]);

  const byDefinition: Record<number, ArenaScoreRow[]> = {};
  options.definitions.forEach((def: ChallengeDefinition) => {
    byDefinition[def.id] = [];
  });
  Object.entries(groupByDefinition(definitions.rankings)).forEach(([id, rows]) => {
    (byDefinition[Number(id)] ??= []).push(...rows);
  });

  const byFrequencyHorizon: Record<string, ArenaScoreRow[]> = {};
  options.frequency_horizons.forEach((fh: string) => {
    byFrequencyHorizon[fh] = [];
  });
  Object.entries(groupByFrequencyHorizon(frequencyHorizons.rankings)).forEach(([fh, rows]) => {
    (byFrequencyHorizon[fh] ??= []).push(...rows);
  });

  return { overall: overall.rankings, byDefinition, byFrequencyHorizon };
}

export default function Home() {
  const [filterOptions, setFilterOptions] = useState<FilterOptions>({
    definitions: [],
    frequency_horizons: [],
    calculation_dates: [],
  });
  const [boards, setBoards] = useState<Record<ScoreMetric, Boards>>({
    point: NO_BOARDS,
    probabilistic: NO_BOARDS,
  });
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedCalculationDate, setSelectedCalculationDate] = useState<string>('');
  const [selectedDefinitionId, setSelectedDefinitionId] = useState<number | null>(null);
  const [selectedFrequency, setSelectedFrequency] = useState<string | null>(null);
  const [selectedHorizon, setSelectedHorizon] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /**
   * One track choice for the whole page: every board shows the switch, and flipping
   * it on one flips them all, so the boards never silently disagree about what they
   * are showing. Client-side only — the rankings already carry each row's track.
   */
  const [trackView, setTrackView] = useState<TrackView>('all');
  // Point or probabilistic Arena Score, shared by every board; both are fetched up front.
  const [metric, setMetric] = useState<ScoreMetric>('point');
  /**
   * The filter options, cached across the two passes of `fetchAllData`. The
   * effect runs once to learn the default calculation date and once to fetch
   * the rankings for it; without this the second pass would re-request an
   * identical `arena-score-filters` response and hold the six rankings calls
   * behind it. A ref, not state — this is a cache, and writing it must not
   * re-trigger the effect that fills it.
   */
  const filterOptionsRef = useRef<FilterOptions | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const { round: liveRound, loading: roundLoading } = useLiveRound();

  // Format calculation date for display
  const formatCalculationDateLabel = (dateStr: string, isMonthEnd: boolean) => {
    const date = new Date(dateStr);
    const monthYear = `${date.toLocaleString('en-US', { month: 'short' })}-${date.getFullYear()}`;
    return isMonthEnd ? monthYear : 'Recent';
  };

  // Generate dropdown options from API data
  const monthOptions = filterOptions.calculation_dates.map((item) => ({
    label: formatCalculationDateLabel(item.calculation_date, item.is_month_end),
    value: item.calculation_date,
  }));

  // "Rankings by Challenge" selector — default to the first available definition
  const effectiveDefinitionId = selectedDefinitionId ?? filterOptions.definitions[0]?.id ?? null;
  const selectedDefinition = filterOptions.definitions.find((d) => d.id === effectiveDefinitionId);

  // Format frequency_horizon for display (e.g., "00:15:00::1 day" -> "15min / 1 day")
  const formatFrequencyHorizon = (fh: string) => {
    const parts = fh.split('::');
    if (parts.length !== 2) return fh;
    
    const [freq, horizon] = parts;
    const freqMatch = freq.match(/(\d+):(\d+):(\d+)/);
    let freqStr = freq;
    if (freqMatch) {
      const hours = parseInt(freqMatch[1]);
      const mins = parseInt(freqMatch[2]);
      if (hours > 0) {
        freqStr = `${hours}h`;
      } else if (mins > 0) {
        freqStr = `${mins}min`;
      }
    }
    
    return `${freqStr} / ${horizon}`;
  };

  // Format a bare frequency for display (e.g. "00:15:00" -> "15min", "01:00:00" -> "1h")
  const formatFrequency = (freq: string) => {
    const m = freq.match(/(\d+):(\d+):(\d+)/);
    if (m) {
      const hours = parseInt(m[1]);
      const mins = parseInt(m[2]);
      if (hours > 0) return `${hours}h`;
      if (mins > 0) return `${mins}min`;
    }
    return freq;
  };

  // "Rankings by Frequency & Horizon" selectors — driven by the valid
  // combinations the API returns in frequency_horizons (e.g. "00:15:00::1 day").
  const fhCombos = filterOptions.frequency_horizons.map((fh) => {
    const [frequency, horizon] = fh.split('::');
    return { fh, frequency, horizon };
  });
  const frequencyOptions = [...new Set(fhCombos.map((c) => c.frequency))];
  const effectiveFrequency = selectedFrequency ?? frequencyOptions[0] ?? null;
  // Horizon options are constrained to those valid for the chosen frequency.
  const horizonOptions = fhCombos
    .filter((c) => c.frequency === effectiveFrequency)
    .map((c) => c.horizon);
  const effectiveHorizon =
    selectedHorizon && horizonOptions.includes(selectedHorizon)
      ? selectedHorizon
      : horizonOptions[0] ?? null;
  const selectedFh =
    effectiveFrequency && effectiveHorizon
      ? `${effectiveFrequency}::${effectiveHorizon}`
      : null;

  useEffect(() => {
    setIsMounted(true);
    return () => setIsMounted(false);
  }, []);

  useEffect(() => {
    if (!isMounted) return;

    const fetchAllData = async () => {
      // Whether this pass ends with the data on screen. The first pass only
      // establishes the default calculation date and returns early to re-run;
      // clearing `loading` there would flip it false → true → false, and every
      // one of those flips swaps the whole page tree. See the render below.
      let settled = true;
      try {
        setLoading(true);
        setLoadFailed(false);

        // First fetch filter options. getArenaScoreFilters throws on a non-OK
        // response or an unexpected shape, so nothing invalid reaches state —
        // the render path reads these arrays unguarded.
        const options = filterOptionsRef.current ?? await getArenaScoreFilters();
        filterOptionsRef.current = options;
        setFilterOptions(options);

        // Set default calculation date to the first (most recent) one. Guard on
        // the value being truthy, not just present: `settled = false` leaves the
        // spinner up for the re-run, and a blank date would never trigger one.
        const defaultCalculationDate = options.calculation_dates[0]?.calculation_date;
        if (!selectedCalculationDate && defaultCalculationDate) {
          setSelectedCalculationDate(defaultCalculationDate);
          settled = false;
          return; // Will re-run when selectedCalculationDate is set
        }
        
        // Build base filters
        const baseFilters: ArenaScoreFilters = {};
        // Only send calculation_date if it's a month-end date (not Recent)
        if (selectedCalculationDate) {
          const selectedDateInfo = options.calculation_dates.find(
            d => d.calculation_date === selectedCalculationDate
          );
          if (selectedDateInfo?.is_month_end) {
            baseFilters.calculation_date = selectedCalculationDate;
          }
        }

        // Six requests total: the three boards of each Arena Score.
        const [point, probabilistic] = await Promise.all([
          loadBoards('point', baseFilters, options),
          loadBoards('probabilistic', baseFilters, options),
        ]);
        setBoards({ point, probabilistic });
      } catch (error) {
        console.error('Error fetching rankings:', error);
        setLoadFailed(true);
      } finally {
        if (settled) setLoading(false);
      }
    };

    fetchAllData();
  }, [selectedCalculationDate, isMounted]);

  const board = boards[metric];

  // `loading` covers the rankings only, and is applied to the boards inside the
  // ranking sections rather than to the whole page. Returning a different tree
  // here would unmount LiveForecastPreview every time the flag moves, throwing away
  // the data it had already fetched and making it start over. Nothing in the
  // chart depends on the rankings, so it renders on its own schedule.
  //
  // The section wrappers are outside the flag as well, so their ids exist from
  // the first paint — SectionNav resolves its targets on mount and would find
  // nothing to observe if the sections appeared only once the boards had loaded.
  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-6 lg:p-8">
      <main className="max-w-7xl mx-auto">
        <Breadcrumbs items={[{ label: 'Rankings', href: '/' }]} />
        <div className="mb-4 sm:mb-6">
          <h1 className="text-xl sm:text-3xl font-bold text-gray-900">
            TS-Arena – Live Time-Series Forecasting Benchmark
          </h1>
          <p className="mt-1 sm:mt-2 text-sm sm:text-base text-gray-600">
            Forecasting models compete in multiple real-time forecasting challenges per day on live real data. Rankings update multiple times daily.
          </p>
        </div>

        <CancelledRoundsBanner />

        {/* The jump menu sits beside the content, not above it, so the boards
            further down the page are visible as destinations from the top. */}
        <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-x-8 lg:items-start">
          <SectionNav sections={PAGE_SECTIONS} />

          <div className="min-w-0 lg:col-start-2 lg:row-start-1">
            {/* Live preview and Reference Track top 10 side by side on wide screens. */}
            <div className="mb-6 sm:mb-8 grid gap-6 xl:grid-cols-2">
              <section id="live-forecast" className="min-w-0 flex flex-col scroll-mt-20 lg:scroll-mt-8">
                {/* On a phone the card's own "Live now" header is title enough. */}
                <div className="hidden sm:flex min-h-8 items-center mb-2">
                  <h2 className="text-lg sm:text-xl font-semibold text-gray-900">Live Forecast</h2>
                </div>
                {roundLoading ? (
                  <div className="flex flex-1 items-center justify-center rounded-lg bg-white p-8 shadow-md text-sm text-gray-500">
                    <span className="mr-3 h-5 w-5 animate-spin rounded-full border-b-2 border-blue-500" aria-hidden="true" />
                    Loading live forecasts...
                  </div>
                ) : liveRound ? (
                  <div className="flex-1">
                    <LiveForecastPreview
                      key={liveRound.id}
                      roundId={liveRound.id}
                      roundName={liveRound.name || liveRound.round_name}
                      definitionId={LIVE_DEFINITION_ID}
                      seriesId={LIVE_SERIES_ID}
                      horizon={liveRound.horizon}
                      fullViewHref="/live"
                    />
                  </div>
                ) : (
                  <div className="flex flex-1 items-center justify-center rounded-lg bg-white p-8 shadow-md text-sm text-gray-500">
                    No active rounds available at the moment.
                  </div>
                )}
              </section>

              <section id="reference-top" className="min-w-0 flex flex-col scroll-mt-20 lg:scroll-mt-8">
                <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 mb-2">
                  <h2 className="text-lg sm:text-xl font-semibold text-gray-900">
                    Reference<span className="hidden min-[400px]:inline"> Track</span>{' '}
                    <span className="font-normal text-gray-500">· Top 10</span>
                  </h2>
                  <MetricSwitch value={metric} onChange={setMetric} />
                </div>
                <div className="flex-1">
                  {loading ? (
                    <RankingPlaceholder />
                  ) : loadFailed ? (
                    <RankingUnavailable />
                  ) : (
                    <ReferenceTopTable rankings={board.overall} metric={metric} />
                  )}
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  Models from{' '}
                  <a
                    href={REFERENCE_MODELS_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-gray-700"
                  >
                    ts-arena-models
                  </a>
                  , run by TS-Arena on identical context.{' '}
                  <a href="#overall-ranking" className="font-medium text-blue-600 hover:text-blue-700">
                    All models ↓
                  </a>
                </p>
              </section>
            </div>

            {/* Overall Ranking */}
            <section id="overall-ranking" className="mb-6 sm:mb-8 scroll-mt-20 lg:scroll-mt-8">
              <div className="flex items-center justify-between mb-1">
                <h2 className="text-xl sm:text-2xl font-semibold text-gray-900">Overall Ranking</h2>

                {/* Calculation Month Filter */}
                {/* `relative` sits here, not on the Popover: the Popover box is only as
                    wide as its 16px icon, so a `right-0` panel anchored to it starts
                    off the left edge of a phone screen. Anchoring to this row instead
                    gives the panel the full card width to grow into. `group` stays on
                    the Popover so hover still only triggers from the icon. */}
                <div className="relative flex items-center gap-2">
                  <label className="text-xs text-gray-500">Period</label>
                  <Popover className="group">
                    {({ open }) => (
                      <>
                        <PopoverButton
                          className="flex items-center justify-center w-11 h-11 -m-[14px] rounded-full text-gray-400 hover:text-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                          aria-label="About the calculation period"
                        >
                          <Info className="w-4 h-4" aria-hidden="true" />
                        </PopoverButton>
                        <PopoverPanel
                          static
                          className={`absolute right-0 top-6 w-72 max-w-[calc(100vw-2rem)] p-3 bg-gray-900 text-white text-xs rounded-lg shadow-lg transition-all duration-200 z-10 ${
                            open ? 'opacity-100 visible' : 'opacity-0 invisible group-hover:opacity-100 group-hover:visible'
                          }`}
                        >
                          <div className="font-medium mb-1">Calculation Period</div>
                          <div className="text-gray-200 space-y-1">
                            <p>Rankings are recalculated multiple times a day as new ground truth data arrives.</p>
                            <p>Historical standings are snapshotted once per month. Select a month to view that period&apos;s snapshot.</p>
                            <p>&ldquo;Recent&rdquo; shows today&apos;s current ranking.</p>
                          </div>
                        </PopoverPanel>
                      </>
                    )}
                  </Popover>
                  <select
                    value={selectedCalculationDate}
                    onChange={(e) => setSelectedCalculationDate(e.target.value)}
                    disabled={monthOptions.length === 0}
                    className="px-3 py-1 text-base sm:text-xs bg-white border border-gray-200 rounded text-gray-600 hover:border-gray-300 focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400 cursor-pointer disabled:opacity-50"
                  >
                    {monthOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="text-sm text-gray-600">
                Aggregated scores across all challenge definitions and time series, both tracks together.
              </p>
              <details className="group mb-3 text-sm text-gray-600">
                <summary className="inline-flex min-h-[32px] cursor-pointer list-none items-center gap-1 font-medium text-blue-600 hover:text-blue-700 [&::-webkit-details-marker]:hidden">
                  How to read the ranking
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="space-y-2 pb-1">
                  <p>
                    <RankingLegend /> Updated multiple times a day.
                  </p>
                  <p>
                    <span className="font-medium text-indigo-700">Reference Track</span> models are
                    implemented in ts-arena-models and run by TS-Arena on exactly the context given at
                    registration.{' '}
                    <span className="font-medium text-teal-700">Open Track</span> models are submitted
                    by participants, with any method and any additional data.
                  </p>
                </div>
              </details>
              {loading ? (
                <RankingPlaceholder />
              ) : loadFailed ? (
                <RankingUnavailable />
              ) : (
                <RankingTableArenaScore
                  rankings={board.overall}
                  limit={COLLAPSED_ROWS}
                  trackView={trackView}
                  onTrackViewChange={setTrackView}
                  metric={metric}
                  onMetricChange={setMetric}
                />
              )}
            </section>

            {/* Weekly 30-day MASE */}
            <section id="mase-trend" className="mb-6 sm:mb-8 scroll-mt-20 lg:scroll-mt-8">
              <h2 className="text-xl sm:text-2xl font-semibold text-gray-900 mb-1">MASE over Time</h2>
              <p className="text-sm text-gray-600 mb-4">
                Each model&apos;s 30-day MASE, week by week. Lower is better.
              </p>
              <MaseTrendChart
                frequencyHorizons={filterOptions.frequency_horizons}
                formatFrequencyHorizon={formatFrequencyHorizon}
                trackView={trackView}
                onTrackViewChange={setTrackView}
              />
            </section>

            {/* Model size vs. Arena Score */}
            <section id="pareto-front" className="mb-6 sm:mb-8 scroll-mt-20 lg:scroll-mt-8">
              <h2 className="text-xl sm:text-2xl font-semibold text-gray-900 mb-1">Model Size vs. Arena Score</h2>
              <p className="text-sm text-gray-600 mb-4">
                How much accuracy each model size buys. The line marks the best score reached at each size.
              </p>
              {loading ? (
                <RankingPlaceholder />
              ) : loadFailed ? (
                <RankingUnavailable />
              ) : (
                <ArenaParetoChart
                  rows={board.overall}
                  trackView={trackView}
                  onTrackViewChange={setTrackView}
                  metric={metric}
                  onMetricChange={setMetric}
                />
              )}
            </section>

            {/* Rankings by Challenge Definition */}
            <section id="rankings-by-challenge" className="mb-6 sm:mb-8 scroll-mt-20 lg:scroll-mt-8">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                <h2 className="text-xl sm:text-2xl font-semibold text-gray-900">Rankings by Challenge</h2>
                <select
                  value={effectiveDefinitionId ?? ''}
                  onChange={(e) => setSelectedDefinitionId(Number(e.target.value))}
                  disabled={filterOptions.definitions.length === 0}
                  className="px-3 py-2 text-base sm:text-sm bg-white border border-gray-200 rounded-md text-gray-700 hover:border-gray-300 focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400 cursor-pointer max-w-full sm:max-w-sm disabled:opacity-50"
                >
                  {filterOptions.definitions.map((def) => (
                    <option key={def.id} value={def.id}>
                      {def.name}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-sm text-gray-600 mb-4">
                Rankings evaluated for the selected challenge definition.
              </p>
              {loading ? (
                <RankingPlaceholder />
              ) : loadFailed ? (
                <RankingUnavailable />
              ) : selectedDefinition ? (
                <>
                <CancelledRoundsNotice definitionId={selectedDefinition.id} />
                <RankingTableArenaScore
                  key={selectedDefinition.id}
                  rankings={board.byDefinition[selectedDefinition.id] || []}
                  limit={COLLAPSED_ROWS}
                  title={selectedDefinition.name}
                  definitionId={selectedDefinition.id}
                  trackView={trackView}
                  onTrackViewChange={setTrackView}
                  metric={metric}
                  onMetricChange={setMetric}
                />
                </>
              ) : (
                <p className="text-sm text-gray-500">No challenge definitions available.</p>
              )}
            </section>

            {/* Rankings by Frequency/Horizon */}
            <section id="rankings-by-frequency-horizon" className="mb-6 sm:mb-8 scroll-mt-20 lg:scroll-mt-8">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                <h2 className="text-xl sm:text-2xl font-semibold text-gray-900">Rankings by Frequency &amp; Horizon Combinations</h2>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-sm text-gray-600">
                    <span>Frequency</span>
                    <select
                      value={effectiveFrequency ?? ''}
                      onChange={(e) => setSelectedFrequency(e.target.value)}
                      disabled={frequencyOptions.length === 0}
                      className="px-3 py-2 text-base sm:text-sm bg-white border border-gray-200 rounded-md text-gray-700 hover:border-gray-300 focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400 cursor-pointer disabled:opacity-50"
                    >
                      {frequencyOptions.map((f) => (
                        <option key={f} value={f}>
                          {formatFrequency(f)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5 text-sm text-gray-600">
                    <span>Horizon</span>
                    <select
                      value={effectiveHorizon ?? ''}
                      onChange={(e) => setSelectedHorizon(e.target.value)}
                      disabled={horizonOptions.length === 0}
                      className="px-3 py-2 text-base sm:text-sm bg-white border border-gray-200 rounded-md text-gray-700 hover:border-gray-300 focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400 cursor-pointer disabled:opacity-50"
                    >
                      {horizonOptions.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              <p className="text-sm text-gray-600 mb-4">
                Rankings for the selected forecast frequency / horizon combination.
              </p>
              {loading ? (
                <RankingPlaceholder />
              ) : loadFailed ? (
                <RankingUnavailable />
              ) : selectedFh ? (
                <RankingTableArenaScore
                  key={selectedFh}
                  rankings={board.byFrequencyHorizon[selectedFh] || []}
                  limit={COLLAPSED_ROWS}
                  title={formatFrequencyHorizon(selectedFh)}
                  trackView={trackView}
                  onTrackViewChange={setTrackView}
                  metric={metric}
                  onMetricChange={setMetric}
                />
              ) : (
                <p className="text-sm text-gray-500">No frequency / horizon combinations available.</p>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
