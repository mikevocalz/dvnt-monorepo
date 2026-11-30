"""Apply the real AI editorial migration to disposable socket-only PostgreSQL."""
from pathlib import Path
import glob
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261129220000_ai_editorial_network.sql"
EXPECTED_TABLES = {
    "editorial_accounts",
    "editorial_personas",
    "editorial_sources",
    "editorial_source_items",
    "editorial_source_cache",
    "editorial_content",
    "editorial_content_sources",
    "editorial_templates",
    "editorial_media_assets",
    "editorial_schedules",
    "editorial_jobs",
    "editorial_approvals",
    "editorial_publish_logs",
    "editorial_ai_usage",
    "editorial_daily_horoscopes",
    "editorial_account_memory",
    "editorial_budget_limits",
    "editorial_audit_log",
}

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

with tempfile.TemporaryDirectory(prefix="dvnt-editorial-db-", dir="/tmp") as tmp:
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
        migration = MIGRATION.read_text()
        sql(migration)
        sql(migration)

        secured = set(sql("""
          select c.relname
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public'
            and c.relkind = 'r'
            and c.relname like 'editorial\\_%'
            and c.relrowsecurity
          order by c.relname
        """).splitlines())
        assert secured == EXPECTED_TABLES, sorted(EXPECTED_TABLES - secured)

        assert sql("select count(*) from public.users where account_kind='editorial'") == "8"
        assert sql("select count(*) from public.editorial_accounts where status='paused'") == "8"
        assert sql("select count(*) from public.editorial_accounts where production_publish_enabled") == "0"
        assert sql("select count(*) from public.editorial_accounts where auto_publish or approval_mode in ('manual','mixed','manual_always')") == "8"
        assert sql("select count(*) from public.editorial_personas where status='active' and jsonb_array_length(hard_rules)=8") == "8"
        assert sql("select count(*) from public.editorial_schedules where status='paused'") == "8"
        assert sql("select count(*) from public.editorial_sources") == "22"
        assert sql("select count(*) from public.editorial_sources where enabled") == "0"
        assert sql("select count(*) from public.editorial_sources where state='unconfigured'") == "4"
        assert sql("select count(*) from public.editorial_budget_limits where status='active'") == "9"

        emails = sql("""
          select string_agg(email, ',' order by username)
          from public.users
          where username in ('dvntcosmic','dvntwire','dvntlegacy','dvntunseen','dvntmultiverse','dvntculture','dvntescapes','dvntafterdark')
        """)
        assert "editorial+afterdark@dvntapp.live" in emails
        assert "editorial+cosmic@dvntapp.live" in emails

        job_check = sql("""
          select pg_get_constraintdef(oid)
          from pg_constraint
          where conrelid='public.editorial_jobs'::regclass and conname='editorial_jobs_status_check'
        """)
        for status in ("pending", "claimed", "running", "succeeded", "failed", "dead", "cancelled", "expired"):
            assert f"'{status}'" in job_check
        assert sql("""
          select count(*) from pg_indexes
          where schemaname='public'
            and tablename='editorial_content'
            and indexname='editorial_content_account_date_sign_key'
            and indexdef ilike '%where (sign is not null)%'
        """) == "1"
        assert sql("""
          select format_type(atttypid, atttypmod)
          from pg_attribute
          where attrelid='public.editorial_content'::regclass and attname='embedding'
        """) == "vector(1536)"
        for table_name, column_name in (
            ("editorial_content", "published_post_id"),
            ("editorial_jobs", "published_post_id"),
            ("editorial_publish_logs", "post_id"),
        ):
            assert sql(f"""
              select format_type(atttypid, atttypmod)
              from pg_attribute
              where attrelid='public.{table_name}'::regclass and attname='{column_name}'
            """) == "integer"
        assert sql("""
          select attnotnull from pg_attribute
          where attrelid='public.editorial_publish_logs'::regclass and attname='operation_key'
        """) == "t"

        account = sql("select id from public.editorial_accounts order by handle limit 1")
        content = sql(f"""
          insert into public.editorial_content(
            account_id, editorial_date, kind, body, status, licence, reuse_allowed, classification, is_nsfw
          ) values (
            '{account}', current_date, 'news', 'fixture body', 'approved', 'CC0-1.0', true, 'sfw', false
          ) returning id
        """).splitlines()[0]
        sql(f"""
          insert into public.editorial_jobs(account_id, content_id, job_type, publish_at, fresh_until, idempotency_key)
          values
            ('{account}', '{content}', 'publish', now() - interval '1 minute', now() + interval '5 minutes', 'job-due-000001'),
            ('{account}', '{content}', 'publish', now() + interval '1 hour', null, 'job-future-0001'),
            ('{account}', '{content}', 'publish', now() - interval '2 hours', now() - interval '1 hour', 'job-stale-00001')
        """)
        assert sql("select count(*) from public.editorial_claim_jobs(5)") == "0"
        sql(f"update public.editorial_accounts set status='active' where id='{account}'")
        assert sql("select count(*) from public.editorial_claim_jobs(5)") == "1"
        assert sql("select status || ':' || attempts from public.editorial_jobs where idempotency_key='job-due-000001'") == "claimed:1"
        assert sql("select public.editorial_expire_stale_jobs()") == "1"
        assert sql("select status from public.editorial_jobs where idempotency_key='job-stale-00001'") == "expired"

        assert sql("""
          select (public.editorial_complete_job(
            id, 'failed', null, 'create_post_rpc_failed', 1,
            now() + interval '2 minutes', '{"delaySeconds":60}'::jsonb
          )).status
          from public.editorial_jobs
          where idempotency_key='job-due-000001'
        """) == "failed"
        assert sql("""
          select run_at > now() and backoff->>'delaySeconds' = '60'
          from public.editorial_jobs
          where idempotency_key='job-due-000001'
        """) == "t"
        assert sql("select count(*) from public.editorial_claim_jobs(5)") == "0"
        sql("""
          update public.editorial_jobs
          set run_at = now() - interval '1 second'
          where idempotency_key='job-due-000001'
        """)
        assert sql("select count(*) from public.editorial_claim_jobs(5)") == "1"
        assert sql("select attempts from public.editorial_jobs where idempotency_key='job-due-000001'") == "2"
        assert sql("""
          select (public.editorial_complete_job(id, 'succeeded', 9191, null, null, null, null)).status
          from public.editorial_jobs
          where idempotency_key='job-due-000001'
        """) == "succeeded"
        assert sql("""
          select published_post_id from public.editorial_jobs where idempotency_key='job-due-000001'
        """) == "9191"
        assert sql("""
          select published_post_id::text || ':' || status from public.editorial_content where id='%s'
        """ % content) == "9191:published"
        assert "future next run at" in sql_error("""
          select public.editorial_complete_job(id, 'failed', null, 'retry', 1,
            now(), '{"delaySeconds":60}'::jsonb)
          from public.editorial_jobs
          where idempotency_key='job-future-0001'
        """)
        assert "status must be" in sql_error(f"""
          select public.editorial_complete_job(id, 'bogus')
          from public.editorial_jobs
          where idempotency_key='job-future-0001'
        """)

        assert sql(f"select public.editorial_budget_hard_stop('{account}')") == "f"
        sql(f"""
          insert into public.editorial_ai_usage(account_id, provider, model, operation, status, cost_usd)
          values ('{account}', 'fixture', 'fixture-model', 'generate', 'succeeded', 7.00)
        """)
        assert sql(f"select public.editorial_budget_hard_stop('{account}')") == "t"
        complete_signature = 'public.editorial_complete_job(uuid,text,integer,text,integer,timestamptz,jsonb)'
        assert sql(f"select has_function_privilege('service_role', '{complete_signature}', 'execute')") == "t"
        assert sql(f"select has_function_privilege('anon', '{complete_signature}', 'execute')") == "f"
        assert sql(f"select has_function_privilege('authenticated', '{complete_signature}', 'execute')") == "f"

        sql("insert into public.editorial_audit_log(actor_type, action, entity_table) values ('system', 'test', 'editorial_jobs')")
        assert "append-only" in sql_error("update public.editorial_audit_log set action='changed'")
        assert "append-only" in sql_error("delete from public.editorial_audit_log")

        assert sql("select count(*) from cron.job where jobname='editorial-dispatcher-every-minute' and schedule='* * * * *'") == "1"
        sql("insert into vault.decrypted_secrets values ('EDITORIAL_CRON_SECRET','fixture-secret'),('EDITORIAL_WORKER_URL','https://worker.example/editorial')")
        sql("select public.cron_editorial_dispatcher()")
        assert sql("select count(*) from net.http_requests where url='https://worker.example/editorial' and timeout_milliseconds=2000 and headers->>'x-cron-secret'='fixture-secret' and body='{}'::jsonb") == "1"

        print("PASS: migration twice, 18 RLS tables, paused seeds, job lifecycle, append-only audit and vault cron dispatcher")
    finally:
        run(pg_ctl, "-D", data, "-m", "immediate", "-w", "stop", check=False)
