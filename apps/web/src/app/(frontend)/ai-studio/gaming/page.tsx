import Link from 'next/link'
import { AccessNotice, MetricCard, NoticeBanner, StudioPageHeader } from '@/components/ai-studio/primitives'
import {
  GamingAutomation,
  GamingCatalog,
  GamingDetail,
  GamingSearchForm,
  gamingSearchParams,
  PublishingHistory,
  SyncHealth,
  UpcomingReleases,
} from '@/components/ai-studio/gaming'
import { loadIgdbGamingSurface } from '@/lib/ai-studio/igdb-data'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const firstParam = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

const REQUIRED_IGDB_TABLES = [
  'igdb_games',
  'igdb_covers',
  'igdb_screenshots',
  'igdb_artworks',
  'igdb_platforms',
  'igdb_genres',
  'igdb_release_dates',
  'igdb_sync_runs',
] as const

export default async function GamingStudioPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const view = gamingSearchParams(params)
  const data = await loadIgdbGamingSurface(view.search, view.selectedKey)
  const schema = data.schema
  const installedTables = schema.status === 'ok'
    ? REQUIRED_IGDB_TABLES.filter((table) => (schema.tables.get(table)?.size ?? 0) > 0).length + (data.syncStateTable ? 1 : 0)
    : 0
  const requiredTableCount = REQUIRED_IGDB_TABLES.length + 1
  const jobFailureCount = data.jobs.status === 'ok'
    ? data.jobs.data.filter((job) => ['failed', 'dead'].includes(job.status)).length
    : 0
  const canConfigure = access.user.capabilities.includes('configure')
  const canReview = access.user.capabilities.includes('review')

  return (
    <main>
      <StudioPageHeader
        eyebrow="Gaming intelligence"
        title="IGDB Studio"
        description="Search synchronized game metadata, inspect artwork and release data, hand captions into the existing editorial review pipeline and monitor synchronization and publication operations."
        actions={
          <>
            <Link className="aistudio-button" href="/ai-studio/queue">Queue</Link>
            <Link className="aistudio-button" href="/ai-studio/calendar">Calendar</Link>
          </>
        }
      />
      <NoticeBanner notice={firstParam(params.notice)} error={firstParam(params.error)} />

      <div className="aistudio-grid">
        <div className="aistudio-span-3">
          <MetricCard label="Games" value={data.totalGames.status === 'ok' ? data.totalGames.data : 'Unavailable'} detail="Synchronized rows" />
        </div>
        <div className="aistudio-span-3">
          <MetricCard label="Schema" value={schema.status === 'ok' ? `${installedTables}/${requiredTableCount}` : 'Unavailable'} detail="Expected tables installed" tone={schema.status === 'ok' && installedTables >= requiredTableCount ? 'good' : 'warn'} />
        </div>
        <div className="aistudio-span-3">
          <MetricCard label="API health" value={data.edgeHealth.status === 'ok' ? data.edgeHealth.data.status : 'Unavailable'} detail={data.edgeHealth.status === 'ok' ? `${data.edgeHealth.data.supportedEndpointCount} supported endpoints` : data.edgeHealth.status === 'unavailable' ? data.edgeHealth.reason : 'No health response'} tone={data.edgeHealth.status === 'ok' && data.edgeHealth.data.igdbConfigured ? 'good' : 'warn'} />
        </div>
        <div className="aistudio-span-3">
          <MetricCard label="Failed jobs" value={data.jobs.status === 'ok' ? jobFailureCount : 'Unavailable'} detail="IGDB linked editorial jobs" tone={jobFailureCount > 0 ? 'bad' : 'default'} />
        </div>
      </div>

      <section className="aistudio-section" aria-labelledby="igdb-discovery-title">
        <div className="aistudio-section-heading">
          <div>
            <h2 id="igdb-discovery-title">Search and discovery</h2>
            <p>Results come only from synchronized database rows. This page never calls IGDB directly from the browser and does not substitute mock games when synchronization is absent.</p>
          </div>
          <GamingSearchForm search={view.search} selectedKey={view.selectedKey} />
        </div>
        <GamingCatalog result={data.games} search={view.search} />
      </section>

      <GamingDetail result={data.selectedGame} accounts={data.accounts} returnTo={view.returnTo} canReview={canReview} />
      <UpcomingReleases result={data.upcoming} />
      <GamingAutomation content={data.content} jobs={data.jobs} canConfigure={canConfigure} returnTo={view.returnTo} />
      <PublishingHistory result={data.publishHistory} />
      <SyncHealth
        syncState={data.syncState}
        syncRuns={data.syncRuns}
        edgeHealth={data.edgeHealth}
        canConfigure={canConfigure}
        endpointConfigured={data.triggerConfig.endpointConfigured}
        returnTo={view.returnTo}
      />
    </main>
  )
}
