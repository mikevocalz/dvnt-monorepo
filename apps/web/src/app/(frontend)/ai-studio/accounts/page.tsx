import Link from 'next/link'
import { AccessNotice, DataState, NoticeBanner, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { loadAccounts } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

export default async function AccountsPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const accounts = await loadAccounts()
  return (
    <main>
      <StudioPageHeader eyebrow="Configuration" title="Accounts" description="Editorial identity configuration, publication gates, cadence and approval posture for every account." />
      <NoticeBanner notice={first(params.notice)} error={first(params.error)} />
      <DataState result={accounts} emptyTitle="No accounts" emptyBody="The accounts table is present but empty.">
        {(rows) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead><tr><th>Account</th><th>Status</th><th>Approval</th><th>Cap</th><th>Automation</th><th>Production</th><th>Updated</th><th>Open</th></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{row.display_name}</strong><br /><span className="aistudio-muted">{row.handle} · {row.slug}</span></td>
                    <td><StatusPill value={row.status} /></td>
                    <td><StatusPill value={row.approval_mode} /></td>
                    <td>{row.max_posts_per_day}/day</td>
                    <td>{row.auto_publish ? 'Auto publish after gate' : 'Manual publish gate'}</td>
                    <td><StatusPill value={row.production_publish_enabled ? 'on' : 'off'} /></td>
                    <td>{formatEasternDateTime(row.updated_at)}</td>
                    <td><Link className="aistudio-link" href={`/ai-studio/accounts/${row.id}`}>Configure</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataState>
    </main>
  )
}
