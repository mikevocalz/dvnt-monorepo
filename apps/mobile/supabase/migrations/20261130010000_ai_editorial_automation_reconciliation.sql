-- Reconcile editorial automation activation, bootstrap, recurrence and global stop enforcement.
-- Additive and repeatable. This migration does not activate accounts or enable production publishing.
begin;

-- Future generation writes can converge on a stable operation key. Existing rows stay null;
-- metadata-only rows are still readable through the worker fallback and are not backfilled here.
alter table public.editorial_content
  add column if not exists generation_operation_key text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'editorial_content_generation_operation_key_check'
      and conrelid = 'public.editorial_content'::regclass
  ) then
    alter table public.editorial_content
      add constraint editorial_content_generation_operation_key_check
      check (generation_operation_key is null or generation_operation_key ~ '^[a-zA-Z0-9_-]{8,120}$');
  end if;
end $$;

create unique index if not exists editorial_content_generation_operation_key
  on public.editorial_content(account_id, generation_operation_key)
  where generation_operation_key is not null;

comment on column public.editorial_content.generation_operation_key is
  'Nullable generation retry key. New generation writes use the job idempotency key; pre-existing rows are intentionally not backfilled.';

-- Map aggregate editorial_sources seed rows to the concrete registry adapters they represent.
-- Keys not listed here are already concrete adapter ids.
create or replace function public.editorial_source_adapter_ids(p_source_key text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_source_key
    when 'nasa' then array['nasa-images', 'nasa-epic', 'nasa-eonet', 'nasa-apod']::text[]
    when 'nyc-congress' then array['nyc-council-rss', 'congress-gov']::text[]
    when 'noaa' then array['noaa-weather', 'noaa-rss']::text[]
    else array[p_source_key]::text[]
  end;
$$;

-- Deterministic automation bootstrap. pg_cron invokes this once per minute through
-- cron_editorial_dispatcher, and account activation invokes it once in the same transaction.
-- Plan jobs recur once per hour per active account. Ingest jobs recur once per hour per
-- configured enabled source adapter and are assigned to one deterministic active account only
-- because editorial_jobs.account_id is non-null. That account is a queue owner, not a source
-- assignment; account-specific editorial source assignment remains intentionally absent.
create or replace function public.editorial_bootstrap_automation()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_hour timestamptz := date_trunc('hour', now());
  v_hour_key text := to_char(date_trunc('hour', now()) at time zone 'UTC', 'YYYYMMDDHH24');
  v_emergency_stop boolean;
  v_paid_generation boolean;
  v_plan_count integer := 0;
  v_ingest_count integer := 0;
  v_skip text := null;
begin
  if to_regclass('public.editorial_system_settings') is null then
    return jsonb_build_object(
      'planJobsInserted', 0,
      'ingestJobsInserted', 0,
      'skipped', 'system_settings_missing'
    );
  end if;

  select s.emergency_stop, s.paid_generation_enabled
    into v_emergency_stop, v_paid_generation
  from public.editorial_system_settings s
  where s.singleton_key = 'global';

  if v_emergency_stop is null then
    v_skip := 'system_settings_row_missing';
  elsif v_emergency_stop then
    v_skip := 'emergency_stop';
  end if;

  if v_skip is not null then
    return jsonb_build_object(
      'planJobsInserted', 0,
      'ingestJobsInserted', 0,
      'skipped', v_skip
    );
  end if;

  if v_paid_generation is true then
    with active_accounts as (
      select ea.id, ea.timezone
      from public.editorial_accounts ea
      where ea.status = 'active'
        and exists (
          select 1
          from public.editorial_schedules es
          where es.account_id = ea.id
            and es.status = 'active'
            and es.valid_from <= v_now
            and (es.valid_until is null or es.valid_until > v_now)
        )
    ), inserted as (
      insert into public.editorial_jobs(
        account_id, content_id, schedule_id, job_type, status, run_at, publish_at,
        fresh_until, expires_at, idempotency_key, payload, input, priority
      )
      select
        aa.id,
        null,
        null,
        'plan',
        'pending',
        v_now + interval '2 minutes',
        v_now + interval '1 hour',
        v_now + interval '2 hours',
        v_now + interval '2 hours',
        'edplan_' || substr(md5(aa.id::text || '|' || v_hour_key), 1, 32),
        jsonb_build_object(
          'scope', 'account',
          'bootstrap', 'editorial_bootstrap_automation',
          'recurrence', 'hourly',
          'planningHour', v_hour,
          'editorialDate', (v_now at time zone coalesce(nullif(aa.timezone, ''), 'America/New_York'))::date::text
        ),
        jsonb_build_object(
          'scope', 'account',
          'planningHour', v_hour
        ),
        90
      from active_accounts aa
      on conflict (idempotency_key) do nothing
      returning id
    )
    select count(*) into v_plan_count from inserted;
  end if;

  with active_accounts as (
    select ea.id,
           row_number() over (order by ea.id) as assignment,
           count(*) over () as assignment_count
    from public.editorial_accounts ea
    where ea.status = 'active'
  ), enabled_sources as (
    select es.id as source_row_id,
           es.key as source_key,
           adapter_id,
           row_number() over (order by es.key, adapter_id) as assignment
    from public.editorial_sources es
    cross join lateral unnest(public.editorial_source_adapter_ids(es.key)) as adapter_rows(adapter_id)
    where es.enabled is true
      and es.state = 'configured'
      and es.role <> 'excluded'
  ), assignments as (
    select aa.id as account_id,
           ns.source_row_id,
           ns.source_key,
           ns.adapter_id
    from enabled_sources ns
    join active_accounts aa
      on aa.assignment = ((ns.assignment - 1) % aa.assignment_count) + 1
  ), inserted as (
    insert into public.editorial_jobs(
      account_id, content_id, schedule_id, job_type, status, run_at, publish_at,
      fresh_until, expires_at, idempotency_key, payload, input, priority
    )
    select
      assignments.account_id,
      null,
      null,
      'ingest',
      'pending',
      v_now,
      v_now + interval '15 minutes',
      v_now + interval '45 minutes',
      v_now + interval '45 minutes',
      'eding_' || substr(md5(assignments.source_key || '|' || assignments.adapter_id || '|' || v_hour_key), 1, 32),
      jsonb_build_object(
        'bootstrap', 'editorial_bootstrap_automation',
        'recurrence', 'hourly',
        'ingestHour', v_hour,
        'adapterId', assignments.adapter_id,
        'registrySourceId', assignments.adapter_id,
        'editorialSourceKey', assignments.source_key,
        'editorialSourceId', assignments.source_row_id,
        'queueOwner', 'deterministic_active_account',
        'sourceAssignment', 'unassigned_network_ingest'
      ),
      jsonb_build_object(
        'adapterId', assignments.adapter_id,
        'editorialSourceKey', assignments.source_key,
        'editorialSourceId', assignments.source_row_id,
        'ingestHour', v_hour
      ),
      80
    from assignments
    on conflict (idempotency_key) do nothing
    returning id
  )
  select count(*) into v_ingest_count from inserted;

  if v_plan_count > 0 or v_ingest_count > 0 then
    insert into public.editorial_audit_log(
      actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
    ) values (
      'system',
      'editorial_bootstrap_automation',
      'automation_jobs_bootstrapped',
      'editorial_jobs',
      null,
      null,
      jsonb_build_object(
        'planJobsInserted', v_plan_count,
        'ingestJobsInserted', v_ingest_count,
        'planningHour', v_hour
      ),
      jsonb_build_object('recurrence', 'hourly', 'sourceAssignment', 'unassigned_network_ingest')
    );
  end if;

  return jsonb_build_object(
    'planJobsInserted', v_plan_count,
    'ingestJobsInserted', v_ingest_count,
    'planningSkipped', case when v_paid_generation is true then false else true end
  );
exception
  when others then
    raise warning 'editorial_bootstrap_automation failed safely: %', sqlerrm;
    return jsonb_build_object(
      'planJobsInserted', 0,
      'ingestJobsInserted', 0,
      'skipped', 'bootstrap_error'
    );
end;
$$;

revoke all on function public.editorial_bootstrap_automation() from public, anon, authenticated;
grant execute on function public.editorial_bootstrap_automation() to service_role;

-- Keep schedule state coordinated with account state. Accounts remain paused by default;
-- only an explicit transition to active activates currently paused schedules, and moving an
-- account out of active pauses its active schedules again.
create or replace function public.editorial_sync_schedules_with_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer := 0;
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    update public.editorial_schedules es
    set status = 'active',
        updated_at = now()
    where es.account_id = new.id
      and es.status = 'paused'
      and (es.valid_until is null or es.valid_until > now());
    get diagnostics v_changed = row_count;

    if v_changed > 0 then
      insert into public.editorial_audit_log(
        actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
      ) values (
        'system', current_user, 'schedules_activated_with_account', 'editorial_accounts', new.id::text,
        jsonb_build_object('status', case when tg_op = 'INSERT' then null else old.status end),
        jsonb_build_object('status', new.status),
        jsonb_build_object('scheduleCount', v_changed)
      );
    end if;

    perform public.editorial_bootstrap_automation();
  elsif new.status in ('paused', 'suspended') and tg_op = 'UPDATE' and old.status is distinct from new.status then
    update public.editorial_schedules es
    set status = 'paused',
        updated_at = now()
    where es.account_id = new.id
      and es.status = 'active';
    get diagnostics v_changed = row_count;

    if v_changed > 0 then
      insert into public.editorial_audit_log(
        actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
      ) values (
        'system', current_user, 'schedules_paused_with_account', 'editorial_accounts', new.id::text,
        jsonb_build_object('status', old.status),
        jsonb_build_object('status', new.status),
        jsonb_build_object('scheduleCount', v_changed)
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists editorial_accounts_sync_schedules on public.editorial_accounts;
create trigger editorial_accounts_sync_schedules
after insert or update of status on public.editorial_accounts
for each row execute function public.editorial_sync_schedules_with_account();

-- Enforce the global emergency stop before any row is locked or claimed. A missing settings
-- row is fail-closed. Account activation remains a separate claim condition.
create or replace function public.editorial_claim_jobs(p_limit integer default 5)
returns setof public.editorial_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emergency_stop boolean;
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100';
  end if;

  if to_regclass('public.editorial_system_settings') is null then
    raise warning 'editorial_claim_jobs: editorial_system_settings missing; no jobs claimed';
    return;
  end if;

  select s.emergency_stop into v_emergency_stop
  from public.editorial_system_settings s
  where s.singleton_key = 'global';

  if v_emergency_stop is null then
    raise warning 'editorial_claim_jobs: global settings row missing; no jobs claimed';
    return;
  end if;
  if v_emergency_stop is true then
    return;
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

revoke all on function public.editorial_claim_jobs(integer) from public, anon, authenticated;
grant execute on function public.editorial_claim_jobs(integer) to service_role;

-- pg_cron calls the Edge dispatcher, not the web worker. Prefer the explicit dispatcher URL.
-- EDITORIAL_WORKER_URL remains a legacy fallback so an existing Vault deployment does not
-- break before the operator adds EDITORIAL_DISPATCHER_URL.
create or replace function public.cron_editorial_dispatcher()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_count integer;
  v_dispatcher_url_count integer;
  v_legacy_url_count integer;
  v_secret text;
  v_url text;
  v_url_name text;
begin
  perform public.editorial_bootstrap_automation();

  select count(*) into v_secret_count
  from vault.decrypted_secrets
  where name = 'EDITORIAL_CRON_SECRET';
  select count(*) into v_dispatcher_url_count
  from vault.decrypted_secrets
  where name = 'EDITORIAL_DISPATCHER_URL';
  select count(*) into v_legacy_url_count
  from vault.decrypted_secrets
  where name = 'EDITORIAL_WORKER_URL';

  if v_dispatcher_url_count = 1 then
    v_url_name := 'EDITORIAL_DISPATCHER_URL';
  elsif v_dispatcher_url_count = 0 and v_legacy_url_count = 1 then
    v_url_name := 'EDITORIAL_WORKER_URL';
  else
    raise warning 'cron_editorial_dispatcher: EDITORIAL_DISPATCHER_URL missing or ambiguous; legacy EDITORIAL_WORKER_URL fallback unavailable';
    return;
  end if;

  if v_secret_count <> 1 then
    raise warning 'cron_editorial_dispatcher: EDITORIAL_CRON_SECRET missing or ambiguous';
    return;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'EDITORIAL_CRON_SECRET'
  limit 1;
  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = v_url_name
  limit 1;

  if nullif(btrim(coalesce(v_secret, '')), '') is null or nullif(btrim(coalesce(v_url, '')), '') is null then
    raise warning 'cron_editorial_dispatcher: EDITORIAL_CRON_SECRET or % empty', v_url_name;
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

-- Reconcile any databases that already had active accounts before this trigger existed.
-- Paused accounts and paused schedules are untouched.
update public.editorial_schedules es
set status = 'active',
    updated_at = now()
from public.editorial_accounts ea
where ea.id = es.account_id
  and ea.status = 'active'
  and es.status = 'paused'
  and (es.valid_until is null or es.valid_until > now());

update public.editorial_schedules es
set status = 'paused',
    updated_at = now()
from public.editorial_accounts ea
where ea.id = es.account_id
  and ea.status in ('paused', 'suspended')
  and es.status = 'active';

-- Bootstrap once at migration time. With the seeded launch state this inserts nothing because
-- every account remains paused.
select public.editorial_bootstrap_automation();

commit;
