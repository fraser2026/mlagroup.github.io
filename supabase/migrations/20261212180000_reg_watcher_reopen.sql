-- Allow MLA admins to reverse Accept / Dismiss on registry watcher changes
-- that have not yet been frozen into a methodology baseline.

create or replace function public.reg_admin_reopen_change(p_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_change reg.changes;
  v_req reg.requirements;
  v_prev text;
  v_reopen_note text;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can review registry changes';
  end if;

  select * into v_change from reg.changes where id = p_id for update;
  if v_change.id is null then
    raise exception 'Change not found';
  end if;
  if v_change.status = 'open' then
    raise exception 'Change is already open';
  end if;
  if v_change.published_in_version_id is not null then
    raise exception 'This change is already in a methodology baseline. Reopen is not available after publish.';
  end if;

  v_prev := v_change.status;
  v_reopen_note := nullif(trim(coalesce(p_note, '')), '');

  -- Undo Accept side effects so the watcher baseline matches the pre-accept state.
  if v_prev = 'accepted' then
    if v_change.kind = 'text_changed' then
      if v_change.requirement_id is null then
        raise exception 'Accepted text change is missing its requirement';
      end if;
      select * into v_req from reg.requirements where id = v_change.requirement_id;
      update reg.requirements
      set captured_text = v_change.before_text,
          captured_hash = v_change.before_hash,
          updated_at = now()
      where id = v_change.requirement_id;
      insert into reg.review_log (requirement_id, action, changes, note, actor)
      values (
        v_change.requirement_id,
        'edit',
        jsonb_build_object(
          'captured_hash',
          jsonb_build_object('from', v_req.captured_hash, 'to', v_change.before_hash)
        ),
        coalesce(v_reopen_note, 'Reopened accepted text change; restored previous captured text'),
        auth.uid()
      );
    elsif v_change.kind = 'page_changed' then
      update reg.sources
      set watch_hash = v_change.before_hash,
          watch_text = v_change.before_text
      where id = v_change.source_id;
    elsif v_change.kind = 'version_available' then
      update reg.watch_state
      set fingerprint = v_change.before_hash,
          summary = left(coalesce(v_change.before_text, summary), 500),
          checked_at = now()
      where source_id = v_change.source_id and kind = 'eu_version';
    elsif v_change.kind = 'effects_pending' then
      update reg.watch_state
      set fingerprint = v_change.before_hash,
          summary = left(coalesce(v_change.before_text, summary), 500),
          checked_at = now()
      where source_id = v_change.source_id and kind = 'uk_effects';
    elsif v_change.kind in ('feed_item', 'handbook_notice') then
      update reg.watch_feeds
      set fingerprint = v_change.before_hash, checked_at = now()
      where source_id = v_change.source_id and kind = v_change.kind;
    end if;
  end if;

  update reg.changes
  set status = 'open',
      decided_by = null,
      decided_at = null,
      note = case
        when v_reopen_note is not null then v_reopen_note
        when v_change.note is not null then
          left(v_change.note || E'\nReopened from ' || v_prev || '.', 2000)
        else 'Reopened from ' || v_prev || '.'
      end
  where id = p_id;
end;
$$;

comment on function public.reg_admin_reopen_change(uuid, text) is
  'Return an accepted or dismissed watcher change to Open. Reverses Accept side effects when the change is not yet in a methodology baseline.';

revoke execute on function public.reg_admin_reopen_change(uuid, text) from public, anon;
grant execute on function public.reg_admin_reopen_change(uuid, text) to authenticated;

-- Expose publish link so the UI can hide Reopen after a baseline includes the change.
drop function if exists public.reg_admin_changes(text);

create function public.reg_admin_changes(p_status text default 'open')
returns table (
  id uuid,
  kind text,
  status text,
  source_key text,
  source_title text,
  requirement_key text,
  citation text,
  title text,
  review_state text,
  url text,
  before_text text,
  after_text text,
  detected_at timestamptz,
  last_seen_at timestamptz,
  decided_at timestamptz,
  decided_by_name text,
  note text,
  impact jsonb,
  draft_summary text,
  draft_classification text,
  draft_proposed_edits jsonb,
  draft_model text,
  drafted_at timestamptz,
  draft_error text,
  published_in_version_id uuid,
  published_version_label text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can review registry changes';
  end if;

  return query
  select c.id, c.kind, c.status, s.key, s.title, r.key, r.citation, r.title, r.review_state,
         c.url, c.before_text, c.after_text, c.detected_at, c.last_seen_at, c.decided_at,
         nullif(trim(coalesce(p.full_name, '')), ''), c.note,
         jsonb_build_object(
           'obligations', (select count(*) from public.compliance_frameworks f
                           where f.requirement_id = r.id or (r.id is null and f.requirement_id in (
                             select rr.id from reg.requirements rr where rr.source_id = s.id))),
           'controls', (select count(distinct m.control_id) from public.control_requirement_map m
                        where m.requirement_id = r.id or (r.id is null and m.requirement_id in (
                          select rr.id from reg.requirements rr where rr.source_id = s.id))),
           'citations', (select count(*) from public.requirement_citations rc
                         where rc.requirement_id = r.id or (r.id is null and rc.requirement_id in (
                           select rr.id from reg.requirements rr where rr.source_id = s.id))),
           'assets', (select count(distinct sc.system_id) from public.system_compliance sc
                      join public.compliance_frameworks f on f.id = sc.obligation_id
                      where f.requirement_id = r.id or (r.id is null and f.requirement_id in (
                        select rr.id from reg.requirements rr where rr.source_id = s.id)))
         ),
         c.draft_summary, c.draft_classification, c.draft_proposed_edits, c.draft_model,
         c.drafted_at, c.draft_error,
         c.published_in_version_id,
         mv.version_label
  from reg.changes c
  join reg.sources s on s.id = c.source_id
  left join reg.requirements r on r.id = c.requirement_id
  left join public.profiles p on p.id = c.decided_by
  left join public.methodology_versions mv on mv.id = c.published_in_version_id
  where p_status is null or c.status = p_status
  order by c.status = 'open' desc, c.detected_at desc;
end;
$$;

revoke execute on function public.reg_admin_changes(text) from public, anon;
grant execute on function public.reg_admin_changes(text) to authenticated;
