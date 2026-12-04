import Link from 'next/link'
import type { ReactNode } from 'react'
import { createIgdbDraftAction, retryEditorialJobAction, triggerIgdbSyncAction } from '@/app/(frontend)/ai-studio/actions'
import { DataState, JsonDetails, StatusPill } from '@/components/ai-studio/primitives'
import { IgdbGameCardPreview } from '@/components/ai-studio/igdb-game-card-preview'
import type {
  IgdbEdgeHealth,
  IgdbEditorialContentRow,
  IgdbEditorialJobRow,
  IgdbPublishLogRow,
} from '@/lib/ai-studio/igdb-data'
import {
  captionSeedForGame,
  IGDB_ATTRIBUTION_TEXT,
  IGDB_MEDIA_RIGHTS_TEXT,
  type IgdbGameDetail,
  type IgdbGameSummary,
  type IgdbRelease,
} from '@/lib/ai-studio/igdb'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import type { DataResult, EditorialAccount } from '@/lib/ai-studio/types'

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? ''
}

export function gamingSearchParams(params: Record<string, string | string[] | undefined>): {
  search: string
  selectedKey: string | null
  returnTo: string
} {
  const search = first(params.q).slice(0, 100)
  const selected = first(params.game).slice(0, 140)
  const query = new URLSearchParams()
  if (search) query.set('q', search)
  if (selected) query.set('game', selected)
  const suffix = query.toString()
  return {
    search,
    selectedKey: selected || null,
    returnTo: `/ai-studio/gaming${suffix ? `?${suffix}` : ''}`,
  }
}

function gameHref(game: IgdbGameSummary, search: string): string {
  const params = new URLSearchParams()
  if (search) params.set('q', search)
  params.set('game', game.key)
  return `/ai-studio/gaming?${params.toString()}`
}

function releaseLabel(game: IgdbGameSummary): string {
  return game.firstReleaseAt ? formatEasternDateTime(game.firstReleaseAt) : 'Release date unavailable'
}

export function GamingSearchForm({ search, selectedKey }: { search: string; selectedKey: string | null }) {
  return (
    <form method="get" className="aistudio-inline-form aistudio-search-form" role="search" aria-label="Search synchronized IGDB games">
      {selectedKey ? <input type="hidden" name="game" value={selectedKey} /> : null}
      <label className="aistudio-field aistudio-search-field">
        <span>Search synchronized games</span>
        <input type="search" name="q" defaultValue={search} maxLength={100} placeholder="Title, summary, storyline or slug" />
      </label>
      <button className="aistudio-button aistudio-button-primary" type="submit">Search</button>
      {search ? <Link className="aistudio-button" href="/ai-studio/gaming">Clear</Link> : null}
    </form>
  )
}

export function GamingCatalog({ result, search }: { result: DataResult<IgdbGameSummary[]>; search: string }) {
  return (
    <DataState result={result} emptyTitle="No synchronized games found" emptyBody="The IGDB game table was readable, but no rows matched this view. Run synchronization only after the backend function is deployed and configured.">
      {(games) => (
        <div className="aistudio-game-grid">
          {games.map((game) => (
            <article className="aistudio-game-card" key={game.key}>
              {game.coverUrl ? (
                <img src={game.coverUrl} alt={`${game.name} cover artwork`} loading="lazy" />
              ) : (
                <div className="aistudio-game-no-media" aria-label="No synchronized cover artwork">No synchronized cover</div>
              )}
              <div className="aistudio-game-body">
                <div className="aistudio-row-card-top">
                  <div>
                    <h2>{game.name}</h2>
                    <p className="aistudio-muted aistudio-small">{releaseLabel(game)}</p>
                  </div>
                  {game.rating != null ? <StatusPill value={`${Math.round(game.rating)} rating`} /> : null}
                </div>
                {game.summary ? <p className="aistudio-small">{game.summary.slice(0, 280)}{game.summary.length > 280 ? '…' : ''}</p> : null}
                <div className="aistudio-inline-form">
                  {game.genres.slice(0, 3).map((genre) => <StatusPill key={genre} value={genre} />)}
                  {game.platforms.slice(0, 2).map((platform) => <StatusPill key={platform} value={platform} />)}
                </div>
                <div className="aistudio-inline-form">
                  <Link className="aistudio-button" href={gameHref(game, search)}>Inspect metadata</Link>
                  {game.url ? <a className="aistudio-link" href={game.url} target="_blank" rel="noreferrer">View on IGDB.com</a> : null}
                </div>
                <p className="aistudio-muted aistudio-small">{IGDB_ATTRIBUTION_TEXT}</p>
              </div>
            </article>
          ))}
        </div>
      )}
    </DataState>
  )
}

function DetailFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="aistudio-kv">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function MediaPicker({ media }: { media: IgdbGameDetail['media'] }) {
  if (media.length === 0) {
    return <p className="aistudio-muted">No synchronized cover, screenshot or artwork rows are available for this game.</p>
  }
  return (
    <div className="aistudio-media-grid" role="group" aria-label="Select IGDB artwork for editorial handoff">
      {media.map((asset) => (
        <label className="aistudio-media-card aistudio-media-choice" key={asset.key}>
          <img src={asset.url} alt={`${asset.kind} artwork for selected game`} loading="lazy" />
          <span className="aistudio-media-body">
            <span className="aistudio-check">
              <input type="checkbox" name="mediaKeys" value={asset.key} defaultChecked={asset.kind === 'cover'} />
              <span>Select {asset.kind}</span>
            </span>
            <small className="aistudio-muted">{asset.width ?? 'unknown'} × {asset.height ?? 'unknown'} pixels</small>
          </span>
        </label>
      ))}
    </div>
  )
}

export function GamingDetail({
  result,
  accounts,
  returnTo,
  canReview,
}: {
  result: DataResult<IgdbGameDetail> | null
  accounts: DataResult<EditorialAccount[]>
  returnTo: string
  canReview: boolean
}) {
  if (!result) return null
  return (
    <section className="aistudio-section" aria-labelledby="igdb-detail-title">
      <div className="aistudio-section-heading">
        <div>
          <h2 id="igdb-detail-title">Metadata preview and draft handoff</h2>
          <p>Review synchronized metadata, choose artwork references and create a draft in the existing editorial review pipeline. Approval, rendering and publication remain unchanged.</p>
        </div>
      </div>
      <DataState result={result} emptyTitle="Game not found" emptyBody="The selected synchronized game key did not match a row. The row may have been removed or the link may be stale.">
        {(game) => (
          <div className="aistudio-game-detail">
            <div className="aistudio-game-detail-main">
              {game.coverUrl ? <img className="aistudio-game-hero" src={game.coverUrl} alt={`${game.name} cover artwork`} /> : null}
              <div>
                <h3>{game.name}</h3>
                <p className="aistudio-muted">{game.summary ?? 'No summary is synchronized for this game.'}</p>
                {game.storyline ? (
                  <details className="aistudio-json">
                    <summary>Read storyline metadata</summary>
                    <pre>{game.storyline}</pre>
                  </details>
                ) : null}
                <p className="aistudio-muted aistudio-small">
                  {IGDB_ATTRIBUTION_TEXT}
                  {game.url ? <> · <a className="aistudio-link" href={game.url} target="_blank" rel="noreferrer">View on IGDB.com</a></> : null}
                </p>
              </div>
              <dl className="aistudio-kv-list">
                <DetailFact label="IGDB id">{game.igdbId ?? 'Unavailable'}</DetailFact>
                <DetailFact label="Release">{releaseLabel(game)}</DetailFact>
                <DetailFact label="Rating">{game.rating == null ? 'Unavailable' : `${game.rating.toFixed(1)} from ${game.ratingCount ?? 0} ratings`}</DetailFact>
                <DetailFact label="Last synchronized">{game.lastSyncedAt ? formatEasternDateTime(game.lastSyncedAt) : 'Unavailable'}</DetailFact>
                <DetailFact label="Genres">{game.genres.length > 0 ? game.genres.join(', ') : 'Unavailable'}</DetailFact>
                <DetailFact label="Platforms">{game.platforms.length > 0 ? game.platforms.join(', ') : 'Unavailable'}</DetailFact>
              </dl>
              <IgdbGameCardPreview game={game} />
              {game.releases.length > 0 ? (
                <div className="aistudio-table-wrap">
                  <table className="aistudio-table">
                    <thead><tr><th>Release</th><th>Platform</th><th>Label</th></tr></thead>
                    <tbody>
                      {game.releases.slice(0, 8).map((release) => (
                        <tr key={release.key}>
                          <td>{release.releaseAt ? formatEasternDateTime(release.releaseAt) : 'Unavailable'}</td>
                          <td>{release.platformName ?? release.platformId ?? 'All or unknown platforms'}</td>
                          <td>{release.human ?? 'Unavailable'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>

            <div className="aistudio-game-draft-panel">
              <h3>Editorial caption draft</h3>
              <p className="aistudio-muted aistudio-small">{IGDB_MEDIA_RIGHTS_TEXT}</p>
              {accounts.status === 'ok' ? (
                <form action={createIgdbDraftAction} className="aistudio-form">
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <input type="hidden" name="gameKey" value={game.key} />
                  <div className="aistudio-form-grid">
                    <label className="aistudio-field"><span>Editorial account</span>
                      <select name="accountId" required disabled={!canReview}>
                        {accounts.data.map((account) => <option key={account.id} value={account.id}>{account.display_name}</option>)}
                      </select>
                    </label>
                    <label className="aistudio-field"><span>Publish time in Eastern time</span>
                      <input name="publishAtLocal" type="datetime-local" disabled={!canReview} aria-describedby="igdb-publish-help" />
                      <small id="igdb-publish-help" className="aistudio-muted">Optional. Scheduling is stored on the draft and uses the existing publication jobs after approval.</small>
                    </label>
                  </div>
                  <label className="aistudio-field"><span>Title</span>
                    <input name="title" required maxLength={180} defaultValue={game.name} disabled={!canReview} />
                  </label>
                  <label className="aistudio-field"><span>Summary</span>
                    <input name="summary" maxLength={500} defaultValue={captionSeedForGame(game).slice(0, 500)} disabled={!canReview} />
                  </label>
                  <label className="aistudio-field"><span>Caption</span>
                    <textarea name="caption" required minLength={12} maxLength={6000} defaultValue={captionSeedForGame(game)} disabled={!canReview} />
                  </label>
                  <MediaPicker media={game.media} />
                  <label className="aistudio-check">
                    <input type="checkbox" name="mediaRightsConfirmed" disabled={!canReview} />
                    <span>I confirm the selected artwork may be displayed for this editorial use, subject to third-party intellectual property rights.</span>
                  </label>
                  <label className="aistudio-check"><input type="checkbox" name="sensitive" disabled={!canReview} /><span>Mark as sensitive for human review</span></label>
                  {canReview ? (
                    <button className="aistudio-button aistudio-button-primary" type="submit">Create IGDB draft for review</button>
                  ) : (
                    <p className="aistudio-muted">Your role can inspect gaming metadata but cannot create drafts.</p>
                  )}
                </form>
              ) : accounts.status === 'unavailable' ? (
                <section className="aistudio-empty" aria-live="polite"><h2>Accounts unavailable</h2><p>{accounts.reason}. No substitute account is shown.</p></section>
              ) : (
                <section className="aistudio-empty" aria-live="polite"><h2>No editorial accounts</h2><p>An existing editorial account is required. This surface does not create or select a separate account automatically.</p></section>
              )}
            </div>
          </div>
        )}
      </DataState>
    </section>
  )
}

export function UpcomingReleases({ result }: { result: DataResult<IgdbRelease[]> }) {
  return (
    <section className="aistudio-section" aria-labelledby="igdb-upcoming-title">
      <div className="aistudio-section-heading">
        <div>
          <h2 id="igdb-upcoming-title">Upcoming release discovery</h2>
          <p>Future synchronized release rows for approximately the next eighteen months. Dates remain upstream metadata until editorial review.</p>
        </div>
      </div>
      <DataState result={result} emptyTitle="No upcoming releases" emptyBody="No future release rows were found in the synchronized data available to this surface.">
        {(releases) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead><tr><th>Game</th><th>Release</th><th>Platform</th><th>Source label</th></tr></thead>
              <tbody>
                {releases.map((release) => (
                  <tr key={`${release.key}:${release.platformId ?? 'all'}`}>
                    <td>{release.gameName ?? 'Unlinked game'}</td>
                    <td>{release.releaseAt ? formatEasternDateTime(release.releaseAt) : 'Unavailable'}</td>
                    <td>{release.platformName ?? release.platformId ?? 'All or unknown platforms'}</td>
                    <td>{release.human ?? 'Unavailable'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataState>
    </section>
  )
}

function operationalText(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return 'Unavailable'
}

function OperationalRows({
  title,
  description,
  result,
  kind,
}: {
  title: string
  description: string
  result: DataResult<Array<Record<string, unknown>>>
  kind: 'state' | 'runs'
}) {
  return (
    <section className="aistudio-section" aria-labelledby={`igdb-${kind}-title`}>
      <div className="aistudio-section-heading"><div><h2 id={`igdb-${kind}-title`}>{title}</h2><p>{description}</p></div></div>
      <DataState result={result} emptyTitle={`No ${kind === 'state' ? 'sync state' : 'sync runs'}`} emptyBody="The table is installed but has not recorded rows yet. This page does not infer that synchronization has run.">
        {(rows) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead>
                {kind === 'state' ? (
                  <tr><th>Endpoint</th><th>Status</th><th>Last synced</th><th>Failures</th><th>Details</th></tr>
                ) : (
                  <tr><th>Action</th><th>Status</th><th>Started</th><th>Rows</th><th>Details</th></tr>
                )}
              </thead>
              <tbody>
                {rows.map((row, index) => kind === 'state' ? (
                  <tr key={String(row.endpoint ?? row.id ?? index)}>
                    <td>{operationalText(row, ['endpoint', 'key'])}</td>
                    <td><StatusPill value={operationalText(row, ['status'])} /></td>
                    <td>{formatEasternDateTime(typeof row.last_synced_at === 'string' ? row.last_synced_at : null)}</td>
                    <td>{operationalText(row, ['consecutive_failures'])}</td>
                    <td><JsonDetails label="Inspect state" value={row} /></td>
                  </tr>
                ) : (
                  <tr key={String(row.id ?? index)}>
                    <td>{operationalText(row, ['action', 'endpoint'])}</td>
                    <td><StatusPill value={operationalText(row, ['status'])} /></td>
                    <td>{formatEasternDateTime(typeof row.started_at === 'string' ? row.started_at : null)}</td>
                    <td>{operationalText(row, ['rows_upserted', 'rows_fetched'])}</td>
                    <td><JsonDetails label="Inspect run" value={row} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataState>
    </section>
  )
}

export function SyncHealth({
  syncState,
  syncRuns,
  edgeHealth,
  canConfigure,
  endpointConfigured,
  returnTo,
}: {
  syncState: DataResult<Array<Record<string, unknown>>>
  syncRuns: DataResult<Array<Record<string, unknown>>>
  edgeHealth: DataResult<IgdbEdgeHealth>
  canConfigure: boolean
  endpointConfigured: boolean
  returnTo: string
}) {
  return (
    <>
      <section className="aistudio-section" aria-labelledby="igdb-sync-controls">
        <div className="aistudio-section-heading">
          <div>
            <h2 id="igdb-sync-controls">API and synchronization health</h2>
            <p>Triggering uses only server-side Supabase function configuration. Twitch credentials and service keys are never rendered or sent to the browser.</p>
          </div>
          <form action={triggerIgdbSyncAction} className="aistudio-inline-form">
            <input type="hidden" name="returnTo" value={returnTo} />
            <label className="aistudio-field"><span>Sync mode</span>
              <select name="mode" disabled={!canConfigure || !endpointConfigured}>
                <option value="priority">Editorial priority</option>
                <option value="incremental">Incremental catalog</option>
                <option value="full">Full catalog page</option>
              </select>
            </label>
            <button className="aistudio-button" type="submit" disabled={!canConfigure || !endpointConfigured}>Request sync</button>
          </form>
        </div>
        {edgeHealth.status === 'ok' ? (
          <div className="aistudio-inline-form" aria-label="IGDB edge function health">
            <StatusPill value={edgeHealth.data.status} />
            <StatusPill value={edgeHealth.data.igdbConfigured ? 'IGDB credentials configured' : 'IGDB credentials missing'} />
            <StatusPill value={`${edgeHealth.data.supportedEndpointCount} endpoints`} />
            <StatusPill value={edgeHealth.data.dataDumpsEnabled ? 'data dumps enabled' : 'data dumps disabled'} />
          </div>
        ) : (
          <p className="aistudio-muted">{edgeHealth.status === 'unavailable' ? edgeHealth.reason : 'No health response was returned'}. API health is unavailable and is not inferred.</p>
        )}
        {!endpointConfigured ? (
          <p className="aistudio-muted">The web server does not have both Supabase function URL and service credential configuration. Sync cannot be requested from this deployment until those server environment values are configured.</p>
        ) : null}
      </section>
      <OperationalRows title="Synchronization status" description="Current cursor and endpoint health rows. Failed state remains visible for operator recovery." result={syncState} kind="state" />
      <OperationalRows title="Synchronization runs" description="Recent operational audit rows from the igdb-sync backend. Acceptance of a manual request does not mean synchronization completed." result={syncRuns} kind="runs" />
    </>
  )
}

export function GamingAutomation({
  content,
  jobs,
  canConfigure,
  returnTo,
}: {
  content: DataResult<IgdbEditorialContentRow[]>
  jobs: DataResult<IgdbEditorialJobRow[]>
  canConfigure: boolean
  returnTo: string
}) {
  return (
    <section className="aistudio-section" aria-labelledby="igdb-automation-title">
      <div className="aistudio-section-heading">
        <div>
          <h2 id="igdb-automation-title">Review and automation visibility</h2>
          <p>IGDB drafts use the same queue, approval, render and publish jobs as other editorial content. Full operational views remain in Queue and Calendar.</p>
        </div>
        <div className="aistudio-actions">
          <Link className="aistudio-button" href="/ai-studio/queue">Open queue</Link>
          <Link className="aistudio-button" href="/ai-studio/calendar">Open calendar</Link>
        </div>
      </div>
      <h3>IGDB editorial drafts</h3>
      <DataState result={content} emptyTitle="No IGDB drafts" emptyBody="No editorial content rows currently carry IGDB metadata.">
        {(rows) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead><tr><th>Draft</th><th>Account</th><th>Status</th><th>Scheduled</th><th>Post</th></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="aistudio-title-cell"><strong>{row.title ?? 'Untitled draft'}</strong><span>IGDB game {row.igdb_game_id ?? 'unknown'}</span></td>
                    <td>{row.account_name}</td>
                    <td><StatusPill value={row.status} /></td>
                    <td>{formatEasternDateTime(row.publish_at)}</td>
                    <td>{row.published_post_id ?? 'Not published'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataState>
      <h3>IGDB jobs and recovery</h3>
      <DataState result={jobs} emptyTitle="No IGDB jobs" emptyBody="No worker jobs are linked to IGDB editorial drafts yet. Jobs appear here after the existing approval and chaining pipeline creates them.">
        {(rows) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead><tr><th>Job</th><th>Status</th><th>Schedule</th><th>Attempts</th><th>Recovery</th></tr></thead>
              <tbody>
                {rows.map((job) => (
                  <tr key={job.id}>
                    <td className="aistudio-title-cell"><strong>{job.content_title ?? job.job_type.replaceAll('_', ' ')}</strong><span>{job.account_name} · {job.job_type.replaceAll('_', ' ')}{job.last_error_message ? ` · ${job.last_error_message}` : ''}</span></td>
                    <td><StatusPill value={job.status} /></td>
                    <td>{formatEasternDateTime(job.publish_at)}</td>
                    <td>{job.attempts}/{job.max_attempts}</td>
                    <td>
                      {['failed', 'dead'].includes(job.status) ? (
                        canConfigure ? (
                          <form action={retryEditorialJobAction} className="aistudio-inline-form">
                            <input type="hidden" name="returnTo" value={returnTo} />
                            <input type="hidden" name="jobId" value={job.id} />
                            <button className="aistudio-button" type="submit">Retry job</button>
                          </form>
                        ) : <span className="aistudio-muted aistudio-small">Configure access required</span>
                      ) : (
                        <Link className="aistudio-link" href="/ai-studio/calendar">Inspect calendar</Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataState>
    </section>
  )
}

export function PublishingHistory({ result }: { result: DataResult<IgdbPublishLogRow[]> }) {
  return (
    <section className="aistudio-section" aria-labelledby="igdb-publish-history">
      <div className="aistudio-section-heading">
        <div>
          <h2 id="igdb-publish-history">Publishing history</h2>
          <p>Publication attempts recorded by the existing editorial publish logs for content carrying IGDB metadata.</p>
        </div>
      </div>
      <DataState result={result} emptyTitle="No publishing history" emptyBody="No publish log rows are linked to IGDB editorial drafts yet.">
        {(rows) => (
          <div className="aistudio-table-wrap">
            <table className="aistudio-table">
              <thead><tr><th>Content</th><th>Status</th><th>Target</th><th>Post</th><th>Time</th></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="aistudio-title-cell"><strong>{row.title ?? 'Unknown content'}</strong><span>{row.account_name ?? 'Unknown account'}{row.error ? ` · ${row.error}` : ''}</span></td>
                    <td><StatusPill value={row.status} /></td>
                    <td>{row.target}</td>
                    <td>{row.post_id ?? 'None'}</td>
                    <td>{formatEasternDateTime(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataState>
    </section>
  )
}
