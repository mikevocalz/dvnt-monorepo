import { AccessNotice, DataState, JsonDetails, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { loadTemplates } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function TemplatesPage() {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const templates = await loadTemplates()
  return (
    <main>
      <StudioPageHeader eyebrow="Render system" title="Templates" description="Versioned template configuration selected by account. Database rows configure reviewed render components; they do not store executable interface code." />
      <DataState result={templates} emptyTitle="No templates" emptyBody="Template rows are absent even though the table is installed.">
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
