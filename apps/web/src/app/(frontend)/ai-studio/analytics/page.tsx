import { AccessNotice, DataState, MetricCard, StudioPageHeader, StudioSection } from '@/components/ai-studio/primitives'
import { formatUsd } from '@/lib/ai-studio/budget'
import { loadAnalytics } from '@/lib/ai-studio/data'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function CountTable({ rows, label }: { rows: Array<{ status: string; count: number }>; label: string }) {
  return (
    <div className="aistudio-table-wrap"><table className="aistudio-table"><thead><tr><th>{label}</th><th>Count</th></tr></thead><tbody>
      {rows.map((row) => <tr key={row.status}><td>{row.status.replaceAll('_', ' ')}</td><td>{row.count}</td></tr>)}
    </tbody></table></div>
  )
}

export default async function AnalyticsPage() {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const analytics = await loadAnalytics()
  const usageRows = analytics.usageByProvider.status === 'ok' ? analytics.usageByProvider.data : []
  const spend = usageRows.reduce((sum, row) => sum + Number(row.spend), 0)
  const tokens = usageRows.reduce((sum, row) => sum + Number(row.tokens), 0)
  return (
    <main>
      <StudioPageHeader eyebrow="Measurement" title="Analytics" description="Operational counts, provider consumption and publish outcomes from the editorial tables. Empty states mean no measured rows, not zero-cost certainty." />
      <div className="aistudio-grid">
        <div className="aistudio-span-4"><MetricCard label="30 day spend" value={analytics.usageByProvider.status === 'unavailable' ? 'Unavailable' : formatUsd(spend)} detail="Recorded provider cost" /></div>
        <div className="aistudio-span-4"><MetricCard label="30 day tokens" value={analytics.usageByProvider.status === 'unavailable' ? 'Unavailable' : tokens.toLocaleString()} detail="Prompt plus completion tokens" /></div>
        <div className="aistudio-span-4"><MetricCard label="Usage providers" value={analytics.usageByProvider.status === 'ok' ? usageRows.length : 'Unavailable'} detail="Provider and model pairs" /></div>
      </div>

      <div className="aistudio-grid">
        <div className="aistudio-span-6"><StudioSection title="Content by status"><DataState result={analytics.contentByStatus} emptyTitle="No content" emptyBody="No content rows exist.">{(rows) => <CountTable rows={rows} label="Status" />}</DataState></StudioSection></div>
        <div className="aistudio-span-6"><StudioSection title="Jobs by status"><DataState result={analytics.jobsByStatus} emptyTitle="No jobs" emptyBody="No job rows exist.">{(rows) => <CountTable rows={rows} label="Status" />}</DataState></StudioSection></div>
        <div className="aistudio-span-6"><StudioSection title="Publish outcomes"><DataState result={analytics.publishOutcomes} emptyTitle="No publish logs" emptyBody="No publication attempts were logged in the last 30 days.">{(rows) => <CountTable rows={rows} label="Outcome" />}</DataState></StudioSection></div>
        <div className="aistudio-span-6"><StudioSection title="Source item states"><DataState result={analytics.sourceItems} emptyTitle="No source items" emptyBody="No source items were fetched in the last 30 days.">{(rows) => <CountTable rows={rows} label="State" />}</DataState></StudioSection></div>
      </div>

      <StudioSection title="Provider usage" description="Cost is taken from recorded ledger rows. Missing provider usage is not treated as free usage.">
        <DataState result={analytics.usageByProvider} emptyTitle="No usage" emptyBody="No provider usage rows exist for the last 30 days.">
          {(rows) => (
            <div className="aistudio-table-wrap"><table className="aistudio-table"><thead><tr><th>Provider</th><th>Model</th><th>Tokens</th><th>Spend</th></tr></thead><tbody>
              {rows.map((row) => <tr key={`${row.provider}-${row.model}`}><td>{row.provider}</td><td>{row.model}</td><td>{Number(row.tokens).toLocaleString()}</td><td>{formatUsd(Number(row.spend))}</td></tr>)}
            </tbody></table></div>
          )}
        </DataState>
      </StudioSection>
    </main>
  )
}
