import { AccessNotice, DataState, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { loadMedia } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : null
  } catch {
    return null
  }
}

export default async function MediaPage() {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const media = await loadMedia()
  return (
    <main>
      <StudioPageHeader eyebrow="Rights checked assets" title="Media" description="Licensed source media and rendered assets with attribution, dimensions, usage state and provenance links." />
      <DataState result={media} emptyTitle="No media assets" emptyBody="No media rows have been ingested or rendered yet.">
        {(rows) => (
          <div className="aistudio-media-grid">
            {rows.map((asset) => {
              const imageUrl = safeHttpUrl(asset.thumbnail_url ?? asset.url)
              const sourceUrl = safeHttpUrl(asset.url)
              return (
                <article className="aistudio-media-card" key={asset.id}>
                  {imageUrl ? <img src={imageUrl} alt={asset.attribution ?? `${asset.kind} asset for ${asset.account_name}`} loading="lazy" /> : null}
                  <div className="aistudio-media-body">
                    <div className="aistudio-row-card-top"><strong>{asset.kind}</strong><StatusPill value={asset.status} /></div>
                    <p className="aistudio-muted aistudio-small">{asset.account_name} · {asset.width ?? '?'}×{asset.height ?? '?'} · {formatEasternDateTime(asset.created_at)}</p>
                    <p className="aistudio-small">{asset.attribution ?? 'No attribution text recorded'}</p>
                    <p className="aistudio-muted aistudio-small">Licence: {asset.licence ?? 'not recorded'}</p>
                    {sourceUrl ? <a className="aistudio-link" href={sourceUrl} rel="noreferrer" target="_blank">Open asset</a> : <span className="aistudio-muted aistudio-small">Asset URL is not a web URL</span>}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </DataState>
    </main>
  )
}
