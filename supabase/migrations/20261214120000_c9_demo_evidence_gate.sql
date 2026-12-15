-- Phase B integrity: demo org Control 9 cannot reach implemented/verified from
-- accepted uploads or simulated suite runs. Freshness remains the live path.

create or replace function public.control_status_evidenced(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1
      from public.evidence_uploads e
      join public.control_assignments ca on ca.id = e.control_assignment_id
      join public.organisations o on o.id = ca.org_id
      join public.governance_controls gc on gc.id = ca.control_id
      where e.control_assignment_id = p_assignment_id
        and e.review_status = 'accepted'
        -- Demo learning attestations must not evidence C9.
        and not (coalesce(o.is_demo, false) and gc.control_number = 9)
    )
    or exists (
      select 1
      from public.control_assignments ca
      join public.governance_controls gc on gc.id = ca.control_id
      join public.organisations o on o.id = ca.org_id
      join lateral (
        select t.status, t.fresh_until
        from public.control_test_results t
        where t.control_assignment_id = ca.id
        order by t.checked_at desc, t.id desc
        limit 1
      ) lt on true
      where ca.id = p_assignment_id
        and gc.control_number in (2, 5, 7, 8, 9)
        and lt.status = 'pass'
        and lt.fresh_until >= now()
        -- Demo orgs never get a compliance pass from automated tests either.
        and not (coalesce(o.is_demo, false) and gc.control_number = 9)
    );
$$;

create or replace function public.derive_control_status(p_assignment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assign record;
  v_latest_upload text;
  v_latest_test record;
  v_has_test boolean := false;
  v_is_test_stale boolean := false;
  v_has_exception boolean := false;
  v_next_status text;
  v_demo boolean := false;
begin
  select ca.id, ca.status, ca.status_mode, gc.control_number, coalesce(o.is_demo, false) as is_demo
    into v_assign
  from public.control_assignments ca
  left join public.governance_controls gc on gc.id = ca.control_id
  left join public.organisations o on o.id = ca.org_id
  where ca.id = p_assignment_id;

  if not found then
    return null;
  end if;

  v_demo := coalesce(v_assign.is_demo, false);

  if v_assign.status_mode <> 'evidence' then
    return v_assign.status;
  end if;

  select e.review_status
    into v_latest_upload
  from public.evidence_uploads e
  where e.control_assignment_id = p_assignment_id
  order by e.uploaded_at desc, e.id desc
  limit 1;

  -- Demo C9: uploads are learning artefacts only.
  if v_demo and v_assign.control_number = 9 then
    v_latest_upload := null;
  end if;

  select t.status, t.fresh_until
    into v_latest_test
  from public.control_test_results t
  where t.control_assignment_id = p_assignment_id
  order by t.checked_at desc, t.id desc
  limit 1;

  v_has_test := found;
  if v_has_test then
    v_is_test_stale := (v_latest_test.status in ('pass', 'fail') and v_latest_test.fresh_until < now());
  end if;

  v_has_exception := exists (
    select 1
    from public.control_status_exceptions x
    where x.control_assignment_id = p_assignment_id
      and x.revoked_at is null
  );

  if v_assign.control_number in (2, 5, 7, 8, 9)
     and v_has_test
     and v_latest_test.status <> 'inconclusive'
     and not (v_demo and v_assign.control_number = 9) then
    if v_latest_test.status = 'pass' and not v_is_test_stale then
      if v_latest_upload = 'accepted' then
        v_next_status := 'verified';
      else
        v_next_status := 'implemented';
      end if;
    else
      v_next_status := 'in_progress';
    end if;
  else
    if v_latest_upload = 'accepted' then
      v_next_status := 'implemented';
    elsif v_has_exception then
      v_next_status := 'implemented';
    elsif v_latest_upload in ('submitted', 'changes_requested') then
      v_next_status := 'in_progress';
    else
      v_next_status := 'not_started';
    end if;
  end if;

  if v_next_status is distinct from v_assign.status then
    update public.control_assignments
       set status = v_next_status,
           completed_at = case
             when v_next_status in ('implemented', 'verified') then coalesce(completed_at, now())
             else null
           end,
           updated_at = now()
     where id = p_assignment_id;
  end if;

  return v_next_status;
end;
$$;

revoke execute on function public.derive_control_status(uuid) from public, anon, authenticated;
grant execute on function public.derive_control_status(uuid) to service_role;

-- Re-derive demo C9 after the gate change.
select public.derive_control_status('13cd0dd0-1792-44ae-8a6c-2fb7f14a4932');
