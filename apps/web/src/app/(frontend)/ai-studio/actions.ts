'use server'

import { redirect } from 'next/navigation'
import { requireStudioAccess } from '@/lib/ai-studio/server'
import {
  createDraftMutation,
  reviewContentMutation,
  setAccountProductionMutation,
  setSourceEnabledMutation,
  setSystemSettingMutation,
  updateAccountConfigurationMutation,
  upsertBudgetMutation,
  retryEditorialJobMutation,
} from '@/lib/ai-studio/mutations'
import {
  boundedText,
  isUuid,
  optionalBoundedText,
  parseBooleanField,
  parseIntegerField,
  parseMoneyField,
  validateReturnPath,
} from '@/lib/ai-studio/validation'
import { easternLocalInputToIso } from '@/lib/ai-studio/time'
import { loadIgdbGameDetail, loadIgdbSchema } from '@/lib/ai-studio/igdb-data'
import { triggerIgdbSyncMutation } from '@/lib/ai-studio/igdb-mutations'
import { buildIgdbDraftBody, buildIgdbDraftMetadata, validateIgdbDraftInput } from '@/lib/ai-studio/igdb'
import type { MutationResult } from '@/lib/ai-studio/types'

function finish(returnPathValue: unknown, result: MutationResult): never {
  const path = validateReturnPath(returnPathValue)
  const separator = path.includes('?') ? '&' : '?'
  const key = result.ok ? 'notice' : 'error'
  redirect(`${path}${separator}${key}=${encodeURIComponent(result.message.slice(0, 160))}`)
}

function accessFailure(returnPathValue: unknown, status: 401 | 403): never {
  if (status === 401) {
    redirect(`/auth/login?returnTo=${encodeURIComponent(validateReturnPath(returnPathValue))}`)
  }
  finish(returnPathValue, { ok: false, code: 'forbidden', message: 'Your role cannot perform this studio action' })
}

export async function reviewContentAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('review')
  if (!access.ok) accessFailure(returnTo, access.status)
  const result = await reviewContentMutation(access.user, {
    contentId: formData.get('contentId'),
    decision: formData.get('decision'),
    note: formData.get('note'),
  })
  finish(returnTo, result)
}

export async function updateAccountConfigurationAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('configure')
  if (!access.ok) accessFailure(returnTo, access.status)
  const accountId = formData.get('accountId')
  const maxPostsPerDay = parseIntegerField(formData.get('maxPostsPerDay'), 1, 24)
  const disclosureText = boundedText(formData.get('disclosureText'), 1, 160)
  if (!isUuid(accountId) || maxPostsPerDay == null || disclosureText == null) {
    finish(returnTo, { ok: false, code: 'invalid_input', message: 'Account form input is invalid' })
  }
  const result = await updateAccountConfigurationMutation(access.user, {
    accountId,
    status: String(formData.get('status') ?? ''),
    approvalMode: String(formData.get('approvalMode') ?? ''),
    maxPostsPerDay,
    autoPublish: parseBooleanField(formData.get('autoPublish')) === true,
    sensitiveTopicsRequireReview: parseBooleanField(formData.get('sensitiveTopicsRequireReview')) === true,
    disclosureText,
  })
  finish(returnTo, result)
}

export async function setAccountProductionAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('production')
  if (!access.ok) accessFailure(returnTo, access.status)
  const result = await setAccountProductionMutation(
    access.user,
    String(formData.get('accountId') ?? ''),
    parseBooleanField(formData.get('enabled')) === true,
  )
  finish(returnTo, result)
}

export async function setSourceEnabledAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('configure')
  if (!access.ok) accessFailure(returnTo, access.status)
  const result = await setSourceEnabledMutation(
    access.user,
    String(formData.get('sourceId') ?? ''),
    parseBooleanField(formData.get('enabled')) === true,
  )
  finish(returnTo, result)
}

export async function createDraftAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('review')
  if (!access.ok) accessFailure(returnTo, access.status)
  const title = boundedText(formData.get('title'), 1, 180)
  const body = boundedText(formData.get('body'), 1, 8000)
  const summary = optionalBoundedText(formData.get('summary'), 500)
  if (title == null || body == null || summary == null) {
    finish(returnTo, { ok: false, code: 'invalid_input', message: 'Draft form input is invalid' })
  }
  const localPublishAt = optionalBoundedText(formData.get('publishAtLocal'), 32)
  const publishAt = localPublishAt ? easternLocalInputToIso(localPublishAt) : null
  if (localPublishAt && !publishAt) {
    finish(returnTo, { ok: false, code: 'invalid_publish_at', message: 'Publish time must use the Eastern date time field format' })
  }
  const result = await createDraftMutation(access.user, {
    accountId: String(formData.get('accountId') ?? ''),
    kind: String(formData.get('kind') ?? ''),
    title,
    body,
    summary,
    publishAt,
    sensitive: parseBooleanField(formData.get('sensitive')) === true,
  })
  finish(returnTo, result)
}

export async function upsertBudgetAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('configure')
  if (!access.ok) accessFailure(returnTo, access.status)
  const scopeValue = String(formData.get('scope') ?? '')
  const periodValue = String(formData.get('period') ?? '')
  const accountIdValue = optionalBoundedText(formData.get('accountId'), 80)
  const limitAmount = parseMoneyField(formData.get('limitAmount'), 0.01, 10000)
  if ((scopeValue !== 'account' && scopeValue !== 'network') || (periodValue !== 'daily' && periodValue !== 'monthly') || limitAmount == null) {
    finish(returnTo, { ok: false, code: 'invalid_input', message: 'Budget form input is invalid' })
  }
  if (scopeValue === 'account' && !isUuid(accountIdValue)) {
    finish(returnTo, { ok: false, code: 'invalid_account', message: 'Choose an account before saving an account budget' })
  }
  const result = await upsertBudgetMutation(access.user, {
    scope: scopeValue,
    accountId: scopeValue === 'account' ? accountIdValue : null,
    period: periodValue,
    limitAmount,
    hardStop: parseBooleanField(formData.get('hardStop')) === true,
  })
  finish(returnTo, result)
}

export async function setSystemSettingAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('production')
  if (!access.ok) accessFailure(returnTo, access.status)
  const result = await setSystemSettingMutation(
    access.user,
    String(formData.get('key') ?? ''),
    parseBooleanField(formData.get('enabled')) === true,
  )
  finish(returnTo, result)
}


export async function createIgdbDraftAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('review')
  if (!access.ok) accessFailure(returnTo, access.status)
  const parsed = validateIgdbDraftInput({
    accountId: formData.get('accountId'),
    gameKey: formData.get('gameKey'),
    title: formData.get('title'),
    caption: formData.get('caption'),
    summary: formData.get('summary'),
    publishAtLocal: formData.get('publishAtLocal'),
    sensitive: parseBooleanField(formData.get('sensitive')) === true,
    mediaKeys: formData.getAll('mediaKeys'),
    mediaRightsConfirmed: parseBooleanField(formData.get('mediaRightsConfirmed')) === true,
  })
  if ('error' in parsed) {
    finish(returnTo, { ok: false, code: parsed.error, message: 'IGDB draft input is invalid' })
  }
  const publishAt = parsed.publishAtLocal ? easternLocalInputToIso(parsed.publishAtLocal) : null
  if (parsed.publishAtLocal && !publishAt) {
    finish(returnTo, { ok: false, code: 'invalid_publish_at', message: 'Publish time must use the Eastern date time field format' })
  }
  const schema = await loadIgdbSchema()
  if (schema.status !== 'ok') {
    finish(returnTo, { ok: false, code: 'unavailable', message: schema.reason })
  }
  const detail = await loadIgdbGameDetail(schema, parsed.gameKey)
  if (detail.status !== 'ok') {
    finish(returnTo, { ok: false, code: detail.status, message: detail.status === 'empty' ? 'The selected IGDB game was not found' : 'The selected IGDB game is unavailable' })
  }
  const selectedMedia = detail.data.media.filter((asset) => parsed.mediaKeys.includes(asset.key))
  if (selectedMedia.length !== parsed.mediaKeys.length) {
    finish(returnTo, { ok: false, code: 'invalid_media', message: 'Selected artwork does not belong to the selected game' })
  }
  const result = await createDraftMutation(access.user, {
    accountId: parsed.accountId,
    kind: 'media_feature',
    title: parsed.title,
    body: buildIgdbDraftBody(parsed.caption, detail.data),
    summary: parsed.summary,
    publishAt,
    sensitive: parsed.sensitive,
    metadata: buildIgdbDraftMetadata(detail.data, selectedMedia, parsed.mediaRightsConfirmed),
  })
  finish(returnTo, result)
}

export async function triggerIgdbSyncAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('configure')
  if (!access.ok) accessFailure(returnTo, access.status)
  const mode = String(formData.get('mode') ?? '')
  if (mode !== 'priority' && mode !== 'incremental' && mode !== 'full') {
    finish(returnTo, { ok: false, code: 'invalid_mode', message: 'Choose a valid sync mode' })
  }
  const result = await triggerIgdbSyncMutation(access.user, { mode })
  finish(returnTo, result)
}

export async function retryEditorialJobAction(formData: FormData) {
  const returnTo = formData.get('returnTo')
  const access = await requireStudioAccess('configure')
  if (!access.ok) accessFailure(returnTo, access.status)
  const result = await retryEditorialJobMutation(access.user, String(formData.get('jobId') ?? ''))
  finish(returnTo, result)
}
