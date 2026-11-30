import 'server-only'

import { rowsResult, unavailableResult } from './budget.ts'
import { envKeyPresent, redactErrorMessage, redactSensitiveValue } from './redaction.ts'
import { studioDatabaseConfigured, studioQuery, studioTableExists } from './server.ts'
import type {
  CountByAccount,
  DataResult,
  EditorialAccount,
  EditorialAuditRow,
  EditorialBudgetLimit,
  EditorialContent,
  EditorialJob,
  EditorialMediaAsset,
  EditorialSource,
  EditorialSystemSettings,
  EditorialTemplate,
} from './types.ts'


function redactAccountRow(row: EditorialAccount): EditorialAccount {
  return {
    ...row,
    cadence: redactSensitiveValue(row.cadence) as Record<string, unknown>,
    metadata: redactSensitiveValue(row.metadata) as Record<string, unknown>,
  }
}

function redactJobRow<T extends EditorialJob>(row: T): T {
  return {
    ...row,
    last_error_message: row.last_error_message ? redactErrorMessage(row.last_error_message) : row.last_error_message,
  }
}

async function tableRows<T>(
  table: string,
  sql: string,
  params: readonly unknown[] = [],
): Promise<DataResult<T[]>> {
  if (!studioDatabaseConfigured()) {
    return unavailableResult('APP_DATABASE_URL is not configured')
  }
  if (!(await studioTableExists(table))) {
    return unavailableResult(`public.${table} is not installed`)
  }
  try {
    return rowsResult(await studioQuery<T>(sql, params))
  } catch {
    return unavailableResult(`public.${table} query failed`)
  }
}

async function optionalRows<T>(
  table: string,
  sql: string,
  params: readonly unknown[] = [],
): Promise<DataResult<T[]>> {
  return tableRows<T>(table, sql, params)
}

export async function loadAccounts(): Promise<DataResult<EditorialAccount[]>> {
  const result = await tableRows<EditorialAccount>(
    'editorial_accounts',
    `select id, user_id, handle, slug, display_name, status, production_publish_enabled,
            timezone, approval_mode, cadence, max_posts_per_day, auto_publish,
            sensitive_topics_require_review, disclosure_text, metadata, created_at, updated_at
       from public.editorial_accounts
      order by slug asc`,
  )
  return result.status === 'ok' ? { status: 'ok', data: result.data.map(redactAccountRow) } : result
}

export async function loadAccount(id: string): Promise<DataResult<EditorialAccount[]>> {
  const result = await tableRows<EditorialAccount>(
    'editorial_accounts',
    `select id, user_id, handle, slug, display_name, status, production_publish_enabled,
            timezone, approval_mode, cadence, max_posts_per_day, auto_publish,
            sensitive_topics_require_review, disclosure_text, metadata, created_at, updated_at
       from public.editorial_accounts
      where id = $1
      limit 1`,
    [id],
  )
  return result.status === 'ok' ? { status: 'ok', data: result.data.map(redactAccountRow) } : result
}

function countMap(result: DataResult<CountByAccount[]>): Map<string, number> {
  const map = new Map<string, number>()
  if (result.status === 'ok') {
    for (const row of result.data) map.set(row.account_id, Number(row.count))
  }
  return map
}

export type DashboardData = {
  accounts: DataResult<EditorialAccount[]>
  todayCounts: DataResult<CountByAccount[]>
  reviewCounts: DataResult<CountByAccount[]>
  failureCounts: DataResult<CountByAccount[]>
  usageByAccount: DataResult<Array<{ account_id: string; spend: number | string }>>
  budgets: DataResult<EditorialBudgetLimit[]>
  sources: DataResult<EditorialSource[]>
  settings: DataResult<EditorialSystemSettings[]>
}

export async function loadDashboard(): Promise<DashboardData> {
  const [accounts, todayCounts, reviewCounts, failureCounts, usageByAccount, budgets, sources, settings] = await Promise.all([
    loadAccounts(),
    optionalRows<CountByAccount>(
      'editorial_content',
      `select account_id, count(*)::integer as count
         from public.editorial_content
        where editorial_date = (now() at time zone 'America/New_York')::date
        group by account_id`,
    ),
    optionalRows<CountByAccount>(
      'editorial_content',
      `select account_id, count(*)::integer as count
         from public.editorial_content
        where status in ('draft', 'review')
        group by account_id`,
    ),
    optionalRows<CountByAccount>(
      'editorial_jobs',
      `select account_id, count(*)::integer as count
         from public.editorial_jobs
        where status in ('failed', 'dead')
          and updated_at > now() - interval '24 hours'
        group by account_id`,
    ),
    optionalRows<{ account_id: string; spend: number | string }>(
      'editorial_ai_usage',
      `select account_id, coalesce(sum(cost_usd), 0) as spend
         from public.editorial_ai_usage
        where created_at >= date_trunc('month', now())
        group by account_id`,
    ),
    loadBudgets(),
    loadSources(),
    loadSystemSettings(),
  ])
  return { accounts, todayCounts, reviewCounts, failureCounts, usageByAccount, budgets, sources, settings }
}

export function dashboardLookups(data: DashboardData) {
  return {
    today: countMap(data.todayCounts),
    review: countMap(data.reviewCounts),
    failures: countMap(data.failureCounts),
    spend: new Map(
      data.usageByAccount.status === 'ok'
        ? data.usageByAccount.data.map((row) => [row.account_id, Number(row.spend)] as const)
        : [],
    ),
    budgets: new Map(
      data.budgets.status === 'ok'
        ? data.budgets.data.filter((row) => row.account_id).map((row) => [row.account_id as string, row] as const)
        : [],
    ),
    sourceSummary:
      data.sources.status === 'ok'
        ? {
            total: data.sources.data.length,
            enabled: data.sources.data.filter((source) => source.enabled).length,
            missingKeys: data.sources.data.filter((source) => source.requires_api_key && source.key_present === false).length,
          }
        : null,
  }
}

export async function loadQueue(): Promise<DataResult<EditorialContent[]>> {
  return tableRows<EditorialContent>(
    'editorial_content',
    `select c.id, c.account_id, c.editorial_date, c.sign, c.kind, c.title, c.body, c.summary,
            c.status, c.visibility, c.approval_required, c.sensitive, c.publish_at,
            c.published_post_id, c.render_state, c.created_at, c.updated_at,
            a.display_name as account_name, a.slug as account_slug
       from public.editorial_content c
       join public.editorial_accounts a on a.id = c.account_id
      where c.status in ('draft', 'review', 'approved', 'scheduled', 'rejected', 'failed')
      order by case c.status when 'review' then 0 when 'draft' then 1 when 'approved' then 2 else 3 end,
               coalesce(c.publish_at, c.created_at) asc
      limit 200`,
  )
}

export async function loadCalendar(): Promise<DataResult<EditorialJob[]>> {
  const result = await tableRows<EditorialJob>(
    'editorial_jobs',
    `select j.id, j.account_id, j.content_id, j.job_type, j.status, j.run_at, j.publish_at,
            j.expires_at, j.attempts, j.max_attempts, j.priority, j.last_error_message, j.created_at,
            a.display_name as account_name, c.title as content_title
       from public.editorial_jobs j
       join public.editorial_accounts a on a.id = j.account_id
       left join public.editorial_content c on c.id = j.content_id
      where j.publish_at >= now() - interval '1 day'
        and j.publish_at < now() + interval '14 days'
      order by j.publish_at asc
      limit 500`,
  )
  return result.status === 'ok' ? { status: 'ok', data: result.data.map(redactJobRow) } : result
}

export async function loadSources(): Promise<DataResult<EditorialSource[]>> {
  if (!studioDatabaseConfigured()) return unavailableResult('APP_DATABASE_URL is not configured')
  if (!(await studioTableExists('editorial_sources'))) return unavailableResult('public.editorial_sources is not installed')
  try {
    const rows = await studioQuery<EditorialSource & { required_secret_env: string | null }>(
      `select id, key, provider, category, role, state, endpoint_url, terms_url, reuse_policy,
              attribution_required, verbatim_allowed, requires_api_key, enabled, created_at, updated_at,
              config->>'required_secret' as required_secret_env
         from public.editorial_sources
        order by category asc, key asc`,
    )
    return rowsResult(rows.map((row) => {
      const { required_secret_env: _requiredSecretEnv, ...publicRow } = row
      return {
        ...publicRow,
        key_present: row.requires_api_key ? envKeyPresent(row.required_secret_env ?? undefined) : null,
      }
    }))
  } catch {
    return unavailableResult('public.editorial_sources query failed')
  }
}

export async function loadTemplates(): Promise<DataResult<EditorialTemplate[]>> {
  const result = await tableRows<EditorialTemplate>(
    'editorial_templates',
    `select t.id, t.account_id, t.key, t.name, t.kind, t.version, t.status, t.template,
            t.created_at, t.updated_at, a.display_name as account_name
       from public.editorial_templates t
       join public.editorial_accounts a on a.id = t.account_id
      order by a.slug asc, t.key asc, t.version desc
      limit 300`,
  )
  if (result.status !== 'ok') return result
  return {
    status: 'ok',
    data: result.data.map((row) => ({
      ...row,
      template: redactSensitiveValue(row.template) as Record<string, unknown>,
    })),
  }
}

export async function loadMedia(): Promise<DataResult<EditorialMediaAsset[]>> {
  return tableRows<EditorialMediaAsset>(
    'editorial_media_assets',
    `select m.id, m.account_id, m.content_id, m.kind, m.url, m.thumbnail_url, m.licence,
            m.attribution, m.width, m.height, m.status, m.created_at,
            a.display_name as account_name
       from public.editorial_media_assets m
       join public.editorial_accounts a on a.id = m.account_id
      order by m.created_at desc
      limit 240`,
  )
}

export async function loadBudgets(): Promise<DataResult<EditorialBudgetLimit[]>> {
  return tableRows<EditorialBudgetLimit>(
    'editorial_budget_limits',
    `select b.id, b.account_id, b.scope, b.period, b.currency, b.limit_amount,
            b.soft_alert_fraction, b.hard_stop, b.status, a.display_name as account_name
       from public.editorial_budget_limits b
       left join public.editorial_accounts a on a.id = b.account_id
      where b.status = 'active'
      order by b.scope desc, b.period asc, a.slug asc`,
  )
}

export async function loadSystemSettings(): Promise<DataResult<EditorialSystemSettings[]>> {
  return tableRows<EditorialSystemSettings>(
    'editorial_system_settings',
    `select singleton_key, emergency_stop, production_publishing_enabled,
            paid_generation_enabled, updated_at
       from public.editorial_system_settings
      where singleton_key = 'global'
      limit 1`,
  )
}

export type AnalyticsData = {
  contentByStatus: DataResult<Array<{ status: string; count: number }>>
  jobsByStatus: DataResult<Array<{ status: string; count: number }>>
  usageByProvider: DataResult<Array<{ provider: string; model: string; tokens: number | string; spend: number | string }>>
  publishOutcomes: DataResult<Array<{ status: string; count: number }>>
  sourceItems: DataResult<Array<{ status: string; count: number }>>
}

export async function loadAnalytics(): Promise<AnalyticsData> {
  const [contentByStatus, jobsByStatus, usageByProvider, publishOutcomes, sourceItems] = await Promise.all([
    optionalRows<{ status: string; count: number }>(
      'editorial_content',
      `select status, count(*)::integer as count from public.editorial_content group by status order by status`,
    ),
    optionalRows<{ status: string; count: number }>(
      'editorial_jobs',
      `select status, count(*)::integer as count from public.editorial_jobs group by status order by status`,
    ),
    optionalRows<{ provider: string; model: string; tokens: number | string; spend: number | string }>(
      'editorial_ai_usage',
      `select provider, model, coalesce(sum(total_tokens), 0) as tokens, coalesce(sum(cost_usd), 0) as spend
         from public.editorial_ai_usage
        where created_at >= now() - interval '30 days'
        group by provider, model
        order by spend desc`,
    ),
    optionalRows<{ status: string; count: number }>(
      'editorial_publish_logs',
      `select status, count(*)::integer as count
         from public.editorial_publish_logs
        where created_at >= now() - interval '30 days'
        group by status order by status`,
    ),
    optionalRows<{ status: string; count: number }>(
      'editorial_source_items',
      `select status, count(*)::integer as count
         from public.editorial_source_items
        where fetched_at >= now() - interval '30 days'
        group by status order by status`,
    ),
  ])
  return { contentByStatus, jobsByStatus, usageByProvider, publishOutcomes, sourceItems }
}

export async function loadActivity(): Promise<DataResult<EditorialAuditRow[]>> {
  const result = await tableRows<EditorialAuditRow>(
    'editorial_audit_log',
    `select id, actor_type, actor_id, action, entity_table, entity_id, before, after, metadata, created_at
       from public.editorial_audit_log
      order by created_at desc
      limit 250`,
  )
  if (result.status !== 'ok') return result
  return {
    status: 'ok',
    data: result.data.map((row) => ({
      ...row,
      before: redactSensitiveValue(row.before),
      after: redactSensitiveValue(row.after),
      metadata: redactSensitiveValue(row.metadata),
    })),
  }
}

export type AccountDetail = {
  account: DataResult<EditorialAccount[]>
  personas: DataResult<Array<Record<string, unknown>>>
  schedules: DataResult<Array<Record<string, unknown>>>
  budgets: DataResult<EditorialBudgetLimit[]>
  queue: DataResult<EditorialContent[]>
  jobs: DataResult<EditorialJob[]>
}

export async function loadAccountDetail(id: string): Promise<AccountDetail> {
  const [account, personas, schedules, budgets, queue, jobs] = await Promise.all([
    loadAccount(id),
    optionalRows<Record<string, unknown>>(
      'editorial_personas',
      `select id, account_id, version, name, voice, visual_tokens, hard_rules, status, created_at, updated_at
         from public.editorial_personas
        where account_id = $1
        order by version desc`,
      [id],
    ),
    optionalRows<Record<string, unknown>>(
      'editorial_schedules',
      `select id, account_id, name, status, timezone, cadence, days_of_week, max_posts_per_day,
              valid_from, valid_until, created_at, updated_at
         from public.editorial_schedules
        where account_id = $1
        order by created_at desc`,
      [id],
    ),
    optionalRows<EditorialBudgetLimit>(
      'editorial_budget_limits',
      `select id, account_id, scope, period, currency, limit_amount, soft_alert_fraction,
              hard_stop, status
         from public.editorial_budget_limits
        where account_id = $1
        order by period asc`,
      [id],
    ),
    optionalRows<EditorialContent>(
      'editorial_content',
      `select id, account_id, editorial_date, sign, kind, title, body, summary, status, visibility,
              approval_required, sensitive, publish_at, published_post_id, render_state, created_at, updated_at
         from public.editorial_content
        where account_id = $1
        order by coalesce(publish_at, created_at) desc
        limit 80`,
      [id],
    ),
    optionalRows<EditorialJob>(
      'editorial_jobs',
      `select id, account_id, content_id, job_type, status, run_at, publish_at, expires_at,
              attempts, max_attempts, priority, last_error_message, created_at
         from public.editorial_jobs
        where account_id = $1
        order by publish_at desc
        limit 80`,
      [id],
    ),
  ])
  return { account, personas, schedules, budgets, queue, jobs }
}
