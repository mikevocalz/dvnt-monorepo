import Link from 'next/link'
import type { ReactNode } from 'react'
import type { AccessResult, DataResult } from '@/lib/ai-studio/types'

export function StudioPageHeader(props: {
  eyebrow: string
  title: string
  description: string
  actions?: ReactNode
}) {
  return (
    <header className="aistudio-page-header">
      <div>
        <p className="aistudio-eyebrow">{props.eyebrow}</p>
        <h1>{props.title}</h1>
        <p className="aistudio-description">{props.description}</p>
      </div>
      {props.actions ? <div className="aistudio-actions">{props.actions}</div> : null}
    </header>
  )
}

export function AccessNotice({ access }: { access: Extract<AccessResult, { ok: false }> }) {
  const unauthenticated = access.status === 401
  return (
    <main className="aistudio-access" aria-labelledby="studio-access-title">
      <p className="aistudio-eyebrow">AI Studio</p>
      <h1 id="studio-access-title">{unauthenticated ? 'Sign in required' : 'Staff access required'}</h1>
      <p>
        {unauthenticated
          ? 'Use your DVNT staff account to open the editorial studio.'
          : 'Your account is signed in, but it does not have a staff role for this surface.'}
      </p>
      {unauthenticated ? (
        <Link className="aistudio-button aistudio-button-primary" href="/auth/login?returnTo=/ai-studio">
          Sign in
        </Link>
      ) : null}
    </main>
  )
}

export function NoticeBanner({ notice, error }: { notice?: string; error?: string }) {
  if (!notice && !error) return null
  return (
    <div className={error ? 'aistudio-notice aistudio-notice-error' : 'aistudio-notice'} role="status">
      {error ?? notice}
    </div>
  )
}

export function MetricCard(props: {
  label: string
  value: ReactNode
  detail?: ReactNode
  tone?: 'default' | 'good' | 'warn' | 'bad'
}) {
  return (
    <section className={`aistudio-metric aistudio-tone-${props.tone ?? 'default'}`}>
      <span>{props.label}</span>
      <strong>{props.value}</strong>
      {props.detail ? <small>{props.detail}</small> : null}
    </section>
  )
}

export function StatusPill({ value }: { value: string | boolean | null | undefined }) {
  const text = typeof value === 'boolean' ? (value ? 'on' : 'off') : value == null ? 'unknown' : String(value)
  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  return <span className={`aistudio-pill aistudio-pill-${normalized}`}>{text.replaceAll('_', ' ')}</span>
}

export function DataState<T>(props: {
  result: DataResult<T>
  children: (data: T) => ReactNode
  emptyTitle: string
  emptyBody: string
}) {
  if (props.result.status === 'unavailable') {
    return (
      <section className="aistudio-empty" aria-live="polite">
        <h2>Data unavailable</h2>
        <p>{props.result.reason}. No substitute rows are shown.</p>
      </section>
    )
  }
  if (props.result.status === 'empty') {
    return (
      <section className="aistudio-empty" aria-live="polite">
        <h2>{props.emptyTitle}</h2>
        <p>{props.emptyBody}</p>
      </section>
    )
  }
  return <>{props.children(props.result.data)}</>
}

export function StudioSection(props: {
  title: string
  description?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`aistudio-section ${props.className ?? ''}`}>
      <div className="aistudio-section-heading">
        <h2>{props.title}</h2>
        {props.description ? <p>{props.description}</p> : null}
      </div>
      {props.children}
    </section>
  )
}

export function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="aistudio-kv">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

export function JsonDetails({ label, value }: { label: string; value: unknown }) {
  return (
    <details className="aistudio-json">
      <summary>{label}</summary>
      <pre>{JSON.stringify(value ?? {}, null, 2)}</pre>
    </details>
  )
}
