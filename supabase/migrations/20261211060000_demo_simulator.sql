-- Phase 5f-3: gateway simulator for the RegAnchor demo organisation.
--
-- 1. A Vault-held cron secret, checked by the gateway-simulator edge function (same pattern as reg-watch).
-- 2. A target guard: the simulator only sends traffic with a gateway token that belongs to a demo
--    organisation. A token from any real organisation is refused.
-- 3. A monthly budget on the demo organisation, enforced by the gateway (block). This is the cost cap.
-- 4. A pg_cron schedule every 30 minutes.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'gateway_simulator_cron') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'gateway_simulator_cron',
      'Authenticates the scheduled gateway-simulator edge function run.'
    );
  end if;
end;
$$;

create or replace function public.gateway_simulator_cron_ok(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, vault
as $$
begin
  if p_secret is null or length(p_secret) < 32 then
    return false;
  end if;
  return exists (
    select 1
    from vault.decrypted_secrets s
    where s.name = 'gateway_simulator_cron'
      and s.decrypted_secret = p_secret
  );
end;
$$;

revoke all on function public.gateway_simulator_cron_ok(text) from public, anon, authenticated;
grant execute on function public.gateway_simulator_cron_ok(text) to service_role;

-- True only for an active gateway token that belongs to a demo organisation.
create or replace function public.gateway_simulator_token_is_demo(p_token_hash text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.asset_gateway_tokens t
    join public.organisations o on o.id = t.org_id
    where t.token_hash = p_token_hash
      and t.revoked_at is null
      and o.is_demo
  );
$$;

revoke all on function public.gateway_simulator_token_is_demo(text) from public, anon, authenticated;
grant execute on function public.gateway_simulator_token_is_demo(text) to service_role;

-- Cost cap: $5 a month for the whole demo organisation. The gateway blocks new requests at the cap.
insert into public.gateway_budgets (org_id, asset_id, amount_usd, warn_at_pct, enforcement)
select o.id, null, 5.00, 80, 'block'
from public.organisations o
where o.id = 'c091ef4e-f7f8-4ac4-a04a-35c9bd44aee8'
  and o.is_demo
  and not exists (
    select 1 from public.gateway_budgets b
    where b.org_id = o.id and b.asset_id is null
  );

select cron.unschedule(jobid) from cron.job where jobname = 'gateway-simulator';

select cron.schedule(
  'gateway-simulator',
  '*/30 * * * *',
  $job$
  select net.http_post(
    url := 'https://hueftewwenjaiagdoqmb.supabase.co/functions/v1/gateway-simulator',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'gateway_simulator_cron')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
