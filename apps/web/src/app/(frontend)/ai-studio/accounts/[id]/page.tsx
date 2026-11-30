import { notFound } from 'next/navigation'
import { AccessNotice, DataState, JsonDetails, KeyValue, NoticeBanner, StatusPill, StudioPageHeader, StudioSection } from '@/components/ai-studio/primitives'
import { setAccountProductionAction, updateAccountConfigurationAction } from '@/app/(frontend)/ai-studio/actions'
import { loadAccountDetail } from '@/lib/ai-studio/data'
import { formatUsd, numericAmount } from '@/lib/ai-studio/budget'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'
import { isUuid } from '@/lib/ai-studio/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

export default async function AccountDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: SearchParams
}) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const { id } = await params
  if (!isUuid(id)) notFound()
  const query = await searchParams
  const detail = await loadAccountDetail(id)
  if (detail.account.status === 'empty') notFound()
  const returnTo = `/ai-studio/accounts/${id}`
  const canConfigure = access.user.capabilities.includes('configure')
  const canProduction = access.user.capabilities.includes('production')

  return (
    <main>
      <DataState result={detail.account} emptyTitle="Account missing" emptyBody="No editorial account matched this id.">
        {(rows) => {
          const account = rows[0]
          return (
            <>
              <StudioPageHeader
                eyebrow="Account configuration"
                title={account.display_name}
                description={`${account.handle} uses ${account.timezone}, ${account.approval_mode} approval and a ${account.max_posts_per_day} post daily cap.`}
                actions={<StatusPill value={account.status} />}
              />
              <NoticeBanner notice={first(query.notice)} error={first(query.error)} />

              <div className="aistudio-grid">
                <div className="aistudio-span-5">
                  <StudioSection title="Current configuration" description="Stored operational values. Prompt text is intentionally not rendered in the studio shell.">
                    <dl className="aistudio-kv-list">
                      <KeyValue label="Handle" value={account.handle} />
                      <KeyValue label="Slug" value={account.slug} />
                      <KeyValue label="Timezone" value={account.timezone} />
                      <KeyValue label="Approval" value={account.approval_mode} />
                      <KeyValue label="Daily cap" value={account.max_posts_per_day} />
                      <KeyValue label="Auto publish" value={account.auto_publish ? 'Enabled' : 'Disabled'} />
                      <KeyValue label="Sensitive review" value={account.sensitive_topics_require_review ? 'Required' : 'Not required'} />
                      <KeyValue label="Production" value={account.production_publish_enabled ? 'Enabled' : 'Disabled'} />
                      <KeyValue label="Disclosure" value={account.disclosure_text} />
                      <KeyValue label="Updated" value={formatEasternDateTime(account.updated_at)} />
                    </dl>
                    <JsonDetails label="Cadence configuration" value={account.cadence} />
                    <JsonDetails label="Metadata" value={account.metadata} />
                  </StudioSection>
                </div>

                <div className="aistudio-span-7">
                  <StudioSection title="Edit operational controls" description={canConfigure ? 'Changes are validated, written server-side and audited.' : 'Your role can read this configuration but cannot change it.'}>
                    <form action={updateAccountConfigurationAction} className="aistudio-form">
                      <input type="hidden" name="accountId" value={account.id} />
                      <input type="hidden" name="returnTo" value={returnTo} />
                      <div className="aistudio-form-grid">
                        <label className="aistudio-field"><span>Status</span>
                          <select name="status" defaultValue={account.status} disabled={!canConfigure}>
                            <option value="paused">paused</option>
                            <option value="active">active</option>
                            <option value="suspended">suspended</option>
                          </select>
                        </label>
                        <label className="aistudio-field"><span>Approval mode</span>
                          <select name="approvalMode" defaultValue={account.approval_mode} disabled={!canConfigure}>
                            <option value="manual">manual</option>
                            <option value="auto_after_validation">auto after validation</option>
                            <option value="mixed">mixed</option>
                            <option value="manual_always">manual always</option>
                          </select>
                        </label>
                        <label className="aistudio-field"><span>Maximum posts per day</span>
                          <input name="maxPostsPerDay" type="number" min="1" max="24" defaultValue={account.max_posts_per_day} disabled={!canConfigure} required />
                        </label>
                        <label className="aistudio-field"><span>Disclosure text</span>
                          <input name="disclosureText" defaultValue={account.disclosure_text} maxLength={160} disabled={!canConfigure} required />
                        </label>
                      </div>
                      <label className="aistudio-check"><input type="checkbox" name="autoPublish" defaultChecked={account.auto_publish} disabled={!canConfigure} /><span>Auto publish after validation and approval gates</span></label>
                      <label className="aistudio-check"><input type="checkbox" name="sensitiveTopicsRequireReview" defaultChecked={account.sensitive_topics_require_review} disabled={!canConfigure} /><span>Sensitive topics require human review</span></label>
                      {canConfigure ? <button className="aistudio-button aistudio-button-primary" type="submit">Save configuration</button> : null}
                    </form>
                  </StudioSection>

                  <StudioSection title="Production publication gate" description="This control is restricted to the Super-Admin fallback role and remains separate from ordinary configuration.">
                    <form action={setAccountProductionAction} className="aistudio-inline-form">
                      <input type="hidden" name="accountId" value={account.id} />
                      <input type="hidden" name="returnTo" value={returnTo} />
                      <input type="hidden" name="enabled" value={account.production_publish_enabled ? 'false' : 'true'} />
                      <StatusPill value={account.production_publish_enabled ? 'production on' : 'production off'} />
                      {canProduction ? (
                        <button className={account.production_publish_enabled ? 'aistudio-button aistudio-button-danger' : 'aistudio-button aistudio-button-good'} type="submit">
                          {account.production_publish_enabled ? 'Disable production' : 'Enable production'}
                        </button>
                      ) : <span className="aistudio-muted aistudio-small">Super-Admin required</span>}
                    </form>
                  </StudioSection>
                </div>
              </div>
            </>
          )
        }}
      </DataState>

      <div className="aistudio-grid">
        <div className="aistudio-span-6">
          <StudioSection title="Persona versions" description="System prompts are server-only and are not selected into this view.">
            <DataState result={detail.personas} emptyTitle="No personas" emptyBody="No persona versions exist for this account.">
              {(rows) => <div className="aistudio-list">{rows.slice(0, 5).map((row) => (
                <article className="aistudio-row-card" key={String(row.id)}>
                  <div className="aistudio-row-card-top"><strong>{String(row.name)}</strong><StatusPill value={String(row.status)} /></div>
                  <p className="aistudio-muted aistudio-small">Version {String(row.version)} · updated {formatEasternDateTime(String(row.updated_at))}</p>
                  <JsonDetails label="Voice and visual tokens" value={{ voice: row.voice, visual_tokens: row.visual_tokens, hard_rules: row.hard_rules }} />
                </article>
              ))}</div>}
            </DataState>
          </StudioSection>
        </div>
        <div className="aistudio-span-6">
          <StudioSection title="Schedules and budgets" description="All schedule display uses America/New_York.">
            <DataState result={detail.schedules} emptyTitle="No schedules" emptyBody="No schedules exist for this account.">
              {(rows) => <div className="aistudio-list">{rows.slice(0, 4).map((row) => (
                <article className="aistudio-row-card" key={String(row.id)}>
                  <div className="aistudio-row-card-top"><strong>{String(row.name)}</strong><StatusPill value={String(row.status)} /></div>
                  <p className="aistudio-muted aistudio-small">{String(row.timezone)} · cap {String(row.max_posts_per_day)}</p>
                  <JsonDetails label="Schedule definition" value={row.cadence} />
                </article>
              ))}</div>}
            </DataState>
            <DataState result={detail.budgets} emptyTitle="No account budgets" emptyBody="No active budget rows exist for this account.">
              {(rows) => <div className="aistudio-kv-list">{rows.map((row) => (
                <KeyValue key={row.id} label={`${row.period} budget`} value={`${formatUsd(numericAmount(row.limit_amount))} · hard stop ${row.hard_stop ? 'on' : 'off'}`} />
              ))}</div>}
            </DataState>
          </StudioSection>
        </div>
      </div>

      <StudioSection title="Recent account content" description="Latest drafts, approved rows and publication state for this account.">
        <DataState result={detail.queue} emptyTitle="No content" emptyBody="No editorial content rows exist for this account.">
          {(rows) => (
            <div className="aistudio-table-wrap"><table className="aistudio-table"><thead><tr><th>Title</th><th>Status</th><th>Kind</th><th>Publish time</th><th>Render</th></tr></thead><tbody>
              {rows.map((row) => <tr key={row.id}><td className="aistudio-title-cell"><strong>{row.title ?? 'Untitled'}</strong><span>{row.summary ?? row.body}</span></td><td><StatusPill value={row.status} /></td><td>{row.kind}</td><td>{formatEasternDateTime(row.publish_at)}</td><td>{row.render_state}</td></tr>)}
            </tbody></table></div>
          )}
        </DataState>
      </StudioSection>
    </main>
  )
}
