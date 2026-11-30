import { AccessNotice, DataState, JsonDetails, StudioPageHeader } from '@/components/ai-studio/primitives'
import { loadActivity } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function ActivityPage() {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const activity = await loadActivity()
  return (
    <main>
      <StudioPageHeader eyebrow="Audit" title="Activity" description="Append-only studio mutation history. Sensitive keys, tokens, authorization material and system prompts are redacted before storage or display." />
      <DataState result={activity} emptyTitle="No audit rows" emptyBody="No editorial audit events have been written.">
        {(rows) => (
          <div className="aistudio-list">
            {rows.map((row) => (
              <article className="aistudio-row-card" key={row.id}>
                <div className="aistudio-row-card-top">
                  <div><h2>{row.action.replaceAll('_', ' ')}</h2><p className="aistudio-muted aistudio-small">{row.entity_table}{row.entity_id ? ` · ${row.entity_id}` : ''}</p></div>
                  <time className="aistudio-muted aistudio-small" dateTime={String(row.created_at)}>{formatEasternDateTime(row.created_at)}</time>
                </div>
                <p className="aistudio-small">Actor: {row.actor_type}{row.actor_id ? ` · ${row.actor_id}` : ''}</p>
                <JsonDetails label="Audit payload" value={{ before: row.before, after: row.after, metadata: row.metadata }} />
              </article>
            ))}
          </div>
        )}
      </DataState>
    </main>
  )
}
