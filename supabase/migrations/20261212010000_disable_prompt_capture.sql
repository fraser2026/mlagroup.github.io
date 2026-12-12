-- Client-side switch-off for prompt capture.
--
-- Turning prompt capture ON still requires a client request and RegAnchor approval in the Control
-- Centre. Turning it OFF is immediate for organisation owners and admins, with a client-visible
-- audit entry in registry_audit_log.

create or replace function public.disable_prompt_capture(
  p_org_id uuid,
  p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_capture boolean;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'Sign in to change prompt capture.';
  end if;

  select m.role into v_role
  from public.org_members m
  where m.org_id = p_org_id and m.user_id = v_uid;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only organisation owners and admins can turn off prompt capture.';
  end if;

  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters.';
  end if;

  select coalesce((
    select s.capture_content from public.org_gateway_settings s where s.org_id = p_org_id
  ), false) into v_capture;

  if not v_capture then
    raise exception 'Prompt capture is already off for this organisation.';
  end if;

  update public.org_gateway_settings
  set capture_content = false,
      updated_at = now(),
      updated_by = v_uid
  where org_id = p_org_id;

  insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
  values (
    p_org_id,
    v_uid,
    'gateway_posture_disabled',
    'organisation',
    p_org_id,
    jsonb_strip_nulls(jsonb_build_object(
      'request_type', 'prompt_capture',
      'note', v_note
    ))
  );

  return true;
end;
$$;

revoke execute on function public.disable_prompt_capture(uuid, text) from public, anon;
grant execute on function public.disable_prompt_capture(uuid, text) to authenticated, service_role;
