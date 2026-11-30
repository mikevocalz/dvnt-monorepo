-- Reconcile Studio global editorial controls with the applied editorial schema. Additive and repeatable.
begin;

create table if not exists public.editorial_system_settings (
  singleton_key text primary key default 'global',
  emergency_stop boolean not null default false,
  production_publishing_enabled boolean not null default false,
  paid_generation_enabled boolean not null default false,
  updated_by integer references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint editorial_system_settings_singleton_key_check check (singleton_key = 'global')
);

alter table public.editorial_system_settings
  add column if not exists singleton_key text;
alter table public.editorial_system_settings
  add column if not exists emergency_stop boolean;
alter table public.editorial_system_settings
  add column if not exists production_publishing_enabled boolean;
alter table public.editorial_system_settings
  add column if not exists paid_generation_enabled boolean;
alter table public.editorial_system_settings
  add column if not exists updated_by integer;
alter table public.editorial_system_settings
  add column if not exists created_at timestamptz;
alter table public.editorial_system_settings
  add column if not exists updated_at timestamptz;

alter table public.editorial_system_settings
  alter column singleton_key set default 'global';
alter table public.editorial_system_settings
  alter column emergency_stop set default false;
alter table public.editorial_system_settings
  alter column production_publishing_enabled set default false;
alter table public.editorial_system_settings
  alter column paid_generation_enabled set default false;
alter table public.editorial_system_settings
  alter column created_at set default now();
alter table public.editorial_system_settings
  alter column updated_at set default now();

alter table public.editorial_system_settings
  alter column singleton_key set not null;
alter table public.editorial_system_settings
  alter column emergency_stop set not null;
alter table public.editorial_system_settings
  alter column production_publishing_enabled set not null;
alter table public.editorial_system_settings
  alter column paid_generation_enabled set not null;
alter table public.editorial_system_settings
  alter column created_at set not null;
alter table public.editorial_system_settings
  alter column updated_at set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'editorial_system_settings_pkey'
      and conrelid = 'public.editorial_system_settings'::regclass
  ) then
    alter table public.editorial_system_settings
      add constraint editorial_system_settings_pkey primary key (singleton_key);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'editorial_system_settings_singleton_key_check'
      and conrelid = 'public.editorial_system_settings'::regclass
  ) then
    alter table public.editorial_system_settings
      add constraint editorial_system_settings_singleton_key_check check (singleton_key = 'global');
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'editorial_system_settings_updated_by_fkey'
      and conrelid = 'public.editorial_system_settings'::regclass
  ) then
    alter table public.editorial_system_settings
      add constraint editorial_system_settings_updated_by_fkey
      foreign key (updated_by) references public.users(id) on delete set null;
  end if;
end $$;

comment on table public.editorial_system_settings is 'Singleton global control plane for editorial emergency stop, production publishing and paid generation.';
comment on column public.editorial_system_settings.singleton_key is 'Only the value global is valid, making this table a singleton.';
comment on column public.editorial_system_settings.emergency_stop is 'When true, all editorial automation and publication must stop immediately.';
comment on column public.editorial_system_settings.production_publishing_enabled is 'Global production publication gate; per-account production flags are still required.';
comment on column public.editorial_system_settings.paid_generation_enabled is 'Global gate for generation operations that incur paid provider cost.';

create or replace trigger editorial_system_settings_touch_updated_at
before update on public.editorial_system_settings
for each row execute function public.editorial_touch_updated_at();

create or replace function public.editorial_system_settings_audit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.editorial_audit_log(
      actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
    ) values (
      'system', current_user, 'system_setting_created', 'editorial_system_settings',
      new.singleton_key, null, to_jsonb(new), '{}'::jsonb
    );
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.emergency_stop is distinct from new.emergency_stop
      or old.production_publishing_enabled is distinct from new.production_publishing_enabled
      or old.paid_generation_enabled is distinct from new.paid_generation_enabled then
      insert into public.editorial_audit_log(
        actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
      ) values (
        'system', current_user, 'system_setting_changed', 'editorial_system_settings',
        new.singleton_key, to_jsonb(old), to_jsonb(new),
        jsonb_build_object(
          'emergency_stop_changed', old.emergency_stop is distinct from new.emergency_stop,
          'production_publishing_enabled_changed', old.production_publishing_enabled is distinct from new.production_publishing_enabled,
          'paid_generation_enabled_changed', old.paid_generation_enabled is distinct from new.paid_generation_enabled
        )
      );
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into public.editorial_audit_log(
      actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
    ) values (
      'system', current_user, 'system_setting_deleted', 'editorial_system_settings',
      old.singleton_key, to_jsonb(old), null, '{}'::jsonb
    );
    return old;
  end if;

  return null;
end;
$$;

create or replace trigger editorial_system_settings_audit
after insert or update or delete on public.editorial_system_settings
for each row execute function public.editorial_system_settings_audit();

insert into public.editorial_system_settings(
  singleton_key, emergency_stop, production_publishing_enabled, paid_generation_enabled
) values ('global', false, false, false)
on conflict (singleton_key) do nothing;

alter table public.editorial_system_settings enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'editorial_system_settings'
      and policyname = 'editorial_system_settings_service_role_all'
  ) then
    execute $policy$
      create policy editorial_system_settings_service_role_all
      on public.editorial_system_settings
      for all
      to service_role
      using (true)
      with check (true)
    $policy$;
  end if;
end $$;

revoke all on table public.editorial_system_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.editorial_system_settings to service_role;

commit;

-- editorial_content generation idempotency assessment: no new uniqueness constraint is added here.
-- A natural key of account_id, editorial_date, kind and sign is not semantically unique because the
-- approved cadences permit multiple posts of the same kind for one account on one date, and sign is
-- null outside horoscope content. Enforcing that key could reject legitimate posts. The existing
-- partial index editorial_content_account_date_sign_key already protects sign-specific horoscope rows.
-- A true generation retry key needs a stable caller-supplied generation or operation key, or a content
-- hash stored at generation time. editorial_content has no such column, existing rows cannot be
-- backfilled with a trustworthy value, and a nullable partial unique index would leave those rows and
-- future keyless writes outside the constraint. editorial_jobs.idempotency_key remains the correct
-- retry boundary for generation jobs, so this migration does not force an unsafe constraint.
