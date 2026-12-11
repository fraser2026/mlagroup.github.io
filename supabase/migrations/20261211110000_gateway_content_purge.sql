-- Captured content purge.
-- Prompt and response files in the private gateway-content bucket are removed once their
-- organisation's retention period has ended. The gateway-content viewer already refuses expired
-- content; this makes the removal physical and records the purge on the request event.
--
-- The edge function gateway-content-purge removes the files through the Storage API (so the bytes
-- are deleted, not just the metadata row) and then calls gateway_content_purge_mark().

alter table public.gateway_request_events
  add column if not exists content_purged_at timestamptz;

-- Partial index so the hourly job only scans events that still hold a file.
create index if not exists gateway_request_events_content_to_purge
  on public.gateway_request_events (created_at)
  where content_captured and content_path is not null and content_purged_at is null;

-- Vault-held secret for the scheduled run. The value is random and never leaves Vault.
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'gateway_content_purge_cron') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'gateway_content_purge_cron',
      'Scheduled captured-content purge (x-cron-secret for gateway-content-purge)'
    );
  end if;
end $$;

create or replace function public.gateway_content_purge_cron_ok(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_secret is null or length(p_secret) < 32 then
    return false;
  end if;
  return exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'gateway_content_purge_cron' and s.decrypted_secret = p_secret
  );
end;
$$;

revoke all on function public.gateway_content_purge_cron_ok(text) from public, anon, authenticated;
grant execute on function public.gateway_content_purge_cron_ok(text) to service_role;

-- Captured files whose retention period has ended and that have not been purged yet.
create or replace function public.gateway_content_expired(p_limit integer default 200)
returns table (event_id uuid, org_id uuid, content_path text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select e.id, e.org_id, e.content_path
  from public.gateway_request_events e
  join public.org_gateway_settings s on s.org_id = e.org_id
  where e.content_captured
    and e.content_path is not null
    and e.content_purged_at is null
    and e.created_at < now() - make_interval(days => s.content_retention_days)
  order by e.created_at
  limit greatest(1, least(coalesce(p_limit, 200), 1000));
$$;

revoke all on function public.gateway_content_expired(integer) from public, anon, authenticated;
grant execute on function public.gateway_content_expired(integer) to service_role;

-- Keeps the pointer to the file so the event still shows that content was captured.
create or replace function public.gateway_content_purge_mark(p_event_ids uuid[])
returns integer
language sql
security definer
set search_path = public, pg_temp
as $$
  with marked as (
    update public.gateway_request_events
    set content_purged_at = now()
    where id = any(p_event_ids)
      and content_purged_at is null
    returning 1
  )
  select count(*)::integer from marked;
$$;

revoke all on function public.gateway_content_purge_mark(uuid[]) from public, anon, authenticated;
grant execute on function public.gateway_content_purge_mark(uuid[]) to service_role;

-- Hourly. Calls the edge function with the Vault-held secret, as the other scheduled jobs do.
select cron.unschedule(jobid) from cron.job where jobname = 'gateway-content-purge';

select cron.schedule(
  'gateway-content-purge',
  '17 * * * *',
  $job$
  select net.http_post(
    url := 'https://hueftewwenjaiagdoqmb.supabase.co/functions/v1/gateway-content-purge',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'gateway_content_purge_cron')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
