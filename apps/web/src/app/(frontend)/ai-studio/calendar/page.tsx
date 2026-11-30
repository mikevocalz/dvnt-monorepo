import { AccessNotice, DataState, StatusPill, StudioPageHeader } from '@/components/ai-studio/primitives'
import { loadCalendar } from '@/lib/ai-studio/data'
import { easternDayKey, formatEasternDateTime, formatEasternDay } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function CalendarPage() {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const jobs = await loadCalendar()
  return (
    <main>
      <StudioPageHeader eyebrow="Publication plan" title="Calendar" description="Fourteen days of scheduled editorial jobs in America/New_York. Failed and expired jobs remain visible so missed publication windows are not hidden." />
      <DataState result={jobs} emptyTitle="No scheduled jobs" emptyBody="No editorial jobs fall inside the visible calendar window.">
        {(rows) => {
          const groups = new Map<string, typeof rows>()
          for (const row of rows) {
            const key = easternDayKey(row.publish_at)
            groups.set(key, [...(groups.get(key) ?? []), row])
          }
          return (
            <div>
              {[...groups.entries()].map(([key, dayRows]) => (
                <section className="aistudio-section" key={key} aria-labelledby={`day-${key}`}>
                  <div className="aistudio-section-heading"><h2 id={`day-${key}`}>{formatEasternDay(dayRows[0].publish_at)}</h2><p>{dayRows.length} scheduled job{dayRows.length === 1 ? '' : 's'}</p></div>
                  <div className="aistudio-calendar-day">
                    {dayRows.map((job) => (
                      <article className="aistudio-calendar-event" key={job.id}>
                        <time dateTime={String(job.publish_at)}>{formatEasternDateTime(job.publish_at)}</time>
                        <div>
                          <strong>{job.content_title ?? job.job_type.replaceAll('_', ' ')}</strong>
                          <p className="aistudio-muted aistudio-small">{job.account_name} · attempt {job.attempts}/{job.max_attempts}{job.last_error_message ? ` · ${job.last_error_message}` : ''}</p>
                        </div>
                        <StatusPill value={job.status} />
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )
        }}
      </DataState>
    </main>
  )
}
