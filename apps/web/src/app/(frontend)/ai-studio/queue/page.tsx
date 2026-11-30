import { AccessNotice, DataState, NoticeBanner, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { reviewContentAction } from '@/app/(frontend)/ai-studio/actions'
import { loadQueue } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

export default async function QueuePage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const queue = await loadQueue()
  const canReview = access.user.capabilities.includes('review')
  return (
    <main>
      <StudioPageHeader eyebrow="Human review" title="Queue" description="Review drafts before approval. Rejections and change requests require a note, and every transition writes approval and audit rows." />
      <NoticeBanner notice={first(params.notice)} error={first(params.error)} />
      <DataState result={queue} emptyTitle="Queue is empty" emptyBody="No draft, review, approved, scheduled, rejected or failed rows were returned.">
        {(rows) => (
          <div className="aistudio-list">
            {rows.map((row) => (
              <article className="aistudio-row-card" key={row.id}>
                <div className="aistudio-row-card-top">
                  <div>
                    <h2>{row.title ?? 'Untitled editorial draft'}</h2>
                    <p className="aistudio-muted aistudio-small">{row.account_name} · {row.kind.replaceAll('_', ' ')} · {formatEasternDateTime(row.publish_at)}</p>
                  </div>
                  <div className="aistudio-inline-form">
                    <StatusPill value={row.status} />
                    {row.sensitive ? <StatusPill value="sensitive" /> : null}
                    <StatusPill value={row.render_state} />
                  </div>
                </div>
                <p>{row.summary ?? row.body.slice(0, 700)}</p>
                <details className="aistudio-json">
                  <summary>Read full draft</summary>
                  <pre>{row.body}</pre>
                </details>
                {canReview ? (
                  <form action={reviewContentAction} className="aistudio-inline-form">
                    <input type="hidden" name="contentId" value={row.id} />
                    <input type="hidden" name="returnTo" value="/ai-studio/queue" />
                    <label className="aistudio-field">
                      <span className="aistudio-muted">Review note</span>
                      <input type="text" name="note" maxLength={1000} placeholder="Required for rejection or changes" />
                    </label>
                    <button className="aistudio-button aistudio-button-good" type="submit" name="decision" value="approved">Approve</button>
                    <button className="aistudio-button" type="submit" name="decision" value="requested_changes">Request changes</button>
                    <button className="aistudio-button aistudio-button-danger" type="submit" name="decision" value="rejected">Reject</button>
                  </form>
                ) : <p className="aistudio-muted aistudio-small">Your role cannot approve or reject content.</p>}
              </article>
            ))}
          </div>
        )}
      </DataState>
    </main>
  )
}
