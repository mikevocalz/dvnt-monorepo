export const APP_STAFF_ROLES = ['Super-Admin', 'Admin', 'Moderator'] as const
export type AppStaffRole = (typeof APP_STAFF_ROLES)[number]

export const STUDIO_CAPABILITIES = ['read', 'review', 'configure', 'production'] as const
export type StudioCapability = (typeof STUDIO_CAPABILITIES)[number]

/*
 * Better Auth has no editorial role claim in this app. The authorization seam
 * therefore uses the existing public.users.role values named in this type map:
 * Super-Admin and Admin configure the studio, Moderator reviews content, and
 * only Super-Admin controls production publication. If the editorial_editor_grants
 * table lands in a later migration, this map remains the staff bootstrap path.
 */
export const APP_ROLE_CAPABILITIES: Readonly<Record<AppStaffRole, readonly StudioCapability[]>> = {
  'Super-Admin': ['read', 'review', 'configure', 'production'],
  Admin: ['read', 'review', 'configure'],
  Moderator: ['read', 'review'],
}

export type StudioUser = {
  id: number
  email: string | null
  username: string | null
  appRole: AppStaffRole
  capabilities: readonly StudioCapability[]
}

export type AccessResult =
  | { ok: true; user: StudioUser }
  | { ok: false; status: 401 | 403; reason: 'unauthenticated' | 'forbidden' }

export type DataResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'empty' }
  | { status: 'unavailable'; reason: string }

export type EditorialAccount = {
  id: string
  user_id: number
  handle: string
  slug: string
  display_name: string
  status: 'paused' | 'active' | 'suspended'
  production_publish_enabled: boolean
  timezone: string
  approval_mode: 'manual' | 'auto_after_validation' | 'mixed' | 'manual_always'
  cadence: Record<string, unknown>
  max_posts_per_day: number
  auto_publish: boolean
  sensitive_topics_require_review: boolean
  disclosure_text: string
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export type EditorialContent = {
  id: string
  account_id: string
  editorial_date: string
  sign: string | null
  kind: string
  title: string | null
  body: string
  summary: string | null
  status: 'draft' | 'review' | 'approved' | 'scheduled' | 'published' | 'rejected' | 'failed'
  visibility: string
  approval_required: boolean
  sensitive: boolean
  publish_at: string | null
  published_post_id: number | null
  render_state: string
  created_at: string
  updated_at: string
  account_name?: string
  account_slug?: string
}

export type EditorialJob = {
  id: string
  account_id: string
  content_id: string | null
  job_type: string
  status: string
  run_at: string | null
  publish_at: string
  expires_at: string | null
  attempts: number
  max_attempts: number
  priority: number
  last_error_message: string | null
  created_at: string
  account_name?: string
  content_title?: string | null
}

export type EditorialSource = {
  id: string
  key: string
  provider: string
  category: string
  role: string
  state: string
  endpoint_url: string | null
  terms_url: string | null
  reuse_policy: string
  attribution_required: boolean
  verbatim_allowed: boolean
  requires_api_key: boolean
  enabled: boolean
  created_at: string
  updated_at: string
  key_present: boolean | null
}

export type EditorialTemplate = {
  id: string
  account_id: string
  key: string
  name: string
  kind: string
  version: number
  status: string
  template: Record<string, unknown>
  created_at: string
  updated_at: string
  account_name?: string
}

export type EditorialMediaAsset = {
  id: string
  account_id: string
  content_id: string | null
  kind: string
  url: string
  thumbnail_url: string | null
  licence: string | null
  attribution: string | null
  width: number | null
  height: number | null
  status: string
  created_at: string
  account_name?: string
}

export type EditorialBudgetLimit = {
  id: string
  account_id: string | null
  scope: 'account' | 'network'
  period: 'daily' | 'monthly'
  currency: 'USD'
  limit_amount: string | number
  soft_alert_fraction: string | number
  hard_stop: boolean
  status: string
  account_name?: string
}

export type EditorialAuditRow = {
  id: string
  actor_type: string
  actor_id: string | null
  action: string
  entity_table: string
  entity_id: string | null
  before: unknown
  after: unknown
  metadata: unknown
  created_at: string
}

export type EditorialSystemSettings = {
  singleton_key: 'global'
  emergency_stop: boolean
  production_publishing_enabled: boolean
  paid_generation_enabled: boolean
  updated_at: string
}

export type CountByAccount = {
  account_id: string
  count: number
}

export type MutationResult =
  | { ok: true; message: string }
  | { ok: false; code: string; message: string }

export type StudioNotice = {
  notice?: string
  error?: string
}
