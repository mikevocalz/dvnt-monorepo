import 'server-only'

import { getStudioPool, studioTableExists, writeStudioAudit } from './server.ts'
import { isUuid, validateReviewDecision } from './validation.ts'
import { metadataJsonWithinLimit, validateStudioMetadata } from './igdb.ts'
import { redactErrorMessage } from './redaction.ts'
import type { MutationResult, StudioUser } from './types.ts'
import { enqueueRenderContinuation } from '../editorial/job-chaining.ts'

function unavailable(table: string): MutationResult {
  return { ok: false, code: 'unavailable', message: `public.${table} is not installed` }
}

function failure(code: string, message: string): MutationResult {
  return { ok: false, code, message }
}

function success(message: string): MutationResult {
  return { ok: true, message }
}

async function requireTable(table: string): Promise<boolean> {
  return studioTableExists(table)
}

export async function reviewContentMutation(actor: StudioUser, input: Record<string, unknown>): Promise<MutationResult> {
  if (!(await requireTable('editorial_content')) || !(await requireTable('editorial_approvals'))) {
    return unavailable('editorial_content or editorial_approvals')
  }
  const parsed = validateReviewDecision(input)
  if ('error' in parsed) return failure(parsed.error, 'Review input is invalid')
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const current = await client.query<{
      id: string
      account_id: string
      status: string
    }>(
      `select id, account_id, status
         from public.editorial_content
        where id = $1
        for update`,
      [parsed.contentId],
    )
    const row = current.rows[0]
    if (!row) {
      await client.query('rollback')
      return failure('not_found', 'Content was not found')
    }
    const allowed =
      parsed.decision === 'approved'
        ? ['draft', 'review'].includes(row.status)
        : parsed.decision === 'rejected'
          ? ['draft', 'review', 'approved', 'scheduled'].includes(row.status)
          : ['review', 'approved', 'scheduled'].includes(row.status)
    if (!allowed) {
      await client.query('rollback')
      return failure('invalid_transition', `Cannot ${parsed.decision.replace('_', ' ')} content in ${row.status}`)
    }
    const toStatus = parsed.decision === 'requested_changes' ? 'draft' : parsed.decision
    const updated = await client.query(
      `update public.editorial_content
          set status = $2,
              approval_required = case when $2 = 'approved' then false else approval_required end
        where id = $1
        returning id, account_id, status`,
      [parsed.contentId, toStatus],
    )
    await client.query(
      `insert into public.editorial_approvals(
         content_id, account_id, reviewer_user_id, action, from_status, to_status, note
       ) values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        parsed.contentId,
        row.account_id,
        actor.id,
        parsed.decision,
        row.status,
        toStatus,
        parsed.note || null,
      ],
    )
    let renderContinuation: Record<string, unknown> | null = null
    if (parsed.decision === 'approved') {
      renderContinuation = await enqueueRenderContinuation(client, {
        accountId: row.account_id,
        contentId: parsed.contentId,
        now: new Date(),
      })
    }
    await writeStudioAudit(client, {
      actor,
      action: `content_${parsed.decision}`,
      entityTable: 'editorial_content',
      entityId: parsed.contentId,
      before: { status: row.status },
      after: { status: toStatus },
      metadata: {
        note_present: parsed.note.length > 0,
        ...(renderContinuation ? { render_continuation: renderContinuation } : {}),
      },
    })
    await client.query('commit')
    return updated.rows[0] ? success('Review saved') : failure('update_failed', 'Review update failed')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Review could not be saved')
  } finally {
    client.release()
  }
}

export type AccountConfigInput = {
  accountId: string
  status: string
  approvalMode: string
  maxPostsPerDay: number
  autoPublish: boolean
  sensitiveTopicsRequireReview: boolean
  disclosureText: string
}

export async function updateAccountConfigurationMutation(actor: StudioUser, input: AccountConfigInput): Promise<MutationResult> {
  if (!(await requireTable('editorial_accounts'))) return unavailable('editorial_accounts')
  if (!isUuid(input.accountId)) return failure('invalid_account', 'Account id is invalid')
  if (!['paused', 'active', 'suspended'].includes(input.status)) return failure('invalid_status', 'Account status is invalid')
  if (!['manual', 'auto_after_validation', 'mixed', 'manual_always'].includes(input.approvalMode)) {
    return failure('invalid_approval_mode', 'Approval mode is invalid')
  }
  if (!Number.isInteger(input.maxPostsPerDay) || input.maxPostsPerDay < 1 || input.maxPostsPerDay > 24) {
    return failure('invalid_cap', 'Daily cap must be between 1 and 24')
  }
  if (!input.disclosureText.trim() || input.disclosureText.length > 160) {
    return failure('invalid_disclosure', 'Disclosure text is required and must stay under 160 characters')
  }
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const before = await client.query(
      `select id, status, approval_mode, max_posts_per_day, auto_publish,
              sensitive_topics_require_review, disclosure_text
         from public.editorial_accounts
        where id = $1
        for update`,
      [input.accountId],
    )
    if (!before.rows[0]) {
      await client.query('rollback')
      return failure('not_found', 'Account was not found')
    }
    const result = await client.query(
      `update public.editorial_accounts
          set status = $2,
              approval_mode = $3,
              max_posts_per_day = $4,
              auto_publish = $5,
              sensitive_topics_require_review = $6,
              disclosure_text = $7
        where id = $1
        returning id, status, approval_mode, max_posts_per_day, auto_publish,
                  sensitive_topics_require_review, disclosure_text`,
      [
        input.accountId,
        input.status,
        input.approvalMode,
        input.maxPostsPerDay,
        input.autoPublish,
        input.sensitiveTopicsRequireReview,
        input.disclosureText.trim(),
      ],
    )
    await writeStudioAudit(client, {
      actor,
      action: 'account_configuration_updated',
      entityTable: 'editorial_accounts',
      entityId: input.accountId,
      before: before.rows[0],
      after: result.rows[0],
    })
    await client.query('commit')
    return success('Account configuration saved')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Account configuration could not be saved')
  } finally {
    client.release()
  }
}

export async function setAccountProductionMutation(actor: StudioUser, accountId: string, enabled: boolean): Promise<MutationResult> {
  if (!(await requireTable('editorial_accounts'))) return unavailable('editorial_accounts')
  if (!isUuid(accountId)) return failure('invalid_account', 'Account id is invalid')
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const before = await client.query(
      `select id, status, production_publish_enabled
         from public.editorial_accounts where id = $1 for update`,
      [accountId],
    )
    if (!before.rows[0]) {
      await client.query('rollback')
      return failure('not_found', 'Account was not found')
    }
    const result = await client.query(
      `update public.editorial_accounts
          set production_publish_enabled = $2,
              production_enabled_by = case when $2 then $3 else null end,
              production_enabled_at = case when $2 then now() else null end
        where id = $1
        returning id, production_publish_enabled, production_enabled_at`,
      [accountId, enabled, actor.id],
    )
    await writeStudioAudit(client, {
      actor,
      action: enabled ? 'account_production_enabled' : 'account_production_disabled',
      entityTable: 'editorial_accounts',
      entityId: accountId,
      before: before.rows[0],
      after: result.rows[0],
    })
    await client.query('commit')
    return success(enabled ? 'Production publishing enabled' : 'Production publishing disabled')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Production state could not be changed')
  } finally {
    client.release()
  }
}

export async function setSourceEnabledMutation(actor: StudioUser, sourceId: string, enabled: boolean): Promise<MutationResult> {
  if (!(await requireTable('editorial_sources'))) return unavailable('editorial_sources')
  if (!isUuid(sourceId)) return failure('invalid_source', 'Source id is invalid')
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const before = await client.query(
      `select id, key, enabled, state from public.editorial_sources where id = $1 for update`,
      [sourceId],
    )
    if (!before.rows[0]) {
      await client.query('rollback')
      return failure('not_found', 'Source was not found')
    }
    const result = await client.query(
      `update public.editorial_sources set enabled = $2 where id = $1 returning id, key, enabled, state`,
      [sourceId, enabled],
    )
    await writeStudioAudit(client, {
      actor,
      action: enabled ? 'source_enabled' : 'source_disabled',
      entityTable: 'editorial_sources',
      entityId: sourceId,
      before: before.rows[0],
      after: result.rows[0],
    })
    await client.query('commit')
    return success(enabled ? 'Source enabled' : 'Source disabled')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Source state could not be changed')
  } finally {
    client.release()
  }
}

export type CreateDraftInput = {
  accountId: string
  kind: string
  title: string
  body: string
  summary: string
  publishAt: string | null
  sensitive: boolean
  metadata?: Record<string, unknown>
}

const CONTENT_KINDS = new Set(['horoscope', 'news', 'history', 'culture', 'media_feature', 'lifestyle', 'adult_editorial', 'story', 'roundup'])

export async function createDraftMutation(actor: StudioUser, input: CreateDraftInput): Promise<MutationResult> {
  if (!(await requireTable('editorial_content'))) return unavailable('editorial_content')
  if (!isUuid(input.accountId)) return failure('invalid_account', 'Account id is invalid')
  if (!CONTENT_KINDS.has(input.kind)) return failure('invalid_kind', 'Content kind is invalid')
  if (!input.title.trim() || input.title.length > 180) return failure('invalid_title', 'Title is required and must stay under 180 characters')
  if (!input.body.trim() || input.body.length > 8000) return failure('invalid_body', 'Body is required and must stay under 8000 characters')
  if (input.summary.length > 500) return failure('invalid_summary', 'Summary must stay under 500 characters')
  if (input.publishAt && Number.isNaN(new Date(input.publishAt).getTime())) return failure('invalid_publish_at', 'Publish time is invalid')
  if (input.metadata !== undefined && (!validateStudioMetadata(input.metadata) || !metadataJsonWithinLimit(input.metadata))) {
    return failure('invalid_metadata', 'Draft metadata is invalid')
  }
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const account = await client.query(`select id, status from public.editorial_accounts where id = $1`, [input.accountId])
    if (!account.rows[0]) {
      await client.query('rollback')
      return failure('not_found', 'Account was not found')
    }
    const adultLane = input.sensitive || input.kind === 'adult_editorial'
    const inserted = await client.query(
      `insert into public.editorial_content(
         account_id, editorial_date, kind, title, body, summary, status,
         approval_required, sensitive, publish_at, render_state, classification, is_nsfw, visibility, metadata
       ) values (
         $1, (now() at time zone 'America/New_York')::date, $2, $3, $4, $5, 'review',
         true, $6, $7, 'not_required', $8, $9, $10, $11::jsonb
       ) returning id, status`,
      [
        input.accountId,
        input.kind,
        input.title.trim(),
        input.body.trim(),
        input.summary.trim(),
        input.sensitive,
        input.publishAt,
        adultLane ? 'after_dark' : 'sfw',
        adultLane,
        adultLane ? 'followers' : 'public',
        JSON.stringify({
          ...(input.metadata ?? {}),
          created_by: 'ai-studio',
          actor_user_id: actor.id,
        }),
      ],
    )
    await writeStudioAudit(client, {
      actor,
      action: 'draft_created',
      entityTable: 'editorial_content',
      entityId: inserted.rows[0]?.id,
      after: { id: inserted.rows[0]?.id, account_id: input.accountId, kind: input.kind, sensitive: input.sensitive },
    })
    await client.query('commit')
    return success('Draft created for review')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Draft could not be created')
  } finally {
    client.release()
  }
}

export type BudgetInput = {
  scope: 'account' | 'network'
  accountId: string | null
  period: 'daily' | 'monthly'
  limitAmount: number
  hardStop: boolean
}

export async function upsertBudgetMutation(actor: StudioUser, input: BudgetInput): Promise<MutationResult> {
  if (!(await requireTable('editorial_budget_limits'))) return unavailable('editorial_budget_limits')
  if (input.scope === 'account' && !isUuid(input.accountId)) return failure('invalid_account', 'Account id is invalid')
  if (!['daily', 'monthly'].includes(input.period)) return failure('invalid_period', 'Budget period is invalid')
  if (!Number.isFinite(input.limitAmount) || input.limitAmount <= 0 || input.limitAmount > 10000) {
    return failure('invalid_amount', 'Budget must be greater than zero and no more than 10000 USD')
  }
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const existing = await client.query(
      `select id, limit_amount, hard_stop
         from public.editorial_budget_limits
        where scope = $1 and period = $2 and status = 'active'
          and ((account_id is null and $3::uuid is null) or account_id = $3::uuid)
        limit 1
        for update`,
      [input.scope, input.period, input.accountId],
    )
    let row
    let action
    if (existing.rows[0]) {
      const updated = await client.query(
        `update public.editorial_budget_limits
            set limit_amount = $2, hard_stop = $3
          where id = $1
          returning id, scope, period, limit_amount, hard_stop`,
        [existing.rows[0].id, input.limitAmount, input.hardStop],
      )
      row = updated.rows[0]
      action = 'budget_updated'
    } else {
      const inserted = await client.query(
        `insert into public.editorial_budget_limits(scope, account_id, period, limit_amount, hard_stop, status)
         values ($1, $2, $3, $4, $5, 'active')
         returning id, scope, period, limit_amount, hard_stop`,
        [input.scope, input.accountId, input.period, input.limitAmount, input.hardStop],
      )
      row = inserted.rows[0]
      action = 'budget_created'
    }
    await writeStudioAudit(client, {
      actor,
      action,
      entityTable: 'editorial_budget_limits',
      entityId: row?.id,
      before: existing.rows[0] ?? null,
      after: row,
    })
    await client.query('commit')
    return success('Budget saved')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Budget could not be saved')
  } finally {
    client.release()
  }
}

export async function setSystemSettingMutation(actor: StudioUser, key: string, enabled: boolean): Promise<MutationResult> {
  if (!(await requireTable('editorial_system_settings'))) return unavailable('editorial_system_settings')
  if (!['emergency_stop', 'production_publishing_enabled', 'paid_generation_enabled'].includes(key)) {
    return failure('invalid_setting', 'System setting is invalid')
  }
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const before = await client.query(`select * from public.editorial_system_settings where singleton_key = 'global' for update`)
    await client.query(
      `insert into public.editorial_system_settings(singleton_key, emergency_stop, production_publishing_enabled, paid_generation_enabled, updated_by, updated_at)
       values ('global', false, false, false, $1, now())
       on conflict (singleton_key) do nothing`,
      [actor.id],
    )
    const result = await client.query(
      `update public.editorial_system_settings
          set ${key} = $1,
              updated_by = $2,
              updated_at = now()
        where singleton_key = 'global'
        returning singleton_key, emergency_stop, production_publishing_enabled, paid_generation_enabled`,
      [enabled, actor.id],
    )
    await writeStudioAudit(client, {
      actor,
      action: `system_setting_${enabled ? 'enabled' : 'disabled'}`,
      entityTable: 'editorial_system_settings',
      entityId: 'global',
      before: before.rows[0] ?? null,
      after: result.rows[0],
      metadata: { key },
    })
    await client.query('commit')
    return success('System setting saved')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'System setting could not be saved')
  } finally {
    client.release()
  }
}


export async function retryEditorialJobMutation(actor: StudioUser, jobId: string): Promise<MutationResult> {
  if (!(await requireTable('editorial_jobs'))) return unavailable('editorial_jobs')
  if (!isUuid(jobId)) return failure('invalid_job', 'Job id is invalid')
  if (!actor.capabilities.includes('configure')) return failure('forbidden', 'Your role cannot recover editorial jobs')
  const db = getStudioPool()
  if (!db) return failure('database_unconfigured', 'Database is not configured')
  const client = await db.connect()
  try {
    await client.query('begin')
    const current = await client.query<{
      id: string
      job_type: string
      status: string
      attempts: number
      max_attempts: number
      last_error_message: string | null
    }>(
      `select id, job_type, status, attempts, max_attempts, last_error_message
         from public.editorial_jobs
        where id = $1
        for update`,
      [jobId],
    )
    const row = current.rows[0]
    if (!row) {
      await client.query('rollback')
      return failure('not_found', 'Job was not found')
    }
    if (!['failed', 'dead'].includes(row.status)) {
      await client.query('rollback')
      return failure('invalid_transition', `Only failed or dead jobs can be retried. This job is ${row.status}`)
    }
    if (row.job_type === 'publish' && !actor.capabilities.includes('production')) {
      await client.query('rollback')
      return failure('forbidden', 'Publish job recovery requires production access')
    }
    const updated = await client.query(
      `update public.editorial_jobs
          set status = 'pending',
              run_at = now() + interval '5 seconds',
              attempts = 0,
              backoff = '{}'::jsonb,
              finished_at = null,
              lease_expires_at = null,
              locked_by = null,
              claim_expires_at = null,
              claimed_by = null,
              claimed_at = null,
              heartbeat_at = null,
              last_error = null,
              last_error_code = null,
              last_error_message = null,
              updated_at = now()
        where id = $1
        returning id, job_type, status, run_at, attempts, max_attempts`,
      [jobId],
    )
    await writeStudioAudit(client, {
      actor,
      action: 'editorial_job_manually_retried',
      entityTable: 'editorial_jobs',
      entityId: jobId,
      before: {
        status: row.status,
        attempts: row.attempts,
        max_attempts: row.max_attempts,
        last_error_message: row.last_error_message ? redactErrorMessage(row.last_error_message) : null,
      },
      after: updated.rows[0],
    })
    await client.query('commit')
    return success('Job requeued for the existing worker')
  } catch {
    await client.query('rollback').catch(() => undefined)
    return failure('mutation_failed', 'Job could not be requeued')
  } finally {
    client.release()
  }
}
