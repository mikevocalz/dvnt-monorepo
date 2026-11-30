"""Apply the editorial control reconciliation migration to disposable socket-only PostgreSQL."""
from pathlib import Path
import glob
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BASE_MIGRATION = ROOT / "migrations/20261129220000_ai_editorial_network.sql"
MIGRATION = ROOT / "migrations/20261129230000_ai_editorial_control_reconciliation.sql"

FIXTURE = r"""
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema vault;
create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
create schema net;
create table net.http_requests(
  id bigint generated always as identity primary key,
  url text,
  headers jsonb,
  body jsonb,
  timeout_milliseconds integer
);
create function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 1000
) returns bigint language plpgsql as $$
declare
  v_id bigint;
begin
  insert into net.http_requests(url, headers, body, timeout_milliseconds)
  values(http_post.url, http_post.headers, http_post.body, http_post.timeout_milliseconds)
  returning id into v_id;
  return v_id;
end;
$$;
create schema cron;
create table cron.job(
  jobid bigint generated always as identity primary key,
  jobname text unique,
  schedule text,
  command text
);
create function cron.schedule(jobname text, schedule text, command text)
returns bigint language plpgsql as $$
declare
  v_id bigint;
begin
  insert into cron.job(jobname, schedule, command)
  values(schedule.jobname, schedule.schedule, schedule.command)
  returning jobid into v_id;
  return v_id;
end;
$$;
create function cron.unschedule(jobname text)
returns boolean language plpgsql as $$
begin
  delete from cron.job j where j.jobname = unschedule.jobname;
  return true;
end;
$$;
create table public.users(
  id integer generated always as identity primary key,
  username varchar not null unique,
  first_name varchar,
  email varchar not null unique,
  bio varchar,
  auth_id text,
  account_kind text,
  zodiac_sign text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
"""


def run(*args, check=True):
    result = subprocess.run(args, text=True, capture_output=True)
    if check and result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result


def postgres_binary(name):
    roots = sorted(glob.glob("/opt/homebrew/opt/postgresql@*/bin"), reverse=True)
    roots += sorted(glob.glob("/usr/lib/postgresql/*/bin"), reverse=True)
    for root in roots:
        candidate = Path(root) / name
        if candidate.exists():
            return str(candidate)
    return shutil.which(name)


initdb = postgres_binary("initdb")
pg_ctl = postgres_binary("pg_ctl")
psql = postgres_binary("psql")
if not initdb or not pg_ctl or not psql:
    raise RuntimeError("PostgreSQL initdb, pg_ctl and psql are required")

with tempfile.TemporaryDirectory(prefix="dvnt-editorial-control-db-", dir="/tmp") as tmp:
    data = str(Path(tmp) / "data")
    run(initdb, "-D", data, "-A", "trust", "--no-locale", "-U", "postgres")
    run(pg_ctl, "-D", data, "-l", str(Path(tmp) / "server.log"), "-o", f"-k {tmp} -c listen_addresses=''", "-w", "start")

    try:
        def sql(query):
            result = run(psql, "-X", "-h", tmp, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-c", query)
            return result.stdout.strip()

        def sql_error(query):
            result = run(psql, "-X", "-h", tmp, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-c", query, check=False)
            assert result.returncode != 0, query
            return result.stderr

        sql(FIXTURE)
        sql(BASE_MIGRATION.read_text())
        migration = MIGRATION.read_text()
        sql(migration)
        sql(migration)

        columns = sql("""
          select string_agg(column_name, ',' order by ordinal_position)
          from information_schema.columns
          where table_schema='public' and table_name='editorial_system_settings'
        """)
        assert columns == "singleton_key,emergency_stop,production_publishing_enabled,paid_generation_enabled,updated_by,created_at,updated_at", columns
        assert sql("select count(*) from public.editorial_system_settings") == "1"
        assert sql("""
          select singleton_key, emergency_stop, production_publishing_enabled, paid_generation_enabled
          from public.editorial_system_settings
        """) == "global|f|f|f"
        assert sql("""
          select count(*)
          from pg_constraint
          where conrelid='public.editorial_system_settings'::regclass
            and conname='editorial_system_settings_pkey'
            and contype='p'
        """) == "1"
        singleton_check = sql("""
          select pg_get_constraintdef(oid)
          from pg_constraint
          where conrelid='public.editorial_system_settings'::regclass
            and conname='editorial_system_settings_singleton_key_check'
        """)
        assert "global" in singleton_check
        assert "violates check constraint" in sql_error("""
          insert into public.editorial_system_settings(singleton_key) values ('other')
        """)
        assert "duplicate key value" in sql_error("""
          insert into public.editorial_system_settings(singleton_key) values ('global')
        """)

        assert sql("""
          select relrowsecurity
          from pg_class
          where oid='public.editorial_system_settings'::regclass
        """) == "t"
        assert sql("""
          select count(*)
          from pg_policies
          where schemaname='public'
            and tablename='editorial_system_settings'
            and policyname='editorial_system_settings_service_role_all'
        """) == "1"

        for role in ("anon", "authenticated"):
            for privilege in ("select", "insert", "update", "delete"):
                assert sql(f"""
                  select has_table_privilege('{role}', 'public.editorial_system_settings', '{privilege}')
                """) == "f"
            assert "permission denied" in sql_error(f"""
              set role {role};
              select count(*) from public.editorial_system_settings
            """)
            assert "permission denied" in sql_error(f"""
              set role {role};
              update public.editorial_system_settings set emergency_stop=true
            """)

        sql("grant select on table public.editorial_system_settings to anon, authenticated")
        for role in ("anon", "authenticated"):
            assert sql(f"""
              set role {role};
              select count(*) from public.editorial_system_settings
            """).splitlines()[-1] == "0"
        sql("revoke select on table public.editorial_system_settings from anon, authenticated")
        for role in ("anon", "authenticated"):
            assert sql(f"""
              select has_table_privilege('{role}', 'public.editorial_system_settings', 'select')
            """) == "f"

        for privilege in ("select", "insert", "update", "delete"):
            assert sql(f"""
              select has_table_privilege('service_role', 'public.editorial_system_settings', '{privilege}')
            """) == "t"

        sql("""
          set role service_role;
          update public.editorial_system_settings
          set emergency_stop=true
          where singleton_key='global'
        """)
        assert sql("select emergency_stop from public.editorial_system_settings where singleton_key='global'") == "t"
        assert sql("""
          select count(*)
          from public.editorial_audit_log
          where entity_table='editorial_system_settings'
            and entity_id='global'
            and action='system_setting_created'
        """) == "1"
        assert sql("""
          select count(*)
          from public.editorial_audit_log
          where entity_table='editorial_system_settings'
            and entity_id='global'
            and action='system_setting_changed'
            and metadata->>'emergency_stop_changed'='true'
        """) == "1"

        print("PASS: follow-up migration twice, singleton settings shape, RLS, service_role mutation, browser denial and audit trigger")
    finally:
        run(pg_ctl, "-D", data, "-m", "immediate", "-w", "stop", check=False)
