import { AccessNotice, DataState, NoticeBanner, StudioPageHeader } from '@/components/ai-studio/primitives'
import { createDraftAction } from '@/app/(frontend)/ai-studio/actions'
import { loadAccounts } from '@/lib/ai-studio/data'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value
const kinds = ['horoscope', 'news', 'history', 'culture', 'media_feature', 'lifestyle', 'adult_editorial', 'story', 'roundup'] as const

export default async function CreatePage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const accounts = await loadAccounts()
  const canReview = access.user.capabilities.includes('review')
  return (
    <main>
      <StudioPageHeader eyebrow="Manual editorial" title="Create draft" description="Create a human-authored draft inside the same review and audit pipeline used by generated editorial. Times are interpreted as America/New_York." />
      <NoticeBanner notice={first(params.notice)} error={first(params.error)} />
      <DataState result={accounts} emptyTitle="No accounts" emptyBody="An editorial account is required before a draft can be created.">
        {(rows) => (
          <section className="aistudio-section">
            <form action={createDraftAction} className="aistudio-form">
              <input type="hidden" name="returnTo" value="/ai-studio/create" />
              <div className="aistudio-form-grid">
                <label className="aistudio-field"><span>Account</span>
                  <select name="accountId" required disabled={!canReview}>
                    {rows.map((account) => <option key={account.id} value={account.id}>{account.display_name}</option>)}
                  </select>
                </label>
                <label className="aistudio-field"><span>Kind</span>
                  <select name="kind" required disabled={!canReview}>
                    {kinds.map((kind) => <option key={kind} value={kind}>{kind.replaceAll('_', ' ')}</option>)}
                  </select>
                </label>
                <label className="aistudio-field"><span>Title</span>
                  <input name="title" maxLength={180} required disabled={!canReview} placeholder="Concise editorial title" />
                </label>
                <label className="aistudio-field"><span>Publish time in Eastern time</span>
                  <input name="publishAtLocal" type="datetime-local" disabled={!canReview} aria-describedby="publish-time-help" />
                  <small id="publish-time-help" className="aistudio-muted">Optional. Leave blank for unscheduled review.</small>
                </label>
              </div>
              <label className="aistudio-field"><span>Summary</span>
                <input name="summary" maxLength={500} disabled={!canReview} placeholder="Optional short summary" />
              </label>
              <label className="aistudio-field"><span>Body</span>
                <textarea name="body" maxLength={8000} required disabled={!canReview} placeholder="Original editorial copy. Do not paste source articles verbatim." />
              </label>
              <label className="aistudio-check"><input type="checkbox" name="sensitive" disabled={!canReview} /><span>Mark as sensitive for human review</span></label>
              {canReview ? <button className="aistudio-button aistudio-button-primary" type="submit">Create draft for review</button> : <p className="aistudio-muted">Your role can read the studio but cannot create drafts.</p>}
            </form>
          </section>
        )}
      </DataState>
    </main>
  )
}
