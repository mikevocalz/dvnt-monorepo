-- IGDB production metadata integration. Additive only.
-- Standard API metadata is enabled under the written production authorization recorded below.
-- Data dumps remain disabled because formal commercial partnership and dump access are still pending.
begin;

create extension if not exists pgcrypto;

create or replace function public.igdb_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.igdb_sync_runs (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action ~ '^[a-z][a-z0-9-]{1,80}$'),
  endpoint text check (endpoint is null or endpoint ~ '^[a-z][a-z0-9_]{1,80}$'),
  status text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed', 'skipped')),
  triggered_by text not null default 'edge_function',
  cursor_before jsonb not null default '{}'::jsonb,
  cursor_after jsonb not null default '{}'::jsonb,
  rows_fetched integer not null default 0 check (rows_fetched >= 0),
  rows_upserted integer not null default 0 check (rows_upserted >= 0),
  batches_completed integer not null default 0 check (batches_completed >= 0),
  error_code text,
  error_message text,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_sync_runs is 'Operational audit of IGDB synchronization runs. Never stores OAuth tokens, client secrets, request authorization headers or presigned URLs.';
create index if not exists idx_igdb_sync_runs_status_started on public.igdb_sync_runs(status, started_at desc);
create index if not exists idx_igdb_sync_runs_endpoint_started on public.igdb_sync_runs(endpoint, started_at desc) where endpoint is not null;

create table if not exists public.igdb_endpoint_sync_state (
  endpoint text primary key check (endpoint ~ '^[a-z][a-z0-9_]{1,80}$'),
  status text not null default 'idle' check (status in ('idle', 'running', 'healthy', 'degraded', 'disabled')),
  cursor jsonb not null default '{}'::jsonb check (jsonb_typeof(cursor) = 'object'),
  last_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_successful_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz,
  last_error_code text,
  last_error_message text,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  total_rows_upserted bigint not null default 0 check (total_rows_upserted >= 0),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_endpoint_sync_state is 'Incremental sync cursor and recovery state for each IGDB endpoint.';

create table if not exists public.igdb_endpoint_sync_history (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null check (endpoint ~ '^[a-z][a-z0-9_]{1,80}$'),
  run_id uuid references public.igdb_sync_runs(id) on delete set null,
  status text not null check (status in ('succeeded', 'partial', 'failed', 'skipped')),
  cursor_before jsonb not null default '{}'::jsonb,
  cursor_after jsonb not null default '{}'::jsonb,
  rows_fetched integer not null default 0 check (rows_fetched >= 0),
  rows_upserted integer not null default 0 check (rows_upserted >= 0),
  error_code text,
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
comment on table public.igdb_endpoint_sync_history is 'Per-endpoint sync checkpoints used for incremental recovery and operational review.';
create index if not exists idx_igdb_endpoint_sync_history_endpoint on public.igdb_endpoint_sync_history(endpoint, started_at desc);
create index if not exists idx_igdb_endpoint_sync_history_run on public.igdb_endpoint_sync_history(run_id);

create table if not exists public.igdb_sync_locks (
  lock_key text primary key check (lock_key ~ '^[a-z][a-z0-9-]{1,80}$'),
  run_id uuid not null references public.igdb_sync_runs(id) on delete cascade,
  endpoint text,
  acquired_at timestamptz not null default now(),
  expires_at timestamptz not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object')
);
comment on table public.igdb_sync_locks is 'Singleton lease that prevents overlapping outbound IGDB synchronization across edge isolates.';

create or replace function public.igdb_claim_sync_lease(
  p_run_id uuid,
  p_endpoint text default null,
  p_ttl_seconds integer default 600
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_ttl_seconds is null or p_ttl_seconds < 30 or p_ttl_seconds > 1800 then
    raise exception 'ttl seconds must be between 30 and 1800';
  end if;

  insert into public.igdb_sync_locks(lock_key, run_id, endpoint, expires_at)
  values ('global', p_run_id, nullif(btrim(coalesce(p_endpoint, '')), ''), now() + make_interval(secs => p_ttl_seconds))
  on conflict (lock_key) do update
    set run_id = excluded.run_id,
        endpoint = excluded.endpoint,
        acquired_at = now(),
        expires_at = excluded.expires_at,
        metadata = '{}'::jsonb
    where public.igdb_sync_locks.expires_at <= now();

  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

create or replace function public.igdb_release_sync_lease(p_run_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.igdb_sync_locks
  where lock_key = 'global'
    and run_id = p_run_id;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.igdb_claim_sync_lease(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.igdb_release_sync_lease(uuid) from public, anon, authenticated;
grant execute on function public.igdb_claim_sync_lease(uuid, text, integer) to service_role;
grant execute on function public.igdb_release_sync_lease(uuid) to service_role;

create table if not exists public.igdb_sync_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.igdb_sync_runs(id) on delete cascade,
  endpoint text,
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.-]{1,100}$'),
  severity text not null default 'info' check (severity in ('debug', 'info', 'warning', 'error')),
  message text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);
comment on table public.igdb_sync_events is 'Operational metrics and non-secret events for IGDB synchronization.';
create index if not exists idx_igdb_sync_events_run on public.igdb_sync_events(run_id, created_at desc);
create index if not exists idx_igdb_sync_events_type_created on public.igdb_sync_events(event_type, created_at desc);

create table if not exists public.igdb_games (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  summary text,
  storyline text,
  first_release_at timestamptz,
  rating numeric(6,3),
  rating_count integer check (rating_count is null or rating_count >= 0),
  aggregated_rating numeric(6,3),
  aggregated_rating_count integer check (aggregated_rating_count is null or aggregated_rating_count >= 0),
  total_rating numeric(6,3),
  total_rating_count integer check (total_rating_count is null or total_rating_count >= 0),
  popularity numeric,
  hypes integer check (hypes is null or hypes >= 0),
  follows integer check (follows is null or follows >= 0),
  status integer,
  category integer,
  version_parent_igdb_id bigint,
  parent_game_igdb_id bigint,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_games is 'Normalized production IGDB game metadata with the complete standard API payload retained for provenance.';
create index if not exists idx_igdb_games_lower_name on public.igdb_games(lower(name));
create index if not exists idx_igdb_games_slug on public.igdb_games(slug) where slug is not null;
create index if not exists idx_igdb_games_first_release on public.igdb_games(first_release_at) where first_release_at is not null;
create index if not exists idx_igdb_games_rating on public.igdb_games(rating_count desc, rating desc) where rating is not null and rating_count is not null;
create index if not exists idx_igdb_games_popularity on public.igdb_games(popularity desc) where popularity is not null;
create index if not exists idx_igdb_games_igdb_updated on public.igdb_games(igdb_updated_at);
create index if not exists idx_igdb_games_raw_gin on public.igdb_games using gin(raw_payload);

create table if not exists public.igdb_covers (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  image_id text,
  url text,
  width integer,
  height integer,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_covers is 'IGDB cover metadata. URLs are upstream media references only; no authenticated proxy credentials are stored.';
create index if not exists idx_igdb_covers_game on public.igdb_covers(game_id) where game_id is not null;

create table if not exists public.igdb_screenshots (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  image_id text,
  url text,
  width integer,
  height integer,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_screenshots is 'IGDB screenshot metadata. URLs are upstream media references only; no authenticated proxy credentials are stored.';
create index if not exists idx_igdb_screenshots_game on public.igdb_screenshots(game_id) where game_id is not null;

create table if not exists public.igdb_artworks (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  image_id text,
  url text,
  width integer,
  height integer,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_artworks is 'IGDB artwork metadata. URLs are upstream media references only; no authenticated proxy credentials are stored.';
create index if not exists idx_igdb_artworks_game on public.igdb_artworks(game_id) where game_id is not null;

create table if not exists public.igdb_platforms (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  abbreviation text,
  generation integer,
  summary text,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_platforms_lower_name on public.igdb_platforms(lower(name));
create index if not exists idx_igdb_platforms_slug on public.igdb_platforms(slug) where slug is not null;

create table if not exists public.igdb_genres (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_genres_lower_name on public.igdb_genres(lower(name));
create index if not exists idx_igdb_genres_slug on public.igdb_genres(slug) where slug is not null;

create table if not exists public.igdb_franchises (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_franchises_lower_name on public.igdb_franchises(lower(name));
create index if not exists idx_igdb_franchises_slug on public.igdb_franchises(slug) where slug is not null;

create table if not exists public.igdb_collections (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_collections_lower_name on public.igdb_collections(lower(name));
create index if not exists idx_igdb_collections_slug on public.igdb_collections(slug) where slug is not null;

create table if not exists public.igdb_characters (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  description text,
  gender integer,
  species integer,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_characters_lower_name on public.igdb_characters(lower(name));
create index if not exists idx_igdb_characters_slug on public.igdb_characters(slug) where slug is not null;

create table if not exists public.igdb_companies (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  description text,
  country integer,
  start_date timestamptz,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_companies_lower_name on public.igdb_companies(lower(name));
create index if not exists idx_igdb_companies_slug on public.igdb_companies(slug) where slug is not null;

create table if not exists public.igdb_involved_companies (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  company_id bigint,
  developer boolean,
  publisher boolean,
  porting boolean,
  supporting boolean,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_involved_companies is 'Normalized IGDB involved-company relation payload used as the authoritative game-company role source.';
create index if not exists idx_igdb_involved_companies_game on public.igdb_involved_companies(game_id) where game_id is not null;
create index if not exists idx_igdb_involved_companies_company on public.igdb_involved_companies(company_id) where company_id is not null;
create index if not exists idx_igdb_involved_companies_igdb_updated on public.igdb_involved_companies(igdb_updated_at);

create table if not exists public.igdb_release_dates (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  platform_id bigint,
  release_at timestamptz,
  release_date date,
  human text,
  release_month integer check (release_month is null or release_month between 1 and 12),
  release_year integer,
  region integer,
  status integer,
  category integer,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_release_dates_game on public.igdb_release_dates(game_id) where game_id is not null;
create index if not exists idx_igdb_release_dates_platform on public.igdb_release_dates(platform_id) where platform_id is not null;
create index if not exists idx_igdb_release_dates_release_at on public.igdb_release_dates(release_at) where release_at is not null;

create table if not exists public.igdb_game_videos (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  name text,
  video_id text,
  playback_url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.igdb_game_videos is 'IGDB video metadata with public playback URLs only.';
create index if not exists idx_igdb_game_videos_game on public.igdb_game_videos(game_id) where game_id is not null;

create table if not exists public.igdb_themes (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_themes_lower_name on public.igdb_themes(lower(name));
create index if not exists idx_igdb_themes_slug on public.igdb_themes(slug) where slug is not null;

create table if not exists public.igdb_game_modes (
  igdb_id bigint primary key check (igdb_id > 0),
  slug text,
  name text not null,
  name_lower text generated always as (lower(name)) stored,
  url text,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_game_modes_lower_name on public.igdb_game_modes(lower(name));
create index if not exists idx_igdb_game_modes_slug on public.igdb_game_modes(slug) where slug is not null;

create table if not exists public.igdb_external_games (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  external_category integer,
  external_media integer,
  name text,
  uid text,
  url text,
  year integer,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_external_games_game on public.igdb_external_games(game_id) where game_id is not null;
create index if not exists idx_igdb_external_games_uid on public.igdb_external_games(external_category, uid) where uid is not null;

create table if not exists public.igdb_websites (
  igdb_id bigint primary key check (igdb_id > 0),
  game_id bigint,
  category integer,
  trusted boolean,
  url text not null,
  igdb_created_at timestamptz,
  igdb_updated_at timestamptz,
  checksum text,
  payload_checksum text not null,
  raw_payload jsonb not null check (jsonb_typeof(raw_payload) = 'object'),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_igdb_websites_game on public.igdb_websites(game_id) where game_id is not null;
create index if not exists idx_igdb_websites_category on public.igdb_websites(category) where category is not null;

-- Many-to-many relations extracted from game payloads. These are intentionally soft
-- relations without foreign keys so endpoints can be independently backfilled in any order.
create table if not exists public.igdb_game_platforms (
  game_id bigint not null check (game_id > 0),
  platform_id bigint not null check (platform_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, platform_id)
);
create index if not exists idx_igdb_game_platforms_platform on public.igdb_game_platforms(platform_id);

create table if not exists public.igdb_game_genres (
  game_id bigint not null check (game_id > 0),
  genre_id bigint not null check (genre_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, genre_id)
);
create index if not exists idx_igdb_game_genres_genre on public.igdb_game_genres(genre_id);

create table if not exists public.igdb_game_franchises (
  game_id bigint not null check (game_id > 0),
  franchise_id bigint not null check (franchise_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, franchise_id)
);
create index if not exists idx_igdb_game_franchises_franchise on public.igdb_game_franchises(franchise_id);

create table if not exists public.igdb_game_collections (
  game_id bigint not null check (game_id > 0),
  collection_id bigint not null check (collection_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, collection_id)
);
create index if not exists idx_igdb_game_collections_collection on public.igdb_game_collections(collection_id);

create table if not exists public.igdb_game_characters (
  game_id bigint not null check (game_id > 0),
  character_id bigint not null check (character_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, character_id)
);
create index if not exists idx_igdb_game_characters_character on public.igdb_game_characters(character_id);

create table if not exists public.igdb_game_companies (
  game_id bigint not null check (game_id > 0),
  company_id bigint not null check (company_id > 0),
  involved_company_id bigint,
  developer boolean,
  publisher boolean,
  porting boolean,
  supporting boolean,
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, company_id)
);
create index if not exists idx_igdb_game_companies_company on public.igdb_game_companies(company_id);

create table if not exists public.igdb_game_themes (
  game_id bigint not null check (game_id > 0),
  theme_id bigint not null check (theme_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, theme_id)
);
create index if not exists idx_igdb_game_themes_theme on public.igdb_game_themes(theme_id);

create table if not exists public.igdb_game_game_modes (
  game_id bigint not null check (game_id > 0),
  game_mode_id bigint not null check (game_mode_id > 0),
  sync_run_id uuid references public.igdb_sync_runs(id) on delete set null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, game_mode_id)
);
create index if not exists idx_igdb_game_game_modes_mode on public.igdb_game_game_modes(game_mode_id);

-- The project has no pg_trgm extension today. Plain lower(name) btree indexes above are the
-- portable search baseline. If pg_trgm already exists in a future environment, add matching
-- trigram indexes without installing or requiring the extension here.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_extension where extname = 'pg_trgm') then
    foreach v_table in array array[
      'igdb_games', 'igdb_platforms', 'igdb_genres', 'igdb_franchises', 'igdb_collections',
      'igdb_characters', 'igdb_companies', 'igdb_themes', 'igdb_game_modes'
    ] loop
      execute format(
        'create index if not exists %I on public.%I using gin (lower(name) gin_trgm_ops)',
        'idx_' || v_table || '_lower_name_trgm',
        v_table
      );
    end loop;
  end if;
end $$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'igdb_sync_runs', 'igdb_endpoint_sync_state', 'igdb_endpoint_sync_history', 'igdb_sync_locks', 'igdb_sync_events',
    'igdb_games', 'igdb_covers', 'igdb_screenshots', 'igdb_artworks', 'igdb_platforms',
    'igdb_genres', 'igdb_franchises', 'igdb_collections', 'igdb_characters', 'igdb_companies',
    'igdb_involved_companies', 'igdb_release_dates', 'igdb_game_videos', 'igdb_themes', 'igdb_game_modes', 'igdb_external_games',
    'igdb_websites', 'igdb_game_platforms', 'igdb_game_genres', 'igdb_game_franchises',
    'igdb_game_collections', 'igdb_game_characters', 'igdb_game_companies', 'igdb_game_themes',
    'igdb_game_game_modes'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on table public.%I from public, anon, authenticated', v_table);
    execute format('grant select, insert, update, delete on table public.%I to service_role', v_table);

    if not exists (
      select 1 from pg_policies
      where schemaname = 'public'
        and tablename = v_table
        and policyname = v_table || '_service_role_all'
    ) then
      execute format(
        'create policy %I on public.%I for all to service_role using (true) with check (true)',
        v_table || '_service_role_all',
        v_table
      );
    end if;
  end loop;

  foreach v_table in array array[
    'igdb_games', 'igdb_covers', 'igdb_screenshots', 'igdb_artworks', 'igdb_platforms',
    'igdb_genres', 'igdb_franchises', 'igdb_collections', 'igdb_characters', 'igdb_companies',
    'igdb_involved_companies', 'igdb_release_dates', 'igdb_game_videos', 'igdb_themes', 'igdb_game_modes', 'igdb_external_games',
    'igdb_websites', 'igdb_game_platforms', 'igdb_game_genres', 'igdb_game_franchises',
    'igdb_game_collections', 'igdb_game_characters', 'igdb_game_companies', 'igdb_game_themes',
    'igdb_game_game_modes'
  ] loop
    execute format('grant select on table public.%I to authenticated', v_table);
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public'
        and tablename = v_table
        and policyname = v_table || '_authenticated_read'
    ) then
      execute format(
        'create policy %I on public.%I for select to authenticated using (true)',
        v_table || '_authenticated_read',
        v_table
      );
    end if;
  end loop;
end $$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'igdb_sync_runs', 'igdb_endpoint_sync_state',
    'igdb_games', 'igdb_covers', 'igdb_screenshots', 'igdb_artworks', 'igdb_platforms',
    'igdb_genres', 'igdb_franchises', 'igdb_collections', 'igdb_characters', 'igdb_companies',
    'igdb_involved_companies', 'igdb_release_dates', 'igdb_game_videos', 'igdb_themes', 'igdb_game_modes', 'igdb_external_games',
    'igdb_websites', 'igdb_game_platforms', 'igdb_game_genres', 'igdb_game_franchises',
    'igdb_game_collections', 'igdb_game_characters', 'igdb_game_companies', 'igdb_game_themes',
    'igdb_game_game_modes'
  ] loop
    execute format(
      'create or replace trigger %I before update on public.%I for each row execute function public.igdb_touch_updated_at()',
      v_table || '_touch_updated_at',
      v_table
    );
  end loop;
end $$;

insert into public.editorial_sources(
  key, provider, category, role, state, endpoint_url, terms_url, reuse_policy,
  attribution_required, verbatim_allowed, requires_api_key, enabled, config
) values (
  'igdb',
  'IGDB',
  'games',
  'facts',
  'configured',
  'https://api-docs.igdb.com/',
  'https://www.igdb.com/api',
  'Production metadata use only under the November 30, 2026 written authorization. Attribution required. No verbatim editorial copy and no data dumps until formal access is granted.',
  true,
  false,
  true,
  true,
  jsonb_build_object(
    'use', 'production game metadata through the IGDB standard API only',
    'production_authorization', jsonb_build_object(
      'written_authorization_date', '2026-11-30',
      'scope', 'production metadata synchronization through documented IGDB v4 standard API endpoints',
      'commercial_partnership_status', 'waitlisted/pending'
    ),
    'attribution_required', true,
    'data_dumps_enabled', false,
    'data_dumps_access', 'formal access required; do not call /dumps while disabled',
    'required_env', jsonb_build_array('TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET'),
    'media_policy', 'store upstream media URLs only; never store or expose proxy credentials'
  )
)
on conflict (key) do update set
  provider = excluded.provider,
  category = excluded.category,
  role = excluded.role,
  state = excluded.state,
  endpoint_url = excluded.endpoint_url,
  terms_url = excluded.terms_url,
  reuse_policy = excluded.reuse_policy,
  attribution_required = excluded.attribution_required,
  verbatim_allowed = excluded.verbatim_allowed,
  requires_api_key = excluded.requires_api_key,
  enabled = excluded.enabled,
  config = coalesce(public.editorial_sources.config, '{}'::jsonb) || excluded.config;

insert into public.igdb_endpoint_sync_state(endpoint, status, metadata)
values
  ('games', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('covers', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('screenshots', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('artworks', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('platforms', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('genres', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('franchises', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('collections', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('characters', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('companies', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('involved_companies', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('release_dates', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('game_videos', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('themes', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('game_modes', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('external_games', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb),
  ('websites', 'idle', '{"seeded_by":"20261130000000_igdb_production_integration"}'::jsonb)
on conflict (endpoint) do nothing;

commit;
