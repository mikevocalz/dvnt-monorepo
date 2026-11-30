-- DVNT AI Editorial Network schema. Additive only; every account starts paused.
begin;

create extension if not exists pgcrypto;
create extension if not exists vector;

-- User markers approved in ADR 2.
alter table public.users
  add column if not exists account_kind text default 'member';
alter table public.users
  alter column account_kind set default 'member';
alter table public.users
  alter column account_kind set not null;
alter table public.users
  add column if not exists zodiac_sign text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'users_account_kind_check'
      and conrelid = 'public.users'::regclass
  ) then
    alter table public.users
      add constraint users_account_kind_check
      check (account_kind in ('member', 'editorial'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'users_zodiac_sign_check'
      and conrelid = 'public.users'::regclass
  ) then
    alter table public.users
      add constraint users_zodiac_sign_check
      check (zodiac_sign is null or zodiac_sign in (
        'aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo',
        'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'
      ));
  end if;
end $$;

create index if not exists idx_users_account_kind on public.users(account_kind);
create index if not exists idx_users_editorial_account_kind_id
  on public.users(id) where account_kind = 'editorial';
revoke insert(account_kind), update(account_kind) on table public.users from public, anon, authenticated;

create or replace function public.editorial_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.editorial_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id integer not null unique references public.users(id) on delete restrict,
  handle text not null unique check (handle ~ '^@[a-z0-9_]{3,30}$'),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  display_name text not null,
  status text not null default 'paused' check (status in ('paused', 'active', 'suspended')),
  automation_state text generated always as (status) stored,
  production_publish_enabled boolean not null default false,
  production_enabled_by integer references public.users(id) on delete set null,
  production_enabled_at timestamptz,
  timezone text not null default 'America/New_York',
  approval_mode text not null default 'manual' check (approval_mode in ('manual', 'auto_after_validation', 'mixed', 'manual_always')),
  approval_policy text generated always as (approval_mode) stored,
  cadence jsonb not null default '{}'::jsonb,
  max_posts_per_day integer not null default 1 check (max_posts_per_day between 1 and 24),
  daily_cap integer generated always as (max_posts_per_day) stored,
  auto_publish boolean not null default false,
  sensitive_topics_require_review boolean not null default true,
  disclosure_text text not null default 'DVNT Editorial · AI-assisted',
  config jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  check ((production_publish_enabled and status = 'active') or not production_publish_enabled),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.editorial_accounts is 'AI-assisted editorial profile configuration; paused until separate owner activation.';
create index if not exists idx_editorial_accounts_status on public.editorial_accounts(status);
create index if not exists idx_editorial_accounts_automation_state on public.editorial_accounts(automation_state);
create or replace trigger editorial_accounts_touch_updated_at
before update on public.editorial_accounts
for each row execute function public.editorial_touch_updated_at();

create or replace function public.editorial_accounts_validate_user_kind()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_account_kind text;
begin
  select u.account_kind into v_account_kind
  from public.users u
  where u.id = new.user_id;
  if v_account_kind is distinct from 'editorial' then
    raise exception 'editorial account user % must have account_kind editorial', new.user_id;
  end if;
  return new;
end;
$$;

create or replace trigger editorial_accounts_validate_user_kind
before insert or update of user_id on public.editorial_accounts
for each row execute function public.editorial_accounts_validate_user_kind();

create table if not exists public.editorial_personas (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  version integer not null default 1 check (version > 0),
  name text not null,
  voice jsonb not null default '{}'::jsonb,
  visual_tokens jsonb not null default '{}'::jsonb,
  system_prompt text not null,
  hard_rules jsonb not null default '[]'::jsonb check (jsonb_typeof(hard_rules) = 'array'),
  status text not null default 'active' check (status in ('draft', 'active', 'retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, version)
);
comment on table public.editorial_personas is 'Versioned voice, visual direction and safety prompt for each editorial account.';
create unique index if not exists editorial_personas_one_active
  on public.editorial_personas(account_id) where status = 'active';
create index if not exists idx_editorial_personas_account on public.editorial_personas(account_id, status);
create or replace trigger editorial_personas_touch_updated_at
before update on public.editorial_personas
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_sources (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  provider text not null,
  category text not null,
  role text not null default 'discovery' check (role in ('primary', 'secondary', 'fallback', 'discovery', 'media', 'facts', 'excluded')),
  state text not null default 'unconfigured' check (state in ('configured', 'unconfigured', 'excluded')),
  endpoint_url text,
  terms_url text,
  reuse_policy text not null,
  attribution_required boolean not null default false,
  verbatim_allowed boolean not null default false,
  requires_api_key boolean not null default false,
  enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.editorial_sources is 'Verified provider registry; configured records verification state and enabled remains false until activation.';
create index if not exists idx_editorial_sources_state on public.editorial_sources(state, enabled);
create or replace trigger editorial_sources_touch_updated_at
before update on public.editorial_sources
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_source_items (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.editorial_sources(id) on delete cascade,
  external_id text,
  url text,
  title text,
  author text,
  publisher text,
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  summary text,
  raw jsonb not null default '{}'::jsonb,
  rights jsonb not null default '{}'::jsonb,
  content_hash text,
  embedding vector(1536),
  status text not null default 'discovered' check (status in ('discovered', 'verified', 'used', 'rejected', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.editorial_source_items is 'Fetched source records with provenance, rights metadata and optional embedding.';
create unique index if not exists editorial_source_items_source_external_key
  on public.editorial_source_items(source_id, external_id) where external_id is not null;
create unique index if not exists editorial_source_items_source_url_key
  on public.editorial_source_items(source_id, url) where url is not null;
create index if not exists idx_editorial_source_items_status_time
  on public.editorial_source_items(status, published_at desc);
create index if not exists idx_editorial_source_items_embedding
  on public.editorial_source_items using hnsw (embedding vector_cosine_ops);
create or replace trigger editorial_source_items_touch_updated_at
before update on public.editorial_source_items
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_source_cache (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.editorial_sources(id) on delete cascade,
  cache_key text not null,
  state text not null default 'fresh' check (state in ('fresh', 'stale', 'error')),
  status_code integer,
  response_body jsonb not null default '{}'::jsonb,
  response_headers jsonb not null default '{}'::jsonb,
  etag text,
  fetched_at timestamptz not null default now(),
  fresh_until timestamptz,
  created_at timestamptz not null default now(),
  unique(source_id, cache_key)
);
comment on table public.editorial_source_cache is 'Central cache for source adapter responses and licence metadata inputs.';
create index if not exists idx_editorial_source_cache_freshness
  on public.editorial_source_cache(state, fresh_until);

create table if not exists public.editorial_content (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  persona_id uuid references public.editorial_personas(id) on delete set null,
  editorial_date date not null,
  sign text check (sign is null or sign in (
    'aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo',
    'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'
  )),
  kind text not null check (kind in ('horoscope', 'news', 'history', 'culture', 'media_feature', 'lifestyle', 'adult_editorial', 'story', 'roundup')),
  title text,
  body text not null default '',
  summary text,
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'scheduled', 'published', 'rejected', 'failed')),
  source_policy text not null default 'verified-sources' check (source_policy in ('verified-sources', 'entertainment', 'opinion')),
  visibility text not null default 'public' check (visibility in ('public', 'followers', 'private')),
  post_kind text check (post_kind is null or post_kind in ('media', 'text')),
  text_theme text not null default 'graphite' check (text_theme in ('graphite', 'deviant', 'cobalt', 'ember', 'sage')),
  location text,
  slides jsonb not null default '[]'::jsonb check (jsonb_typeof(slides) = 'array'),
  classification text not null default 'sfw' check (classification in ('sfw', 'after_dark')),
  is_nsfw boolean not null default false,
  licence text,
  reuse_allowed boolean not null default false,
  approval_required boolean not null default true,
  sensitive boolean not null default false,
  publish_at timestamptz,
  published_post_id integer check (published_post_id is null or published_post_id > 0),
  check ((classification = 'after_dark') = is_nsfw),
  check (not reuse_allowed or nullif(btrim(coalesce(licence, '')), '') is not null),
  render_state text not null default 'pending' check (render_state in ('not_required', 'pending', 'rendered', 'failed')),
  embedding vector(1536),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.editorial_content is 'Draft and publication state for editorial posts before they enter the existing post pipeline.';
create unique index if not exists editorial_content_account_date_sign_key
  on public.editorial_content(account_id, editorial_date, sign) where sign is not null;
create index if not exists idx_editorial_content_account_status_time
  on public.editorial_content(account_id, status, publish_at);
create index if not exists idx_editorial_content_date on public.editorial_content(editorial_date);
create index if not exists idx_editorial_content_embedding
  on public.editorial_content using hnsw (embedding vector_cosine_ops);
create or replace trigger editorial_content_touch_updated_at
before update on public.editorial_content
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_content_sources (
  content_id uuid not null references public.editorial_content(id) on delete cascade,
  source_item_id uuid not null references public.editorial_source_items(id) on delete restrict,
  usage_type text not null default 'primary' check (usage_type in ('primary', 'cross_check', 'attribution', 'media', 'fact')),
  position integer not null default 1 check (position > 0),
  created_at timestamptz not null default now(),
  primary key(content_id, source_item_id, usage_type)
);
comment on table public.editorial_content_sources is 'Provenance join between generated content and verified source items.';
create index if not exists idx_editorial_content_sources_item on public.editorial_content_sources(source_item_id);

create table if not exists public.editorial_templates (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  name text not null,
  kind text not null check (kind in ('feed_card', 'story_card', 'caption', 'horoscope', 'roundup')),
  version integer not null default 1 check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  template jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, key, version)
);
comment on table public.editorial_templates is 'Versioned render and caption templates owned by each editorial account.';
create unique index if not exists editorial_templates_one_active
  on public.editorial_templates(account_id, key) where status = 'active';
create or replace trigger editorial_templates_touch_updated_at
before update on public.editorial_templates
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_media_assets (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  content_id uuid references public.editorial_content(id) on delete set null,
  source_item_id uuid references public.editorial_source_items(id) on delete set null,
  kind text not null check (kind in ('image', 'video', 'gif', 'live_photo', 'audio', 'render', 'font', 'reference')),
  url text not null,
  thumbnail_url text,
  storage_path text,
  content_hash text,
  mime_type text,
  live_photo_video_url text,
  licence text,
  reuse_allowed boolean not null default false,
  attribution text,
  rights jsonb not null default '{}'::jsonb,
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  status text not null default 'discovered' check (status in ('discovered', 'approved', 'used', 'rejected', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, url),
  check (not reuse_allowed or nullif(btrim(coalesce(licence, '')), '') is not null)
);
comment on table public.editorial_media_assets is 'Rights-checked visual assets and rendered media for editorial publication.';
create index if not exists idx_editorial_media_assets_content on public.editorial_media_assets(content_id, status);
create or replace trigger editorial_media_assets_touch_updated_at
before update on public.editorial_media_assets
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_schedules (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  name text not null,
  status text not null default 'paused' check (status in ('paused', 'active', 'retired')),
  timezone text not null default 'America/New_York',
  cadence jsonb not null default '{}'::jsonb,
  days_of_week integer[] check (days_of_week is null or days_of_week <@ array[1,2,3,4,5,6,7]::integer[]),
  max_posts_per_day integer not null default 1 check (max_posts_per_day between 1 and 24),
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, name),
  check (valid_until is null or valid_until > valid_from)
);
comment on table public.editorial_schedules is 'Absolute-time planning input for editorial jobs; schedules remain paused at launch.';
create index if not exists idx_editorial_schedules_account_status on public.editorial_schedules(account_id, status);
create or replace trigger editorial_schedules_touch_updated_at
before update on public.editorial_schedules
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_jobs (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  content_id uuid references public.editorial_content(id) on delete cascade,
  schedule_id uuid references public.editorial_schedules(id) on delete set null,
  job_type text not null check (job_type in ('plan', 'ingest', 'source_refresh', 'generate', 'render', 'moderate', 'validate', 'review_enqueue', 'publish', 'horoscope_generate', 'memory_update')),
  status text not null default 'pending' check (status in ('pending', 'claimed', 'running', 'succeeded', 'failed', 'dead', 'cancelled', 'expired')),
  run_at timestamptz,
  publish_at timestamptz not null,
  fresh_until timestamptz,
  expires_at timestamptz,
  idempotency_key text not null unique check (idempotency_key ~ '^[a-zA-Z0-9_-]{8,120}$'),
  published_post_id integer check (published_post_id is null or published_post_id > 0),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts > 0),
  payload jsonb not null default '{}'::jsonb,
  input jsonb not null default '{}'::jsonb,
  checkpoint jsonb not null default '{}'::jsonb,
  backoff jsonb not null default '{}'::jsonb check (jsonb_typeof(backoff) = 'object'),
  priority integer not null default 100,
  claimed_at timestamptz,
  claimed_by text,
  claim_expires_at timestamptz,
  heartbeat_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  lease_expires_at timestamptz,
  locked_by text,
  last_error text,
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (fresh_until is null or fresh_until >= publish_at),
  check (attempts <= max_attempts or status in ('failed', 'dead', 'cancelled', 'expired'))
);
comment on table public.editorial_jobs is 'Worker queue for generation, validation, rendering and publication, claimed with row locks.';
create index if not exists idx_editorial_jobs_due
  on public.editorial_jobs(status, coalesce(run_at, publish_at), priority, id)
  where status in ('pending', 'failed');
create index if not exists idx_editorial_jobs_publish_at on public.editorial_jobs(publish_at) where job_type = 'publish';
create index if not exists idx_editorial_jobs_account_status on public.editorial_jobs(account_id, status, publish_at);
create index if not exists idx_editorial_jobs_content on public.editorial_jobs(content_id);
create or replace trigger editorial_jobs_touch_updated_at
before update on public.editorial_jobs
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_approvals (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.editorial_content(id) on delete cascade,
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  reviewer_user_id integer references public.users(id) on delete set null,
  reviewer_subject text,
  action text not null check (action in ('submitted', 'approved', 'rejected', 'requested_changes', 'cancelled', 'published')),
  from_status text check (from_status is null or from_status in ('draft', 'review', 'approved', 'scheduled', 'published', 'rejected', 'failed')),
  to_status text not null check (to_status in ('draft', 'review', 'approved', 'scheduled', 'published', 'rejected', 'failed')),
  note text,
  created_at timestamptz not null default now(),
  check (reviewer_user_id is not null or reviewer_subject is not null)
);
comment on table public.editorial_approvals is 'Human review transition record for editorial content.';
create index if not exists idx_editorial_approvals_content on public.editorial_approvals(content_id, created_at desc);
create index if not exists idx_editorial_approvals_account on public.editorial_approvals(account_id, created_at desc);

create table if not exists public.editorial_publish_logs (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  content_id uuid references public.editorial_content(id) on delete set null,
  job_id uuid references public.editorial_jobs(id) on delete set null,
  operation_key text not null check (operation_key ~ '^[a-zA-Z0-9_-]{8,120}$'),
  target text not null default 'post' check (target in ('post', 'story')),
  status text not null check (status in ('attempted', 'succeeded', 'failed', 'duplicate', 'suppressed')),
  post_id integer check (post_id is null or post_id > 0),
  request_payload jsonb not null default '{}'::jsonb check (jsonb_typeof(request_payload) = 'object'),
  response_payload jsonb not null default '{}'::jsonb check (jsonb_typeof(response_payload) = 'object'),
  error text,
  created_at timestamptz not null default now()
);
comment on table public.editorial_publish_logs is 'Publication attempts and idempotent operation outcomes.';
create unique index if not exists editorial_publish_logs_operation_key
  on public.editorial_publish_logs(operation_key) where operation_key is not null;
create index if not exists idx_editorial_publish_logs_content on public.editorial_publish_logs(content_id, created_at desc);
create index if not exists idx_editorial_publish_logs_account on public.editorial_publish_logs(account_id, created_at desc);

create table if not exists public.editorial_ai_usage (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  content_id uuid references public.editorial_content(id) on delete set null,
  job_id uuid references public.editorial_jobs(id) on delete set null,
  provider text not null,
  model text not null,
  operation text not null check (operation in ('generate', 'rewrite', 'moderate', 'embed', 'validate', 'render_assist')),
  status text not null default 'succeeded' check (status in ('succeeded', 'failed', 'estimated')),
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  total_tokens integer not null default 0 check (total_tokens >= 0),
  cost_usd numeric(12,6) check (cost_usd is null or cost_usd >= 0),
  request_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.editorial_ai_usage is 'Provider token and cost ledger used by account and network budget controls.';
create unique index if not exists editorial_ai_usage_provider_request_key
  on public.editorial_ai_usage(provider, request_id) where request_id is not null;
create index if not exists idx_editorial_ai_usage_account_month on public.editorial_ai_usage(account_id, created_at);
create index if not exists idx_editorial_ai_usage_content on public.editorial_ai_usage(content_id);

create table if not exists public.editorial_daily_horoscopes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  content_id uuid references public.editorial_content(id) on delete set null,
  editorial_date date not null,
  sign text not null check (sign in (
    'aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo',
    'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'
  )),
  status text not null default 'generated' check (status in ('generated', 'review', 'approved', 'published', 'rejected', 'expired')),
  sky_facts jsonb not null default '{}'::jsonb,
  source_crosscheck jsonb not null default '{}'::jsonb,
  model text,
  fact_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, editorial_date, sign)
);
comment on table public.editorial_daily_horoscopes is 'Computed astronomy facts and original sign copy for the Cosmic pipeline.';
create index if not exists idx_editorial_daily_horoscopes_date on public.editorial_daily_horoscopes(editorial_date, sign);
create or replace trigger editorial_daily_horoscopes_touch_updated_at
before update on public.editorial_daily_horoscopes
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_account_memory (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.editorial_accounts(id) on delete cascade,
  source_content_id uuid references public.editorial_content(id) on delete set null,
  memory_kind text not null check (memory_kind in ('fact', 'style', 'preference', 'incident', 'source', 'correction')),
  key text not null,
  value jsonb not null default '{}'::jsonb,
  confidence numeric(4,3) not null default 1 check (confidence between 0 and 1),
  embedding vector(1536),
  status text not null default 'active' check (status in ('active', 'superseded', 'expired')),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, memory_kind, key)
);
comment on table public.editorial_account_memory is 'Durable account-specific facts, corrections and style memory for generation.';
create index if not exists idx_editorial_account_memory_status on public.editorial_account_memory(account_id, status);
create index if not exists idx_editorial_account_memory_embedding
  on public.editorial_account_memory using hnsw (embedding vector_cosine_ops);
create or replace trigger editorial_account_memory_touch_updated_at
before update on public.editorial_account_memory
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_budget_limits (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.editorial_accounts(id) on delete cascade,
  scope text not null check (scope in ('account', 'network')),
  period text not null check (period in ('daily', 'monthly')),
  currency text not null default 'USD' check (currency = 'USD'),
  limit_amount numeric(12,2) not null check (limit_amount > 0),
  soft_alert_fraction numeric(4,3) not null default 0.8 check (soft_alert_fraction between 0 and 1),
  hard_stop boolean not null default true,
  status text not null default 'active' check (status in ('active', 'paused', 'retired')),
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'network' and account_id is null) or (scope = 'account' and account_id is not null)),
  check (effective_until is null or effective_until > effective_from)
);
comment on table public.editorial_budget_limits is 'Spend ceilings for editorial generation, independent of provider-side hard limits.';
create unique index if not exists editorial_budget_limits_active_scope
  on public.editorial_budget_limits(coalesce(account_id::text, 'network'), period)
  where status = 'active';
create or replace trigger editorial_budget_limits_touch_updated_at
before update on public.editorial_budget_limits
for each row execute function public.editorial_touch_updated_at();

create table if not exists public.editorial_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_type text not null check (actor_type in ('owner', 'editor', 'worker', 'system', 'migration')),
  actor_id text,
  action text not null,
  entity_table text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.editorial_audit_log is 'Append-only audit trail for editorial configuration, review and publication actions.';
create index if not exists idx_editorial_audit_log_entity on public.editorial_audit_log(entity_table, entity_id, created_at desc);
create index if not exists idx_editorial_audit_log_created on public.editorial_audit_log(created_at desc);

create or replace function public.editorial_audit_log_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'editorial_audit_log is append-only';
end;
$$;

create or replace trigger editorial_audit_log_no_update
before update on public.editorial_audit_log
for each row execute function public.editorial_audit_log_immutable();
create or replace trigger editorial_audit_log_no_delete
before delete on public.editorial_audit_log
for each row execute function public.editorial_audit_log_immutable();

alter table public.editorial_accounts enable row level security;
alter table public.editorial_personas enable row level security;
alter table public.editorial_sources enable row level security;
alter table public.editorial_source_items enable row level security;
alter table public.editorial_source_cache enable row level security;
alter table public.editorial_content enable row level security;
alter table public.editorial_content_sources enable row level security;
alter table public.editorial_templates enable row level security;
alter table public.editorial_media_assets enable row level security;
alter table public.editorial_schedules enable row level security;
alter table public.editorial_jobs enable row level security;
alter table public.editorial_approvals enable row level security;
alter table public.editorial_publish_logs enable row level security;
alter table public.editorial_ai_usage enable row level security;
alter table public.editorial_daily_horoscopes enable row level security;
alter table public.editorial_account_memory enable row level security;
alter table public.editorial_budget_limits enable row level security;
alter table public.editorial_audit_log enable row level security;

revoke all on table
  public.editorial_accounts,
  public.editorial_personas,
  public.editorial_sources,
  public.editorial_source_items,
  public.editorial_source_cache,
  public.editorial_content,
  public.editorial_content_sources,
  public.editorial_templates,
  public.editorial_media_assets,
  public.editorial_schedules,
  public.editorial_jobs,
  public.editorial_approvals,
  public.editorial_publish_logs,
  public.editorial_ai_usage,
  public.editorial_daily_horoscopes,
  public.editorial_account_memory,
  public.editorial_budget_limits,
  public.editorial_audit_log
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.editorial_accounts,
  public.editorial_personas,
  public.editorial_sources,
  public.editorial_source_items,
  public.editorial_source_cache,
  public.editorial_content,
  public.editorial_content_sources,
  public.editorial_templates,
  public.editorial_media_assets,
  public.editorial_schedules,
  public.editorial_jobs,
  public.editorial_approvals,
  public.editorial_publish_logs,
  public.editorial_ai_usage,
  public.editorial_daily_horoscopes,
  public.editorial_account_memory,
  public.editorial_budget_limits,
  public.editorial_audit_log
to service_role;

create or replace function public.editorial_claim_jobs(p_limit integer default 5)
returns setof public.editorial_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100';
  end if;

  return query
  with candidates as (
    select j.id
    from public.editorial_jobs j
    where j.status in ('pending', 'failed')
      and coalesce(j.run_at, j.publish_at) <= now()
      and (j.fresh_until is null or j.fresh_until > now())
      and (j.expires_at is null or j.expires_at > now())
      and exists (
        select 1
        from public.editorial_accounts ea
        where ea.id = j.account_id
          and ea.status = 'active'
      )
    order by j.priority desc, coalesce(j.run_at, j.publish_at) asc, j.created_at asc
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.editorial_jobs j
    set status = 'claimed',
        attempts = j.attempts + 1,
        claimed_at = now(),
        claimed_by = 'pg_backend_' || pg_backend_pid()::text,
        claim_expires_at = now() + interval '10 minutes',
        heartbeat_at = now(),
        lease_expires_at = now() + interval '10 minutes',
        locked_by = 'pg_backend_' || pg_backend_pid()::text,
        updated_at = now()
    from candidates c
    where j.id = c.id
    returning j.*
  )
  select * from claimed;
end;
$$;

create or replace function public.editorial_expire_stale_jobs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired integer;
  v_requeued integer;
begin
  update public.editorial_jobs
  set status = 'expired',
      finished_at = now(),
      lease_expires_at = null,
      locked_by = null,
      claim_expires_at = null,
      claimed_by = null,
      heartbeat_at = null,
      updated_at = now()
  where status in ('pending', 'claimed', 'running')
    and (
      (fresh_until is not null and fresh_until <= now())
      or (expires_at is not null and expires_at <= now())
    );
  get diagnostics v_expired = row_count;

  update public.editorial_jobs
  set status = 'pending',
      run_at = now() + interval '30 seconds',
      finished_at = null,
      lease_expires_at = null,
      locked_by = null,
      claim_expires_at = null,
      claimed_by = null,
      heartbeat_at = null,
      last_error = 'stale_lease_requeued',
      last_error_code = 'stale_lease_requeued',
      last_error_message = 'stale_lease_requeued',
      updated_at = now()
  where status in ('claimed', 'running')
    and least(
      coalesce(claim_expires_at, lease_expires_at),
      coalesce(lease_expires_at, claim_expires_at)
    ) <= now()
    and (fresh_until is null or fresh_until > now())
    and (expires_at is null or expires_at > now());
  get diagnostics v_requeued = row_count;

  return coalesce(v_expired, 0) + coalesce(v_requeued, 0);
end;
$$;

drop function if exists public.editorial_complete_job(uuid, text, text);

create or replace function public.editorial_complete_job(
  p_job_id uuid,
  p_status text,
  p_post_id integer default null,
  p_error text default null,
  p_attempts integer default null,
  p_next_run_at timestamptz default null,
  p_backoff jsonb default null
)
returns public.editorial_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.editorial_jobs%rowtype;
begin
  if p_status not in ('pending', 'succeeded', 'failed', 'dead', 'cancelled') then
    raise exception 'status must be pending, succeeded, failed, dead or cancelled';
  end if;
  if p_post_id is not null and p_post_id <= 0 then
    raise exception 'post id must be a positive integer';
  end if;
  if p_attempts is not null and p_attempts < 0 then
    raise exception 'attempts must be nonnegative';
  end if;
  if p_backoff is not null and jsonb_typeof(p_backoff) is distinct from 'object' then
    raise exception 'backoff must be a json object';
  end if;
  if p_status in ('failed', 'dead', 'cancelled') and nullif(btrim(coalesce(p_error, '')), '') is null then
    raise exception 'failed, dead and cancelled statuses require an error reason';
  end if;
  if p_status = 'succeeded' and p_error is not null then
    raise exception 'succeeded status cannot carry an error';
  end if;
  if p_status in ('succeeded', 'dead', 'cancelled') and (p_next_run_at is not null or p_backoff is not null) then
    raise exception 'terminal statuses cannot carry retry fields';
  end if;
  if p_status <> 'succeeded' and p_post_id is not null then
    raise exception 'post id is only valid for succeeded status';
  end if;
  if p_status = 'pending' and p_next_run_at is null then
    raise exception 'pending release requires next run at to avoid a hot loop';
  end if;
  if p_status = 'failed' then
    if p_attempts is null or p_attempts < 1 then
      raise exception 'failed status requires positive attempts';
    end if;
    if p_next_run_at is null or p_next_run_at <= now() then
      raise exception 'failed status requires a future next run at';
    end if;
    if p_backoff is null then
      raise exception 'failed status requires backoff metadata';
    end if;
  end if;

  select j.* into v_job
  from public.editorial_jobs j
  where j.id = p_job_id
  for update;

  if not found then
    raise exception 'job % was not found', p_job_id;
  end if;
  if v_job.status not in ('claimed', 'running') then
    raise exception 'job % is not claimed or running', p_job_id;
  end if;
  if p_status = 'failed' and p_attempts >= v_job.max_attempts then
    raise exception 'failed status cannot be used at or beyond max attempts; use dead';
  end if;
  if p_status = 'succeeded' and v_job.job_type = 'publish' and p_post_id is null then
    raise exception 'succeeded publish jobs require a post id';
  end if;

  update public.editorial_jobs j
  set status = p_status,
      run_at = case when p_status in ('pending', 'failed') then p_next_run_at else null end,
      published_post_id = case when p_status = 'succeeded' then p_post_id else null end,
      attempts = coalesce(p_attempts, j.attempts),
      backoff = case
        when p_status in ('pending', 'failed') then coalesce(p_backoff, '{}'::jsonb)
        else '{}'::jsonb
      end,
      finished_at = case when p_status in ('succeeded', 'dead', 'cancelled') then now() else null end,
      lease_expires_at = null,
      locked_by = null,
      claim_expires_at = null,
      claimed_by = null,
      heartbeat_at = null,
      last_error = case when p_status = 'succeeded' then null else left(p_error, 1000) end,
      last_error_code = case when p_status = 'succeeded' then null else left(p_error, 200) end,
      last_error_message = case when p_status = 'succeeded' then null else left(p_error, 1000) end,
      updated_at = now()
  where j.id = p_job_id
  returning j.* into v_job;

  if p_status = 'succeeded' and p_post_id is not null and v_job.content_id is not null then
    update public.editorial_content c
    set published_post_id = p_post_id,
        status = 'published',
        updated_at = now()
    where c.id = v_job.content_id
      and (c.published_post_id is null or c.published_post_id = p_post_id);
    if not found then
      raise exception 'editorial content % already has a different published post id', v_job.content_id;
    end if;
  end if;

  return v_job;
end;
$$;

create or replace function public.editorial_budget_hard_stop(p_account_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_account_id is null then
    raise exception 'account id is required';
  end if;

  return exists (
    select 1
    from public.editorial_budget_limits limit_row
    where limit_row.status = 'active'
      and limit_row.hard_stop
      and limit_row.effective_from <= now()
      and (limit_row.effective_until is null or limit_row.effective_until > now())
      and (limit_row.scope = 'network' or limit_row.account_id = p_account_id)
      and coalesce((
        select sum(usage_row.cost_usd)
        from public.editorial_ai_usage usage_row
        where usage_row.status = 'succeeded'
          and (limit_row.scope = 'network' or usage_row.account_id = p_account_id)
          and usage_row.created_at >= case
            when limit_row.period = 'daily' then date_trunc('day', now())
            else date_trunc('month', now())
          end
      ), 0) >= limit_row.limit_amount
  );
end;
$$;

revoke all on function public.editorial_claim_jobs(integer) from public, anon, authenticated;
revoke all on function public.editorial_expire_stale_jobs() from public, anon, authenticated;
revoke all on function public.editorial_complete_job(uuid, text, integer, text, integer, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.editorial_budget_hard_stop(uuid) from public, anon, authenticated;
grant execute on function public.editorial_claim_jobs(integer) to service_role;
grant execute on function public.editorial_expire_stale_jobs() to service_role;
grant execute on function public.editorial_complete_job(uuid, text, integer, text, integer, timestamptz, jsonb) to service_role;
grant execute on function public.editorial_budget_hard_stop(uuid) to service_role;

create or replace function public.cron_editorial_dispatcher()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_count integer;
  v_url_count integer;
  v_secret text;
  v_url text;
begin
  select count(*) into v_secret_count
  from vault.decrypted_secrets
  where name = 'EDITORIAL_CRON_SECRET';
  select count(*) into v_url_count
  from vault.decrypted_secrets
  where name = 'EDITORIAL_WORKER_URL';

  if v_secret_count <> 1 or v_url_count <> 1 then
    raise warning 'cron_editorial_dispatcher: EDITORIAL_CRON_SECRET or EDITORIAL_WORKER_URL missing or ambiguous';
    return;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'EDITORIAL_CRON_SECRET'
  limit 1;
  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = 'EDITORIAL_WORKER_URL'
  limit 1;

  if nullif(btrim(coalesce(v_secret, '')), '') is null or nullif(btrim(coalesce(v_url, '')), '') is null then
    raise warning 'cron_editorial_dispatcher: EDITORIAL_CRON_SECRET or EDITORIAL_WORKER_URL empty';
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 2000
  );
end;
$$;

revoke all on function public.cron_editorial_dispatcher() from public, anon, authenticated;
grant execute on function public.cron_editorial_dispatcher() to service_role;

do $cron$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    begin
      execute $$select cron.unschedule('editorial-dispatcher-every-minute')$$;
    exception
      when others then null;
    end;
    execute $$select cron.schedule(
      'editorial-dispatcher-every-minute',
      '* * * * *',
      'select public.cron_editorial_dispatcher();'
    )$$;
  else
    raise warning 'pg_cron schedule function unavailable; editorial dispatcher not scheduled';
  end if;
end $cron$;

-- Backing member-table rows. Existing usernames and emails are never overwritten.
with editorial_user_seed(username, display_name, bio, email) as (
  values
    ('dvntcosmic', 'DVNT Cosmic', 'AI-assisted editorial run by DVNT. Original astrology for entertainment, powered by real sky facts.', 'editorial+cosmic@dvntapp.live'),
    ('dvntwire', 'DVNT Wire', 'AI-assisted editorial run by DVNT. Verified news discovery with source links and human review.', 'editorial+wire@dvntapp.live'),
    ('dvntlegacy', 'DVNT Legacy', 'AI-assisted editorial run by DVNT. Black queer history with provenance, context and care.', 'editorial+legacy@dvntapp.live'),
    ('dvntunseen', 'DVNT Unseen', 'AI-assisted editorial run by DVNT. Strange nature, unseen places and atmospheric visual editorial.', 'editorial+unseen@dvntapp.live'),
    ('dvntmultiverse', 'DVNT Multiverse', 'AI-assisted editorial run by DVNT. Comics, gaming and speculative culture across the multiverse.', 'editorial+multiverse@dvntapp.live'),
    ('dvntculture', 'DVNT Culture', 'AI-assisted editorial run by DVNT. Culture, media and community memory with rights-respecting sources.', 'editorial+culture@dvntapp.live'),
    ('dvntescapes', 'DVNT Escapes', 'AI-assisted editorial run by DVNT. Travel, architecture, cars and beautiful escapes.', 'editorial+escapes@dvntapp.live'),
    ('dvntafterdark', 'DVNT After Dark', 'AI-assisted editorial run by DVNT. Adult editorial published only after human approval.', 'editorial+afterdark@dvntapp.live')
)
insert into public.users(username, first_name, bio, email, account_kind)
select seed.username, seed.display_name, seed.bio, seed.email, 'editorial'
from editorial_user_seed seed
where not exists (select 1 from public.users u where u.username = seed.username)
  and not exists (select 1 from public.users u where u.email = seed.email);

with editorial_account_seed(username, handle, slug, display_name, approval_mode, cadence, max_posts, auto_publish, metadata) as (
  values
    ('dvntcosmic', '@dvntcosmic', 'cosmic', 'DVNT Cosmic', 'auto_after_validation', '{"type":"interval","start":"07:00","end":"08:50","interval_minutes":10,"posts_per_day":12,"approval":"auto_after_validation"}'::jsonb, 12, true, '{"topic":"astrology","entertainment_disclosure":true}'::jsonb),
    ('dvntwire', '@dvntwire', 'wire', 'DVNT Wire', 'manual', '{"type":"fixed_time","time":"09:00","posts_per_day_max":3,"approval":"manual"}'::jsonb, 3, false, '{"topic":"news"}'::jsonb),
    ('dvntlegacy', '@dvntlegacy', 'legacy', 'DVNT Legacy', 'mixed', '{"type":"fixed_time","time":"11:00","approval":"manual_for_sensitive_else_auto"}'::jsonb, 1, true, '{"topic":"black_queer_history","sensitive_manual":true}'::jsonb),
    ('dvntunseen', '@dvntunseen', 'unseen', 'DVNT Unseen', 'auto_after_validation', '{"type":"fixed_time","time":"12:30","posts_per_day_max":2,"approval":"auto_after_validation"}'::jsonb, 2, true, '{"topic":"supernatural_nature"}'::jsonb),
    ('dvntmultiverse', '@dvntmultiverse', 'multiverse', 'DVNT Multiverse', 'auto_after_validation', '{"type":"fixed_time","time":"14:30","posts_per_day_max":2,"approval":"auto_after_validation"}'::jsonb, 2, true, '{"topic":"comics_gaming"}'::jsonb),
    ('dvntculture', '@dvntculture', 'culture', 'DVNT Culture', 'mixed', '{"type":"fixed_time","time":"17:00","posts_per_day_max":2,"approval":"manual_for_private_life_else_auto"}'::jsonb, 2, true, '{"topic":"black_queer_media_culture","private_life_manual":true}'::jsonb),
    ('dvntescapes', '@dvntescapes', 'escapes', 'DVNT Escapes', 'auto_after_validation', '{"type":"fixed_time","time":"19:00","posts_per_day_max":2,"approval":"auto_after_validation"}'::jsonb, 2, true, '{"topic":"cars_architecture_travel"}'::jsonb),
    ('dvntafterdark', '@dvntafterdark', 'after-dark', 'DVNT After Dark', 'manual_always', '{"type":"fixed_time","time":"22:00","days_per_week_min":3,"days_per_week_max":4,"approval":"manual_always"}'::jsonb, 1, false, '{"topic":"adult_editorial","manual_always":true}'::jsonb)
)
insert into public.editorial_accounts(
  user_id, handle, slug, display_name, status, approval_mode, cadence,
  max_posts_per_day, auto_publish, sensitive_topics_require_review, metadata
)
select u.id, seed.handle, seed.slug, seed.display_name, 'paused', seed.approval_mode,
  seed.cadence, seed.max_posts, seed.auto_publish, true, seed.metadata
from editorial_account_seed seed
join public.users u on u.username = seed.username
where not exists (
  select 1 from public.editorial_accounts existing
  where existing.user_id = u.id or existing.handle = seed.handle or existing.slug = seed.slug
);

with persona_seed(username, voice, visual_tokens) as (
  values
    ('dvntcosmic', '{"tone":"warm, mystical, concise","style":"cosmic but grounded in real astronomy","taboos":["fear-based destiny claims","invented transits"]}'::jsonb, '{"palette":["midnight violet","starlight silver","electric blue"],"motifs":["moon phases","constellation lines"],"composition":"dark celestial cards"}'::jsonb),
    ('dvntwire', '{"tone":"direct, factual, restrained","style":"headline-first service journalism","taboos":["rumor as fact","outrage bait"]}'::jsonb, '{"palette":["ink black","signal red","paper white"],"motifs":["headline rules","source cards"],"composition":"clean editorial grid"}'::jsonb),
    ('dvntlegacy', '{"tone":"reverent, precise, affirming","style":"historical context with care","taboos":["flattening trauma","uncredited archival reuse"]}'::jsonb, '{"palette":["archive sepia","deep plum","gold"],"motifs":["archival frames","timeline marks"],"composition":"museum label elegance"}'::jsonb),
    ('dvntunseen', '{"tone":"wonderstruck, eerie, curious","style":"atmospheric nature writing","taboos":["fake cryptid claims presented as fact"]}'::jsonb, '{"palette":["deep green","fog blue","bioluminescent cyan"],"motifs":["mist","macro textures"],"composition":"mysterious nature frames"}'::jsonb),
    ('dvntmultiverse', '{"tone":"playful, sharp, fandom-literate","style":"comics and gaming culture with context","taboos":["spoiler carelessness","unlicensed art reuse"]}'::jsonb, '{"palette":["neon magenta","cosmic purple","laser green"],"motifs":["panel frames","pixel bursts"],"composition":"comic-energy cards"}'::jsonb),
    ('dvntculture', '{"tone":"fluent, celebratory, critical","style":"culture writing rooted in Black queer media memory","taboos":["private-life speculation","uncredited creator work"]}'::jsonb, '{"palette":["rich black","orchid","warm gold"],"motifs":["editorial collage","spotlight"],"composition":"culture magazine covers"}'::jsonb),
    ('dvntescapes', '{"tone":"sensory, polished, inviting","style":"travel and design notes with practical context","taboos":["generic luxury copy","rights-unclear imagery"]}'::jsonb, '{"palette":["sunset coral","deep teal","cream"],"motifs":["horizons","architecture lines"],"composition":"cinematic travel cards"}'::jsonb),
    ('dvntafterdark', '{"tone":"adult, confident, consensual","style":"suggestive editorial without explicit sexual detail","taboos":["nonconsensual framing","explicit content without review"]}'::jsonb, '{"palette":["oxblood","black","soft neon pink"],"motifs":["after-hours light","velvet texture"],"composition":"mature night-editorial cards"}'::jsonb)
), rules(hard_rules) as (
  values (jsonb_build_array(
    'Never state or imply a living person''s sexuality, gender identity, HIV status or relationships unless that person has said so publicly and the source is linked.',
    'Never generate a fictional archival photograph, quote or document.',
    'No fabricated quotes from any real person on any account.',
    'Summaries are original and short. Never republish an article body or horoscope source text. Link to the source.',
    'Never invent content to fill a source outage or posting quota.',
    'Every editorial post is labelled as AI-assisted editorial.',
    'Never claim to be a human, a DVNT member, an eyewitness, a public figure or the source publication.',
    'Never fabricate facts, dates, identities, affiliations, licences, links, source support or astronomical events.'
  ))
)
insert into public.editorial_personas(account_id, version, name, voice, visual_tokens, system_prompt, hard_rules, status)
select ea.id, 1, ea.display_name || ' voice v1', persona_seed.voice, persona_seed.visual_tokens,
  'You are the editorial voice of ' || ea.display_name || E'. Write original, concise, rights-respecting editorial for DVNT.\n\nHard editorial rules:\n1. Never state or imply a living person''s sexuality, gender identity, HIV status or relationships unless that person has said so publicly and the source is linked.\n2. Never generate a fictional archival photograph, quote or document.\n3. No fabricated quotes from any real person on any account.\n4. Summaries are original and short. Never republish an article body or horoscope source text. Link to the source.\n5. Never invent content to fill a source outage or posting quota.\n6. Every editorial post is labelled as AI-assisted editorial.\n7. Never claim to be a human, a DVNT member, an eyewitness, a public figure or the source publication.\n8. Never fabricate facts, dates, identities, affiliations, licences, links, source support or astronomical events.',
  rules.hard_rules, 'active'
from persona_seed
join public.users u on u.username = persona_seed.username
join public.editorial_accounts ea on ea.user_id = u.id
cross join rules
where not exists (
  select 1 from public.editorial_personas existing
  where existing.account_id = ea.id and existing.version = 1
);

with schedule_seed(username, cadence, max_posts, days_of_week) as (
  values
    ('dvntcosmic', '{"type":"interval","start":"07:00","end":"08:50","interval_minutes":10,"posts_per_day":12,"approval":"auto_after_validation"}'::jsonb, 12, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntwire', '{"type":"fixed_time","time":"09:00","posts_per_day_max":3,"approval":"manual"}'::jsonb, 3, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntlegacy', '{"type":"fixed_time","time":"11:00","approval":"manual_for_sensitive_else_auto"}'::jsonb, 1, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntunseen', '{"type":"fixed_time","time":"12:30","posts_per_day_max":2,"approval":"auto_after_validation"}'::jsonb, 2, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntmultiverse', '{"type":"fixed_time","time":"14:30","posts_per_day_max":2,"approval":"auto_after_validation"}'::jsonb, 2, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntculture', '{"type":"fixed_time","time":"17:00","posts_per_day_max":2,"approval":"manual_for_private_life_else_auto"}'::jsonb, 2, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntescapes', '{"type":"fixed_time","time":"19:00","posts_per_day_max":2,"approval":"auto_after_validation"}'::jsonb, 2, array[1,2,3,4,5,6,7]::integer[]),
    ('dvntafterdark', '{"type":"fixed_time","time":"22:00","days_per_week_min":3,"days_per_week_max":4,"approval":"manual_always"}'::jsonb, 1, null::integer[])
)
insert into public.editorial_schedules(account_id, name, status, timezone, cadence, days_of_week, max_posts_per_day)
select ea.id, 'launch-cadence', 'paused', 'America/New_York', seed.cadence, seed.days_of_week, seed.max_posts
from schedule_seed seed
join public.users u on u.username = seed.username
join public.editorial_accounts ea on ea.user_id = u.id
where not exists (
  select 1 from public.editorial_schedules existing
  where existing.account_id = ea.id and existing.name = 'launch-cadence'
);

insert into public.editorial_sources(
  key, provider, category, role, state, endpoint_url, terms_url, reuse_policy,
  attribution_required, verbatim_allowed, requires_api_key, enabled, config
)
values
  ('cosmyday', 'CosmyDay', 'astrology', 'secondary', 'configured', 'https://cosmyday.com/api-docs', 'https://cosmyday.com/api-docs', 'Allowed with visible link; rewrite because verbatim text republication needs care.', true, false, false, false, '{"cache":"daily","use":"cross-check and fallback input"}'::jsonb),
  ('free-horoscope-api', 'Free Horoscope API', 'astrology', 'secondary', 'configured', null, null, 'Secondary only; upstream text ownership unclear.', true, false, false, false, '{"use":"secondary cross-check only"}'::jsonb),
  ('astronomy-engine', 'astronomy-engine', 'astronomy', 'primary', 'configured', 'https://github.com/cosinekitty/astronomy', 'https://github.com/cosinekitty/astronomy/blob/master/LICENSE.md', 'MIT-licensed local computation of sky facts.', false, false, false, false, '{"local":true,"use":"primary sky-fact computation and fallback"}'::jsonb),
  ('gdelt', 'GDELT DOC 2.0', 'news', 'discovery', 'configured', 'https://api.gdeltproject.org/api/v2/doc/doc', 'https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/', 'Discovery only, never sole verification; cite GDELT and observe rate limits.', true, false, false, false, '{"rate_limit":"one request per five seconds"}'::jsonb),
  ('publisher-rss', 'Publisher RSS feeds', 'news', 'primary', 'configured', null, null, 'Headline, link and summary only; no body republication.', true, false, false, false, '{"use":"primary discovery for Wire and Culture"}'::jsonb),
  ('nyc-congress', 'NYC Council and Congress.gov', 'government', 'primary', 'configured', null, null, 'Government primary sources; Congress key optional.', true, false, false, false, '{"congress_key_optional":true}'::jsonb),
  ('library-of-congress', 'Library of Congress', 'archive', 'primary', 'configured', 'https://www.loc.gov/apis/', 'https://www.loc.gov/legal/', 'Per-item rights only; rights gate required.', true, false, false, false, '{"rights_gate":"per-item"}'::jsonb),
  ('wikipedia-on-this-day', 'Wikipedia on-this-day', 'history', 'primary', 'configured', 'https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday', 'https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA lead source; original text required.', true, false, false, false, '{"use":"lead discovery, rewrite original copy"}'::jsonb),
  ('smithsonian', 'Smithsonian Open Access', 'archive_media', 'media', 'unconfigured', 'https://api.si.edu/openaccess/api/v1.0', 'https://www.si.edu/openaccess/devtools', 'CC0 media only; unconfigured until SI_API_KEY exists.', true, false, true, false, '{"required_secret":"SI_API_KEY"}'::jsonb),
  ('nasa', 'NASA APOD, images, EPIC and EONET', 'science_media', 'media', 'configured', 'https://api.nasa.gov/', 'https://www.nasa.gov/nasa-brand-center/images-and-media/', 'Per-asset rights; no insignia or endorsement. APOD waits for NASA_API_KEY; keyless feeds are configured.', true, false, true, false, '{"apod_state":"unconfigured_until_key","keyless_feeds":"configured","required_secret":"NASA_API_KEY"}'::jsonb),
  ('noaa', 'NOAA api.weather.gov and news RSS', 'weather_science', 'primary', 'configured', 'https://api.weather.gov/', 'https://www.weather.gov/documentation/services-web-api', 'Open data; identify the client.', true, false, false, false, '{"identify_client":true}'::jsonb),
  ('igdb', 'IGDB', 'games', 'excluded', 'unconfigured', 'https://api.igdb.com/', 'https://www.igdb.com/api', 'Commercial partnership required before use.', true, false, true, false, '{"blocked_until":"partner approval"}'::jsonb),
  ('musicbrainz', 'MusicBrainz', 'music_facts', 'facts', 'configured', 'https://musicbrainz.org/ws/2/', 'https://musicbrainz.org/doc/MusicBrainz_Database/License', 'CC0 core data only; no Cover Art Archive images.', true, false, false, false, '{"exclude":"Cover Art Archive images"}'::jsonb),
  ('nhtsa-vpic', 'NHTSA vPIC', 'vehicle_facts', 'facts', 'configured', 'https://vpic.nhtsa.dot.gov/api/', 'https://vpic.nhtsa.dot.gov/api/', 'Vehicle metadata only, no images.', false, false, false, false, '{"exclude":"images"}'::jsonb),
  ('art-institute-chicago', 'Art Institute of Chicago', 'art', 'media', 'configured', 'https://api.artic.edu/api/v1', 'https://api.artic.edu/docs/', 'Public-domain items only; description CC BY 4.0.', true, false, false, false, '{"rights_gate":"public-domain items only"}'::jsonb),
  ('met', 'The Met', 'art', 'media', 'configured', 'https://collectionapi.metmuseum.org/public/collection/v1', 'https://www.metmuseum.org/about-the-met/policies-and-documents/open-access', 'Public-domain objects only.', true, false, false, false, '{"rights_gate":"public-domain objects only"}'::jsonb),
  ('cleveland', 'Cleveland Museum of Art', 'art', 'media', 'configured', 'https://openaccess-api.clevelandart.org/api/artworks', 'https://openaccess-api.clevelandart.org/', 'CC0 only.', true, false, false, false, '{"rights_gate":"CC0 only"}'::jsonb),
  ('rijksmuseum', 'Rijksmuseum', 'art', 'media', 'configured', 'https://data.rijksmuseum.nl/', 'https://www.rijksmuseum.nl/en/research/conduct-research/data', 'Credit requested; verify per-object rights.', true, false, false, false, '{"rights_gate":"per-object"}'::jsonb),
  ('wikidata', 'Wikidata', 'facts', 'facts', 'configured', 'https://www.wikidata.org/w/api.php', 'https://creativecommons.org/publicdomain/zero/1.0/', 'CC0 facts.', false, false, false, false, '{}'::jsonb),
  ('wikimedia-commons', 'Wikimedia Commons', 'media', 'media', 'configured', 'https://commons.wikimedia.org/w/api.php', 'https://commons.wikimedia.org/wiki/Commons:Licensing', 'Per-file licence, author and source required.', true, false, false, false, '{"rights_gate":"per-file licence"}'::jsonb),
  ('openverse', 'Openverse', 'media', 'media', 'unconfigured', 'https://api.openverse.org/v1/', 'https://api.openverse.org/v1/', 'Commercial-permitting licences only; optional and unconfigured.', true, false, false, false, '{"licence_filter":"commercial-permitting only"}'::jsonb),
  ('pexels', 'Pexels', 'media', 'media', 'unconfigured', 'https://api.pexels.com/', 'https://www.pexels.com/license/', 'Licence allows broad use with restrictions; verify current terms before activation.', true, false, true, false, '{"required_secret":"PEXELS_API_KEY"}'::jsonb)
on conflict (key) do nothing;

insert into public.editorial_budget_limits(scope, account_id, period, limit_amount, soft_alert_fraction, hard_stop, status)
select 'account', ea.id, 'monthly', 6.00, 0.8, true, 'active'
from public.editorial_accounts ea
where not exists (
  select 1 from public.editorial_budget_limits existing
  where existing.account_id = ea.id and existing.period = 'monthly' and existing.status = 'active'
);

insert into public.editorial_budget_limits(scope, account_id, period, limit_amount, soft_alert_fraction, hard_stop, status)
select 'network', null, 'monthly', 50.00, 0.8, true, 'active'
where not exists (
  select 1 from public.editorial_budget_limits existing
  where existing.account_id is null and existing.scope = 'network' and existing.period = 'monthly' and existing.status = 'active'
);

insert into public.editorial_audit_log(actor_type, actor_id, action, entity_table, entity_id, after)
select 'migration', '20261129220000_ai_editorial_network', 'seed_paused_account', 'editorial_accounts', ea.id::text,
  jsonb_build_object('handle', ea.handle, 'status', ea.status, 'approval_mode', ea.approval_mode)
from public.editorial_accounts ea
where not exists (
  select 1 from public.editorial_audit_log existing
  where existing.actor_type = 'migration'
    and existing.actor_id = '20261129220000_ai_editorial_network'
    and existing.action = 'seed_paused_account'
    and existing.entity_table = 'editorial_accounts'
    and existing.entity_id = ea.id::text
);

commit;
