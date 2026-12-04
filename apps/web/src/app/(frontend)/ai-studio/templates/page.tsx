import Link from 'next/link'
import { Bookmark, Heart, MessageCircle, Send } from 'lucide-react'
import { AccessNotice, DataState, JsonDetails, StatusPill, StudioPageHeader, StudioSection } from '@/components/ai-studio/primitives'
import { loadTemplates } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'
import { cosmicSignPreviewInputs, editorialTemplatePreviewInputs } from '@/lib/editorial/preview-fixtures'
import { editorialTemplatePreviewImagePath, type EditorialPreviewInput } from '@/lib/editorial/preview-render'
import { FORMAT_DIMENSIONS } from '@/components/editorial/templates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function initialsFor(displayName: string): string {
  return displayName
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

function FeedChrome({ likes, comments }: { likes: number; comments: number }) {
  return (
    <div className="editorial-feed-overlay" aria-hidden="true">
      <div className="editorial-feed-actions">
        <span className="editorial-feed-action"><Heart fill="none" /> {likes}</span>
        <span className="editorial-feed-action"><MessageCircle /> {comments}</span>
        <span className="editorial-feed-action"><Send /></span>
      </div>
      <span className="editorial-feed-action"><Bookmark /></span>
    </div>
  )
}

function EditorialPreviewCard({ preview, index, artwork }: { preview: EditorialPreviewInput; index: number; artwork: boolean }) {
  const likes = 37 + index * 19
  const comments = 3 + index * 2
  const caption = preview.caption ?? preview.summary
  return (
    <article className="editorial-preview-card">
      <div className="editorial-feed-frame">
        <img src={editorialTemplatePreviewImagePath(preview.account.handle, 'feed', undefined, artwork)} alt={preview.altText} width={FORMAT_DIMENSIONS.feed.width} height={FORMAT_DIMENSIONS.feed.height} />
        <FeedChrome likes={likes} comments={comments} />
      </div>
      <div className="editorial-preview-body">
        <div className="editorial-preview-title-row">
          <div>
            <h3>{preview.account.displayName}</h3>
            <p className="aistudio-muted aistudio-small">@{preview.account.username} · {preview.kicker}</p>
          </div>
          <div className="editorial-story-preview" title="Story format render">
            <img src={editorialTemplatePreviewImagePath(preview.account.handle, 'story', undefined, artwork)} alt={`${preview.altText} Story format.`} width={FORMAT_DIMENSIONS.story.width} height={FORMAT_DIMENSIONS.story.height} />
          </div>
        </div>
        <p className="aistudio-muted aistudio-small">{preview.headline}</p>
        <details className="editorial-detail-disclosure">
          <summary>Open detail treatment</summary>
          <div className="editorial-detail-mock">
            <header className="editorial-detail-header">
              <span className="editorial-detail-avatar">{initialsFor(preview.account.displayName)}</span>
              <div>
                <strong>@{preview.account.username}</strong>
                <span>2h · fixture preview</span>
              </div>
            </header>
            <div className="editorial-detail-media">
              <img src={editorialTemplatePreviewImagePath(preview.account.handle, 'feed', undefined, artwork)} alt={preview.altText} width={FORMAT_DIMENSIONS.feed.width} height={FORMAT_DIMENSIONS.feed.height} />
            </div>
            <div className="editorial-detail-actions" aria-hidden="true">
              <span className="editorial-feed-action"><Heart /> {likes}</span>
              <span className="editorial-feed-action"><MessageCircle /> {comments}</span>
              <span className="editorial-feed-action"><Send /></span>
              <span className="editorial-feed-action"><Bookmark /></span>
            </div>
            <p className="editorial-detail-caption"><strong>@{preview.account.username}</strong> {caption}</p>
          </div>
        </details>
      </div>
    </article>
  )
}

function CosmicSignPreviewCard({ preview, artwork }: { preview: (typeof cosmicSignPreviewInputs)[number]; artwork: boolean }) {
  return (
    <article className="editorial-preview-card editorial-cosmic-sign-card">
      <div className="editorial-feed-frame">
        <img src={editorialTemplatePreviewImagePath('@dvntcosmic', 'feed', preview.sign, artwork)} alt={preview.altText} width={FORMAT_DIMENSIONS.feed.width} height={FORMAT_DIMENSIONS.feed.height} />
      </div>
      <div className="editorial-preview-body">
        <h3>{preview.kicker}</h3>
        <p className="aistudio-muted aistudio-small">{preview.headline}</p>
      </div>
    </article>
  )
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>

export default async function TemplatesPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const artwork = params.artwork === 'openai'
  const templates = await loadTemplates()
  const previews = editorialTemplatePreviewInputs
  return (
    <main>
      <StudioPageHeader eyebrow="Render system" title="Templates" description="Visual review for the code-defined editorial render templates, plus the database rows that configure reviewed render versions. Fixture renders never create posts, jobs, uploads, database rows, or media assets." />
      <StudioSection title="Feed and detail treatment" description="These are the actual Satori templates rendered through the same SVG-to-WebP pipeline used by render jobs. Copy and engagement counts are fixtures so no production content is created.">
        <p className="aistudio-muted aistudio-small">
          {artwork
            ? 'OpenAI artwork is enabled for this local preview. Cached artwork is reused when the prompt, model, size, and quality match.'
            : 'OpenAI artwork is off. Enable it explicitly for this local preview; uncached renders can incur paid image generation cost.'}
          {' '}
          <Link className="aistudio-link" href={artwork ? '/ai-studio/templates' : '/ai-studio/templates?artwork=openai'}>
            {artwork ? 'Turn artwork off' : 'Enable OpenAI artwork preview'}
          </Link>
        </p>
        <div className="aistudio-template-preview-grid">
          {previews.map((preview, index) => <EditorialPreviewCard key={preview.account.handle} preview={preview} index={index} artwork={artwork} />)}
        </div>
      </StudioSection>

      <StudioSection title="Cosmic zodiac artwork preview" description="Twelve sign-specific feed renders using the same Cosmic template. With OpenAI artwork enabled, each sign uses its cached sign-specific generated image; uncached generation remains explicit and opt-in.">
        <div className="aistudio-template-preview-grid editorial-cosmic-sign-grid">
          {cosmicSignPreviewInputs.map((preview) => <CosmicSignPreviewCard key={preview.sign} preview={preview} artwork={artwork} />)}
        </div>
      </StudioSection>
      <DataState result={templates} emptyTitle="No database template rows" emptyBody="Template rows are absent even though the code-defined render templates are available above.">
        {(rows) => (
          <div className="aistudio-grid">
            {rows.map((template) => (
              <article className="aistudio-card aistudio-span-4" key={template.id}>
                <div className="aistudio-card-header">
                  <div><h2>{template.name}</h2><p className="aistudio-muted aistudio-small">{template.account_name} · {template.key}</p></div>
                  <StatusPill value={template.status} />
                </div>
                <dl className="aistudio-kv-list">
                  <div className="aistudio-kv"><dt>Kind</dt><dd>{template.kind}</dd></div>
                  <div className="aistudio-kv"><dt>Version</dt><dd>{template.version}</dd></div>
                  <div className="aistudio-kv"><dt>Updated</dt><dd>{formatEasternDateTime(template.updated_at)}</dd></div>
                </dl>
                <JsonDetails label="Template configuration" value={template.template} />
              </article>
            ))}
          </div>
        )}
      </DataState>
    </main>
  )
}
