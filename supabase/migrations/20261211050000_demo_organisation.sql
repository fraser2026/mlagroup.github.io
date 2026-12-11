-- Phase 5f-2: the RegAnchor demo organisation for the simulator.
--
-- Converts the empty "My Organisation" that fraser@reganchor.com created on 10 Dec 2026 into the
-- demo organisation. It only changes while the organisation has no assets and no gateway requests.
--
-- Plan: Professional, so governance dossier export is available. This is set in the database with
-- no Stripe subscription behind it. It is comped and not billed.

update public.organisations o
set name = 'RegAnchor demo (simulated)',
    is_demo = true,
    plan = 'professional',
    subscription_status = 'active'
where o.id = 'c091ef4e-f7f8-4ac4-a04a-35c9bd44aee8'
  and o.created_by = '32c16658-4407-41d6-91a3-a8a9920dee49'
  and o.is_demo = false
  and not exists (select 1 from public.ai_systems s where s.org_id = o.id)
  and not exists (select 1 from public.gateway_request_events e where e.org_id = o.id);
