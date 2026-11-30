import 'server-only'

import { getStudioPool, studioTableExists, writeStudioAudit } from './server.ts'
import type { MutationResult, StudioUser } from './types.ts'
import { buildIgdbSyncRequestBody } from './igdb.ts'

function failure(code: string, message: string): MutationResult {
  return { ok: false, code, message }
}

function success(message: string): MutationResult {
  return { ok: true, message }
}

function configuredSupabaseUrl(env: Readonly<Record<string, string | undefined>>): string | null {
  const value = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) return null
    return url.origin
  } catch {
    return null
  }
}

async function auditSyncTrigger(actor: StudioUser, metadata: Record<string, unknown>): Promise<void> {
  const db = getStudioPool()
  if (!db || !(await studioTableExists('editorial_audit_log'))) return
  try {
    await writeStudioAudit(db, {
      actor,
      action: 'igdb_sync_trigger_requested',
      entityTable: 'igdb_sync_runs',
      metadata,
    })
  } catch {
    // Sync triggering must not fail because the audit surface is unavailable.
  }
}

export type IgdbSyncTriggerInput = {
  mode: 'priority' | 'incremental' | 'full'
}

export async function triggerIgdbSyncMutation(
  actor: StudioUser,
  input: IgdbSyncTriggerInput,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<MutationResult> {
  if (!['priority', 'incremental', 'full'].includes(input.mode)) return failure('invalid_mode', 'Sync mode is invalid')
  const origin = configuredSupabaseUrl(env)
  const serviceSecret = env.EDITORIAL_SERVICE_SECRET
  if (!origin || !serviceSecret) {
    return failure('unconfigured', 'The server-side Supabase function configuration is not available')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45_000)
  const body = buildIgdbSyncRequestBody(input.mode)
  let response: Response
  try {
    response = await fetch(`${origin}/functions/v1/igdb-sync`, {
      method: 'POST',
      headers: {
        'x-editorial-service-secret': serviceSecret,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    const timedOut = error instanceof Error && error.name === 'AbortError'
    await auditSyncTrigger(actor, { outcome: timedOut ? 'timeout' : 'request_failed', mode: input.mode })
    if (timedOut) {
      return failure('timeout', 'The sync request timed out. Check synchronization runs before retrying because the function may still be running.')
    }
    return failure('request_failed', 'The igdb-sync function could not be reached')
  } finally {
    clearTimeout(timer)
  }

  const responseBody = await response.json().catch(() => null) as {
    data?: { status?: unknown; rows_upserted?: unknown; rows_fetched?: unknown }
  } | null

  if (!response.ok) {
    await auditSyncTrigger(actor, { outcome: 'rejected', status_code: response.status, mode: input.mode })
    if (response.status === 404) return failure('endpoint_missing', 'The igdb-sync function is not deployed')
    if (response.status === 401 || response.status === 403) return failure('unauthorized', 'The igdb-sync function rejected the configured server credential')
    if (response.status === 409) return failure('sync_already_running', 'Another IGDB synchronization lease is active')
    return failure('sync_rejected', `The igdb-sync function returned HTTP ${response.status}`)
  }

  const reportedStatus = typeof responseBody?.data?.status === 'string' ? responseBody.data.status : 'unknown'
  const rowsUpserted = Number(responseBody?.data?.rows_upserted)
  const rowDetail = Number.isFinite(rowsUpserted) ? ` Rows upserted reported: ${rowsUpserted}.` : ''
  await auditSyncTrigger(actor, { outcome: 'completed_response', status_code: response.status, reported_status: reportedStatus, mode: input.mode })
  return success(`igdb-sync reported ${reportedStatus}.${rowDetail} Confirm synchronization status before treating rows as current.`)
}
