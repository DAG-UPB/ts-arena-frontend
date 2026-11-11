'use client';

import Breadcrumbs from '@/src/components/Breadcrumbs';
import TimeSeriesChart from '@/src/components/TimeSeriesChart';
import { LIVE_DEFINITION_ID, LIVE_SERIES_ID, useLiveRound } from '@/src/hooks/useLiveRound';

export default function LiveForecastPage() {
  const { round, loading } = useLiveRound();

  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-6 lg:p-8">
      <main className="max-w-7xl mx-auto">
        <Breadcrumbs items={[{ label: 'Rankings', href: '/' }, { label: 'Live Forecast', href: '/live' }]} />
        <div className="mb-6">
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Live Forecast</h1>
          <p className="mt-2 text-gray-600">
            Forecasts submitted for the current round, next to the data as it comes in.
          </p>
        </div>
        {loading ? (
          <div className="bg-white rounded-lg shadow-md p-8 flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
            <span className="ml-3 text-gray-600">Loading time series data...</span>
          </div>
        ) : round ? (
          <TimeSeriesChart
            challengeId={round.id}
            challengeName={round.name || round.round_name}
            challengeDescription={round.description}
            frequency={round.frequency}
            horizon={round.horizon}
            seriesId={LIVE_SERIES_ID}
            on_title_page={true}
            definitionId={LIVE_DEFINITION_ID}
          />
        ) : (
          <div className="bg-white rounded-lg shadow-md p-8 text-center text-gray-500">
            No active rounds available at the moment.
          </div>
        )}
      </main>
    </div>
  );
}
