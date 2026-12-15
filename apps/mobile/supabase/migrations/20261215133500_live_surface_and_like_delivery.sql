-- Apply before deploying live-surface and post-like. Only Edge service clients access this data.
begin;
create table if not exists public.kv_cache (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.kv_cache enable row level security;
revoke all on public.kv_cache from public, anon, authenticated;
grant select, insert, update, delete on public.kv_cache to service_role;

-- Other notification types can repeat. Serialize only this like, without deleting
-- old notifications or imposing a uniqueness rule on all notification types.
create or replace function public.record_post_like_notification(
  p_recipient integer, p_actor integer, p_post bigint
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_recipient = p_actor or p_recipient is null or p_actor is null or p_post is null then
    return false;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'dvnt-like:' || p_recipient || ':' || p_actor || ':' || p_post, 0));
  if exists (
    select 1 from public.notifications where recipient_id = p_recipient
      and actor_id = p_actor and type = 'like' and entity_type = 'post' and entity_id = p_post::text
  ) then return false; end if;
  insert into public.notifications(recipient_id, actor_id, type, entity_type, entity_id)
    values (p_recipient, p_actor, 'like', 'post', p_post::text);
  return true;
end;
$$;
revoke all on function public.record_post_like_notification(integer,integer,bigint) from public, anon, authenticated;
grant execute on function public.record_post_like_notification(integer,integer,bigint) to service_role;
commit;
