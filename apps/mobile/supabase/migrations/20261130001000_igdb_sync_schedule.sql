-- Scheduled server-side IGDB synchronization. Additive only.
-- Requires Vault secrets IGDB_SYNC_URL and EDITORIAL_CRON_SECRET. The sync URL must
-- identify the deployed igdb-sync edge function. No credential value is stored in SQL.
begin;

create or replace function public.cron_igdb_sync_request(p_body jsonb)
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
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    raise warning 'cron_igdb_sync_request: body must be a json object';
    return;
  end if;

  select count(*) into v_secret_count
  from vault.decrypted_secrets
  where name = 'EDITORIAL_CRON_SECRET';
  select count(*) into v_url_count
  from vault.decrypted_secrets
  where name = 'IGDB_SYNC_URL';

  if v_secret_count <> 1 or v_url_count <> 1 then
    raise warning 'cron_igdb_sync_request: EDITORIAL_CRON_SECRET or IGDB_SYNC_URL missing or ambiguous';
    return;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'EDITORIAL_CRON_SECRET'
  limit 1;
  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = 'IGDB_SYNC_URL'
  limit 1;

  if nullif(btrim(coalesce(v_secret, '')), '') is null or nullif(btrim(coalesce(v_url, '')), '') is null then
    raise warning 'cron_igdb_sync_request: EDITORIAL_CRON_SECRET or IGDB_SYNC_URL empty';
    return;
  end if;

  if v_url !~ '^https://[^/]+/functions/v1/igdb-sync/?$' then
    raise warning 'cron_igdb_sync_request: IGDB_SYNC_URL must be the HTTPS igdb-sync edge function URL';
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := p_body,
    timeout_milliseconds := 10000
  );
end;
$$;

create or replace function public.cron_igdb_editorial_priority_sync()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.cron_igdb_sync_request(jsonb_build_object(
    'action', 'sync-editorial-priority',
    'limit', 25
  ));
end;
$$;

create or replace function public.cron_igdb_catalog_incremental_sync()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.cron_igdb_sync_request(jsonb_build_object(
    'action', 'sync-catalog',
    'mode', 'incremental',
    'max_pages', 1,
    'batch_size', 200
  ));
end;
$$;

revoke all on function public.cron_igdb_sync_request(jsonb) from public, anon, authenticated;
revoke all on function public.cron_igdb_editorial_priority_sync() from public, anon, authenticated;
revoke all on function public.cron_igdb_catalog_incremental_sync() from public, anon, authenticated;
grant execute on function public.cron_igdb_sync_request(jsonb) to service_role;
grant execute on function public.cron_igdb_editorial_priority_sync() to service_role;
grant execute on function public.cron_igdb_catalog_incremental_sync() to service_role;

do $cron$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    begin
      execute $$select cron.unschedule('igdb-editorial-priority-sync')$$;
    exception
      when others then null;
    end;
    begin
      execute $$select cron.unschedule('igdb-catalog-incremental-sync')$$;
    exception
      when others then null;
    end;

    execute $$select cron.schedule(
      'igdb-editorial-priority-sync',
      '7,27,47 * * * *',
      'select public.cron_igdb_editorial_priority_sync();'
    )$$;
    execute $$select cron.schedule(
      'igdb-catalog-incremental-sync',
      '23 4 * * *',
      'select public.cron_igdb_catalog_incremental_sync();'
    )$$;
  else
    raise warning 'pg_cron schedule function unavailable; IGDB synchronization not scheduled';
  end if;
end $cron$;

commit;
