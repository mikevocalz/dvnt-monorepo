"""Apply the editorial automation reconciliation migration to disposable socket-only PostgreSQL."""
from pathlib import Path
import glob
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BASE_MIGRATION = ROOT / "migrations/20261129220000_ai_editorial_network.sql"
CONTROL_MIGRATION = ROOT / "migrations/20261129230000_ai_editorial_control_reconciliation.sql"
MIGRATION = ROOT / "migrations/20261130010000_ai_editorial_automation_reconciliation.sql"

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

with tempfile.TemporaryDirectory(prefix="dvnt-editorial-automation-db-", dir="/tmp") as tmp:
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
        sql(CONTROL_MIGRATION.read_text())
        migration = MIGRATION.read_text()
        sql(migration)
        sql(migration)

        assert sql("select count(*) from public.editorial_accounts where status='paused'") == "8"
        assert sql("select count(*) from public.editorial_accounts where production_publish_enabled") == "0"
        assert sql("select count(*) from public.editorial_schedules where status='paused'") == "8"
        assert sql("select count(*) from public.editorial_jobs") == "0"
        assert sql("select emergency_stop or production_publishing_enabled or paid_generation_enabled from public.editorial_system_settings") == "f"

        account = sql("select id from public.editorial_accounts order by handle limit 1")
        schedule = sql(f"select id from public.editorial_schedules where account_id='{account}'")
        sql(f"update public.editorial_accounts set status='active' where id='{account}'")
        assert sql(f"select status from public.editorial_schedules where id='{schedule}'") == "active"
        assert sql("""
          select count(*) from public.editorial_audit_log
          where action='schedules_activated_with_account'
        """) == "1"

        sql("update public.editorial_system_settings set paid_generation_enabled=true where singleton_key='global'")
        sql("update public.editorial_sources set enabled=true where key='gdelt'")
        first_bootstrap = sql("select public.editorial_bootstrap_automation()")
        assert '"planJobsInserted": 1' in first_bootstrap, first_bootstrap
        assert '"ingestJobsInserted": 1' in first_bootstrap, first_bootstrap
        second_bootstrap = sql("select public.editorial_bootstrap_automation()")
        assert '"planJobsInserted": 0' in second_bootstrap, second_bootstrap
        assert '"ingestJobsInserted": 0' in second_bootstrap, second_bootstrap
        assert sql(f"""
          select count(*) from public.editorial_jobs
          where account_id='{account}' and job_type='plan'
            and payload->>'recurrence'='hourly'
            and idempotency_key like 'edplan\\_%'
        """) == "1"
        assert sql(f"""
          select count(*) from public.editorial_jobs
          where account_id='{account}' and job_type='ingest'
            and payload->>'adapterId'='gdelt'
            and payload->>'editorialSourceKey'='gdelt'
            and payload->>'sourceAssignment'='unassigned_network_ingest'
            and idempotency_key like 'eding\\_%'
        """) == "1"

        sql(f"update public.editorial_accounts set status='paused' where id='{account}'")
        assert sql(f"select status from public.editorial_schedules where id='{schedule}'") == "paused"
        sql(f"update public.editorial_accounts set status='active' where id='{account}'")
        assert sql(f"select status from public.editorial_schedules where id='{schedule}'") == "active"

        sql(f"""
          insert into public.editorial_jobs(account_id, job_type, publish_at, idempotency_key)
          values
            ('{account}', 'ingest', now() - interval '1 minute', 'claim-before-stop-1'),
            ('{account}', 'ingest', now() - interval '1 minute', 'claim-during-stop-1')
        """)
        assert int(sql("select count(*) from public.editorial_claim_jobs(5)")) >= 2
        assert sql("select count(*) from public.editorial_jobs where idempotency_key like 'claim-%' and status='claimed'") == "2"
        sql("update public.editorial_jobs set status='pending', claimed_at=null, claimed_by=null, claim_expires_at=null, lease_expires_at=null, locked_by=null where idempotency_key like 'claim-%'")
        sql("update public.editorial_system_settings set emergency_stop=true where singleton_key='global'")
        assert sql("select count(*) from public.editorial_claim_jobs(5)") == "0"
        assert sql("select count(*) from public.editorial_jobs where idempotency_key like 'claim-%' and status='pending'") == "2"
        sql("update public.editorial_system_settings set emergency_stop=false where singleton_key='global'")

        content_account = account
        sql(f"""
          insert into public.editorial_content(
            account_id, editorial_date, kind, body, status, classification, is_nsfw, generation_operation_key
          ) values
            ('{content_account}', current_date, 'news', 'first keyed generation', 'draft', 'sfw', false, 'generation-key-001'),
            ('{content_account}', current_date, 'news', 'nullable key one', 'draft', 'sfw', false, null),
            ('{content_account}', current_date, 'news', 'nullable key two', 'draft', 'sfw', false, null)
        """)
        duplicate_error = sql_error(f"""
          insert into public.editorial_content(
            account_id, editorial_date, kind, body, status, classification, is_nsfw, generation_operation_key
          ) values (
            '{content_account}', current_date, 'news', 'duplicate keyed generation', 'draft', 'sfw', false, 'generation-key-001'
          )
        """)
        assert "duplicate key value" in duplicate_error

        sql("insert into vault.decrypted_secrets(name, decrypted_secret) values ('EDITORIAL_CRON_SECRET', 'test-cron-secret')")
        sql("insert into vault.decrypted_secrets(name, decrypted_secret) values ('EDITORIAL_WORKER_URL', 'https://legacy.example/dispatcher')")
        sql("insert into vault.decrypted_secrets(name, decrypted_secret) values ('EDITORIAL_DISPATCHER_URL', 'https://explicit.example/dispatcher')")
        sql("select public.cron_editorial_dispatcher()")
        assert sql("select url from net.http_requests order by id desc limit 1") == "https://explicit.example/dispatcher"
        sql("delete from vault.decrypted_secrets where name='EDITORIAL_DISPATCHER_URL'")
        sql("select public.cron_editorial_dispatcher()")
        assert sql("select url from net.http_requests order by id desc limit 1") == "https://legacy.example/dispatcher"

        sql("delete from public.editorial_jobs where job_type in ('plan', 'ingest') and payload->>'bootstrap'='editorial_bootstrap_automation'")
        sql("delete from vault.decrypted_secrets")
        sql("select public.cron_editorial_dispatcher()")
        assert sql("select count(*) from public.editorial_jobs where job_type='plan' and payload->>'bootstrap'='editorial_bootstrap_automation'") == "1"
        assert sql("select count(*) from public.editorial_jobs where job_type='ingest' and payload->>'bootstrap'='editorial_bootstrap_automation'") == "1"
        assert sql("select count(*) from net.http_requests") == "2"

        sql("update public.editorial_system_settings set emergency_stop=true where singleton_key='global'")
        stopped_bootstrap = sql("select public.editorial_bootstrap_automation()")
        assert '"skipped": "emergency_stop"' in stopped_bootstrap, stopped_bootstrap

        print("PASS: automation bootstrap recurrence, schedule coordination, claim stop, operation key uniqueness and dispatcher URL fallback")
    finally:
        run(pg_ctl, "-D", data, "-m", "immediate", "-w", "stop", check=False)
