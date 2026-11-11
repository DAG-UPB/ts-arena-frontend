'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { PlotParams } from 'react-plotly.js';
import { parse, toSeconds } from 'iso8601-duration';
import type { ForecastData, Model } from '@/src/types/challenge';
import { getChallengeSeries, getRoundModels, getSeriesData, getSeriesForecasts } from '@/src/services/roundService';
import { useIsMobile } from '@/src/hooks/useIsMobile';
import { MOBILE_PLOT_MARGIN } from '@/src/components/plotMobile';

const Plot = dynamic(() => import('@/src/components/PlotlyPlot'), { ssr: false });

const TOP_N = 5;
const COLORS = ['#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2'];
const CONTEXT_HORIZONS = 1.5;

interface Point {
  ts: string;
  value: number;
}

interface PreviewData {
  seriesName: string;
  unit: string | null;
  context: Point[];
  observed: Point[];
  forecasts: { label: string; mase: number | null; data: ForecastData['data'] }[];
  modelCount: number;
}

interface LiveForecastPreviewProps {
  roundId: number;
  roundName: string;
  definitionId: number;
  seriesId: number;
  horizon?: string;
  fullViewHref: string;
}

function horizonMs(iso: string | undefined): number | null {
  if (!iso) return null;
  try {
    return toSeconds(parse(iso)) * 1000;
  } catch {
    return null;
  }
}

function byMase(a: { mase: number | null }, b: { mase: number | null }): number {
  if (a.mase === null) return 1;
  if (b.mase === null) return -1;
  return a.mase - b.mase;
}

async function loadPreview(roundId: number, seriesId: number, horizon?: string): Promise<PreviewData | null> {
  const allSeries = await getChallengeSeries(roundId);
  const series = allSeries.find((s) => s.series_id === seriesId) ?? allSeries[0];
  if (!series?.context_start_time || !series.context_end_time || !series.end_time) return null;

  // Only the last few horizons of context are plotted, so only those are fetched.
  const span = horizonMs(horizon);
  const contextEnd = new Date(series.context_end_time).getTime();
  const contextStart = span
    ? new Date(Math.max(new Date(series.context_start_time).getTime(), contextEnd - CONTEXT_HORIZONS * span)).toISOString()
    : series.context_start_time;

  const [context, observed, forecasts, models] = await Promise.all([
    getSeriesData(roundId, series.series_id, contextStart, series.context_end_time),
    getSeriesData(roundId, series.series_id, series.context_end_time, series.end_time),
    getSeriesForecasts(roundId, series.series_id),
    getRoundModels(roundId).catch(() => null),
  ]);

  const modelList: Model[] | null = Array.isArray(models) ? models : models?.models ?? null;
  const known = (name: string, data: ForecastData) =>
    !modelList || modelList.some((m) => m.name === name || m.readable_id === data.model_id || m.readable_id === name);

  const entries = Object.entries(forecasts.forecasts ?? {})
    .filter(([name, data]) => known(name, data) && data.data?.length > 0)
    .map(([name, data]) => ({ label: data.label || name, mase: data.current_mase ?? null, data: data.data }))
    .sort(byMase);

  return {
    seriesName: series.name ?? `Series ${series.series_id}`,
    unit: series.unit,
    context: context.data.map((d: { ts: string; value: number }) => ({ ts: d.ts, value: d.value })),
    observed: observed.data.map((d: { ts: string; value: number }) => ({ ts: d.ts, value: d.value })),
    forecasts: entries.slice(0, TOP_N),
    modelCount: entries.length,
  };
}

/**
 * Small live chart for the home page: the current round's showcase series with the
 * five forecasts that lead on MASE so far. The full chart lives on its own page.
 */
export default function LiveForecastPreview({
  roundId,
  roundName,
  definitionId,
  seriesId,
  horizon,
  fullViewHref,
}: LiveForecastPreviewProps) {
  const isMobile = useIsMobile();
  const [data, setData] = useState<PreviewData | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'failed'>('loading');

  useEffect(() => {
    let cancelled = false;
    loadPreview(roundId, seriesId, horizon)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setState(result ? 'ready' : 'empty');
      })
      .catch((error) => {
        console.error('Failed to load the live forecast preview:', error);
        if (!cancelled) setState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [roundId, seriesId, horizon]);

  const header = (
    <div className="flex items-start justify-between gap-3 px-4 pt-3 sm:px-5 sm:pt-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-green-700">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" />
          </span>
          Live now
        </div>
        <Link
          href={`/challenges/${definitionId}/${roundId}`}
          className="mt-0.5 block truncate text-sm font-semibold text-gray-900 hover:text-blue-600 sm:text-base"
          title={roundName}
        >
          {roundName}
        </Link>
        {data && (
          <p className="truncate text-xs text-gray-500" title={data.seriesName}>
            {data.seriesName.replace(/_/g, ' ')}
          </p>
        )}
      </div>
      <Link
        href={fullViewHref}
        className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-sm font-medium text-blue-600 hover:bg-blue-50 hover:text-blue-700"
      >
        Full view
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );

  if (state !== 'ready' || !data) {
    const message =
      state === 'loading'
        ? 'Loading live forecasts...'
        : state === 'failed'
        ? 'The live forecasts could not be loaded right now.'
        : 'No live forecasts available at the moment.';
    return (
      <div className="flex h-full flex-col rounded-lg bg-white shadow-md">
        {header}
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-gray-500">
          {state === 'loading' && (
            <span className="mr-3 h-5 w-5 animate-spin rounded-full border-b-2 border-blue-500" aria-hidden="true" />
          )}
          {message}
        </div>
      </div>
    );
  }

  const lastContext = data.context[data.context.length - 1];
  const hover = '%{x|%Y-%m-%d %H:%M} UTC<br>%{y:.4g}<extra>%{fullData.name}</extra>';
  const traces: PlotParams['data'] = [
    {
      x: data.context.map((p) => p.ts),
      y: data.context.map((p) => p.value),
      type: 'scatter',
      mode: 'lines',
      name: 'History',
      line: { width: 2, color: '#2563eb' },
      hovertemplate: hover,
    },
    {
      x: data.observed.map((p) => p.ts),
      y: data.observed.map((p) => p.value),
      type: 'scatter',
      mode: 'lines',
      name: 'Observed',
      line: { width: 2, color: '#000000' },
      hovertemplate: hover,
    },
    ...data.forecasts.map((f, i) => ({
      x: [...(lastContext ? [lastContext.ts] : []), ...f.data.map((d) => d.ts)],
      y: [...(lastContext ? [lastContext.value] : []), ...f.data.map((d) => d.y)],
      type: 'scatter' as const,
      mode: 'lines' as const,
      name: f.label,
      line: { width: 2, dash: 'dash' as const, color: COLORS[i % COLORS.length] },
      hovertemplate: hover,
    })),
  ];

  const span = horizonMs(horizon);
  const range: [string, string] | undefined =
    span && lastContext
      ? [
          new Date(new Date(lastContext.ts).getTime() - CONTEXT_HORIZONS * span).toISOString(),
          new Date(new Date(lastContext.ts).getTime() + 1.05 * span).toISOString(),
        ]
      : undefined;

  const layout: PlotParams['layout'] = {
    xaxis: { type: 'date', range, showgrid: true, nticks: isMobile ? 4 : 6, tickfont: { size: 10 }, automargin: true },
    yaxis: { title: { text: data.unit ?? '', font: { size: 11 } }, showgrid: true, tickfont: { size: 10 }, automargin: true },
    showlegend: false,
    hovermode: 'closest',
    dragmode: false,
    autosize: true,
    margin: isMobile ? MOBILE_PLOT_MARGIN : { l: 48, r: 12, t: 8, b: 32 },
    shapes: lastContext
      ? [
          {
            type: 'line',
            xref: 'x',
            yref: 'paper',
            x0: lastContext.ts,
            x1: lastContext.ts,
            y0: 0,
            y1: 1,
            line: { color: '#9ca3af', width: 1, dash: 'dot' },
          },
        ]
      : [],
  };

  return (
    <div className="flex h-full flex-col rounded-lg bg-white shadow-md">
      {header}
      {/* Grows with the card, so beside the top-10 table the plot fills the height. */}
      <div className="relative flex-1 min-h-[200px] sm:min-h-[260px] mx-1 sm:mx-3">
        <div className="absolute inset-0">
          <Plot
            data={traces}
            layout={layout}
            config={{ responsive: true, displayModeBar: false }}
            style={{ width: '100%', height: '100%' }}
            useResizeHandler
          />
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3 text-xs text-gray-700 sm:px-5">
        {data.forecasts.map((f, i) => (
          <li key={f.label} className="flex min-w-0 items-center gap-1.5">
            <svg width="16" height="6" viewBox="0 0 16 6" aria-hidden="true" className="shrink-0">
              <line x1="1" y1="3" x2="15" y2="3" stroke={COLORS[i % COLORS.length]} strokeWidth="2.5" strokeDasharray="4 2" />
            </svg>
            <span className="truncate">{f.label}</span>
            {f.mase !== null && <span className="tabular-nums text-gray-400">{f.mase.toFixed(2)}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-auto border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-5">
        Top {data.forecasts.length} of {data.modelCount} models by MASE so far.{' '}
        <Link href={fullViewHref} className="font-medium text-blue-600 hover:text-blue-700">
          See all forecasts
        </Link>
      </p>
    </div>
  );
}
