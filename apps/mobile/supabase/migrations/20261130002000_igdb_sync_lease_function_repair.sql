-- Repair the two lease helpers missing from the production schema after the
-- partially repaired 20261130000000 migration history. Idempotent by design.
begin;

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

notify pgrst, 'reload schema';

commit;
