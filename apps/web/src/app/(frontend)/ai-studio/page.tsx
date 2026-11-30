import Link from 'next/link'
import { AccessNotice, DataState, MetricCard, NoticeBanner, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { budgetState, formatUsd, numericAmount } from '@/lib/ai-studio/budget'
import { loadDashboard, dashboardLookups } from '@/lib/ai-studio/data'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function AiStudioDashboard({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const data = await loadDashboard()
  const lookups = dashboardLookups(data)
  const networkBudget = data.budgets.status === 'ok' ? data.budgets.data.find((row) => row.scope === 'network') : undefined
  const networkSpend = data.usageByAccount.status === 'ok'
    ? data.usageByAccount.data.reduce((sum, row) => sum + Number(row.spend), 0)
    : 0
  const networkState = networkBudget
    ? budgetState(networkSpend, numericAmount(networkBudget.limit_amount), numericAmount(networkBudget.soft_alert_fraction))
    : null
  const settings = data.settings.status === 'ok' ? data.settings.data[0] : null

  return (
    <main>
      <StudioPageHeader
        eyebrow="Editorial operations"
        title="AI Studio"
        description="Live operating surface for the eight DVNT editorial accounts, their review load, source health, spend and publication gates."
        actions={<Link className="aistudio-button aistudio-button-primary" href="/ai-studio/create">Create draft</Link>}
      />
      <NoticeBanner notice={first(params.notice)} error={first(params.error)} />

      <div className="aistudio-grid">
        <div className="aistudio-span-3">
          <MetricCard label="Accounts" value={data.accounts.status === 'ok' ? data.accounts.data.length : 'Unavailable'} detail="Seeded editorial identities" />
        </div>
        <div className="aistudio-span-3">
          <MetricCard label="Review load" value={data.reviewCounts.status === 'ok' ? data.reviewCounts.data.reduce((sum, row) => sum + row.count, 0) : 'Unavailable'} detail="Draft and review rows" tone="warn" />
        </div>
        <div className="aistudio-span-3">
          <MetricCard label="Network spend" value={data.usageByAccount.status === 'ok' ? formatUsd(networkSpend) : 'Unavailable'} detail={networkBudget ? `Limit ${formatUsd(numericAmount(networkBudget.limit_amount))}` : 'Budget unavailable'} tone={networkState?.label === 'exceeded' ? 'bad' : networkState?.label === 'warning' ? 'warn' : 'default'} />
        </div>
        <div className="aistudio-span-3">
          <MetricCard label="Global gates" value={settings ? <StatusPill value={settings.emergency_stop ? 'emergency stop' : 'clear'} /> : 'Unavailable'} detail={settings ? `Production ${settings.production_publishing_enabled ? 'enabled' : 'disabled'}` : 'Settings table missing or unreadable'} tone={settings?.emergency_stop ? 'bad' : 'default'} />
        </div>
      </div>

      <section className="aistudio-section">
        <div className="aistudio-section-heading">
          <div>
            <h2>Account command cards</h2>
            <p>Status, output for today, review count, failures, configured sources and monthly budget. Missing infrastructure is shown as unavailable rather than replaced with sample data.</p>
          </div>
        </div>
        <DataState result={data.accounts} emptyTitle="No editorial accounts" emptyBody="The account table exists but no rows were returned.">
          {(accounts) => (
            <div className="aistudio-grid">
              {accounts.map((account) => {
                const budget = lookups.budgets.get(account.id)
                const spend = lookups.spend.get(account.id) ?? 0
                const state = budget ? budgetState(spend, numericAmount(budget.limit_amount), numericAmount(budget.soft_alert_fraction)) : null
                return (
                  <article className="aistudio-card aistudio-span-3" key={account.id}>
                    <div className="aistudio-card-header">
                      <div>
                        <h2><Link className="aistudio-link" href={`/ai-studio/accounts/${account.id}`}>{account.display_name}</Link></h2>
                        <p className="aistudio-muted aistudio-small">{account.handle} · {account.slug}</p>
                      </div>
                      <StatusPill value={account.status} />
                    </div>
                    <div className="aistudio-card-grid">
                      <div className="aistudio-stat"><span>Today</span><strong>{data.todayCounts.status === 'unavailable' ? 'N/A' : lookups.today.get(account.id) ?? 0}</strong></div>
                      <div className="aistudio-stat"><span>Queue</span><strong>{data.reviewCounts.status === 'unavailable' ? 'N/A' : lookups.review.get(account.id) ?? 0}</strong></div>
                      <div className="aistudio-stat"><span>Failures</span><strong>{data.failureCounts.status === 'unavailable' ? 'N/A' : lookups.failures.get(account.id) ?? 0}</strong></div>
                      <div className="aistudio-stat"><span>Cap</span><strong>{account.max_posts_per_day}</strong></div>
                    </div>
                    <dl className="aistudio-kv-list">
                      <div className="aistudio-kv"><dt>Sources</dt><dd>{lookups.sourceSummary ? `${lookups.sourceSummary.enabled}/${lookups.sourceSummary.total} enabled` : 'Unavailable'}</dd></div>
                      <div className="aistudio-kv"><dt>Missing keys</dt><dd>{lookups.sourceSummary ? lookups.sourceSummary.missingKeys : 'Unavailable'}</dd></div>
                      <div className="aistudio-kv"><dt>Month spend</dt><dd>{data.usageByAccount.status === 'unavailable' ? 'Unavailable' : formatUsd(spend)}</dd></div>
                      <div className="aistudio-kv"><dt>Budget</dt><dd>{budget ? `${formatUsd(numericAmount(budget.limit_amount))} · ${state?.label ?? 'unknown'}` : 'Unavailable'}</dd></div>
                    </dl>
                    <div className="aistudio-inline-form">
                      <StatusPill value={account.approval_mode} />
                      <StatusPill value={account.production_publish_enabled ? 'production on' : 'production off'} />
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </DataState>
      </section>
    </main>
  )
}
