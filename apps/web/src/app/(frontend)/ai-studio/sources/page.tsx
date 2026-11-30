import { AccessNotice, DataState, NoticeBanner, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { setSourceEnabledAction } from '@/app/(frontend)/ai-studio/actions'
import { loadSources } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

export default async function SourcesPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const sources = await loadSources()
  const canConfigure = access.user.capabilities.includes('configure')
  return (
    <main>
      <StudioPageHeader eyebrow="Source registry" title="Sources" description="Provider configuration, rights posture and key presence. API keys are never returned. This surface shows only present or missing." />
      <NoticeBanner notice={first(params.notice)} error={first(params.error)} />
      <DataState result={sources} emptyTitle="No sources" emptyBody="The source registry exists but contains no rows.">
        {(rows) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead><tr><th>Source</th><th>Role</th><th>State</th><th>Key</th><th>Rights</th><th>Updated</th><th>Control</th></tr></thead>
              <tbody>
                {rows.map((source) => (
                  <tr key={source.id}>
                    <td><strong>{source.provider}</strong><br /><span className="aistudio-muted">{source.key} · {source.category}</span></td>
                    <td><StatusPill value={source.role} /></td>
                    <td><StatusPill value={source.state} /><br />{source.enabled ? <StatusPill value="enabled" /> : <StatusPill value="disabled" />}</td>
                    <td>{source.requires_api_key ? <StatusPill value={source.key_present ? 'present' : 'missing'} /> : <span className="aistudio-muted">not required</span>}</td>
                    <td className="aistudio-title-cell"><span>{source.reuse_policy}</span><br />{source.terms_url ? <a className="aistudio-link" href={source.terms_url} rel="noreferrer" target="_blank">Terms</a> : <span className="aistudio-muted">No terms URL</span>}</td>
                    <td>{formatEasternDateTime(source.updated_at)}</td>
                    <td>
                      {canConfigure ? (
                        <form action={setSourceEnabledAction} className="aistudio-inline-form">
                          <input type="hidden" name="sourceId" value={source.id} />
                          <input type="hidden" name="returnTo" value="/ai-studio/sources" />
                          <input type="hidden" name="enabled" value={source.enabled ? 'false' : 'true'} />
                          <button className={source.enabled ? 'aistudio-button aistudio-button-danger' : 'aistudio-button aistudio-button-good'} type="submit">{source.enabled ? 'Disable' : 'Enable'}</button>
                        </form>
                      ) : <span className="aistudio-muted">Read only</span>}
                    </td>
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
