-- Phase 3c: model-drafted summaries and proposed edits on reg.changes.
-- Drafts are advisory only. They never publish or rewrite client-facing baselines (that is 3d).
-- The edge function reg-change-draft uses the RegAnchor-owned ANTHROPIC_API_KEY (no org credits).

alter table reg.changes
  add column if not exists draft_summary text null,
  add column if not exists draft_classification text null,
  add column if not exists draft_proposed_edits jsonb null,
  add column if not exists draft_model text null,
  add column if not exists drafted_at timestamptz null,
  add column if not exists draft_error text null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'changes_draft_classification_check') then
    alter table reg.changes
      add constraint changes_draft_classification_check
      check (
        draft_classification is null
        or draft_classification in ('editorial', 'date_change', 'substantive', 'likely_noise', 'unclear')
      );
  end if;
end;
$$;

comment on column reg.changes.draft_summary is
  'Model-drafted plain-language summary of the change for MLA review. Never applied automatically.';
comment on column reg.changes.draft_classification is
  'Model classification: editorial, date_change, substantive, likely_noise, or unclear.';
comment on column reg.changes.draft_proposed_edits is
  'JSON array of suggested registry edits [{action, target, detail}]. Advisory only.';

-- Payload for the drafting edge function (service role). One change, or every open undrafted change.
create or replace function public.reg_watch_draft_payload(p_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'kind', x.kind,
        'url', x.url,
        'before_text', x.before_text,
        'after_text', x.after_text,
        'detected_at', x.detected_at,
        'source_key', x.source_key,
        'source_title', x.source_title,
        'requirement_key', x.requirement_key,
        'citation', x.citation,
        'requirement_title', x.requirement_title,
        'requirement_summary', x.requirement_summary,
        'impact', x.impact
      )
      order by x.detected_at
    )
    from (
      select
        c.id,
        c.kind,
        c.url,
        c.before_text,
        c.after_text,
        c.detected_at,
        s.key as source_key,
        s.title as source_title,
        r.key as requirement_key,
        r.citation,
        r.title as requirement_title,
        r.summary as requirement_summary,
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
        ) as impact
      from reg.changes c
      join reg.sources s on s.id = c.source_id
      left join reg.requirements r on r.id = c.requirement_id
      where c.status = 'open'
        and (p_id is null or c.id = p_id)
        and (p_id is not null or c.drafted_at is null)
      order by c.detected_at
      limit 20
    ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function public.reg_watch_draft_save(
  p_id uuid,
  p_summary text,
  p_classification text,
  p_proposed_edits jsonb,
  p_model text,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_id is null then
    raise exception 'Change id is required';
  end if;
  if p_error is null and (p_classification is null or p_classification not in
      ('editorial', 'date_change', 'substantive', 'likely_noise', 'unclear')) then
    raise exception 'Invalid draft classification';
  end if;

  update reg.changes
  set draft_summary = nullif(trim(coalesce(p_summary, '')), ''),
      draft_classification = case when p_error is null then p_classification else draft_classification end,
      draft_proposed_edits = case when p_error is null then coalesce(p_proposed_edits, '[]'::jsonb) else draft_proposed_edits end,
      draft_model = nullif(trim(coalesce(p_model, '')), ''),
      drafted_at = case when p_error is null then now() else drafted_at end,
      draft_error = nullif(trim(coalesce(p_error, '')), '')
  where id = p_id and status = 'open';

  if not found then
    raise exception 'Open change not found';
  end if;
end;
$$;

-- Control Centre list includes draft fields.
drop function if exists public.reg_admin_changes(text);
create or replace function public.reg_admin_changes(p_status text default 'open')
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
  draft_error text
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
         c.drafted_at, c.draft_error
  from reg.changes c
  join reg.sources s on s.id = c.source_id
  left join reg.requirements r on r.id = c.requirement_id
  left join public.profiles p on p.id = c.decided_by
  where p_status is null or c.status = p_status
  order by c.status = 'open' desc, c.detected_at desc;
end;
$$;

create or replace function public.reg_admin_watch_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can view the registry watcher';
  end if;
  return jsonb_build_object(
    'last_run', (select to_jsonb(w) from reg.watch_runs w order by w.started_at desc limit 1),
    'text_watched', (select count(*) from reg.requirements where watch_spec is not null and review_state in ('approved', 'draft')),
    'pages_watched', (select count(*) from reg.sources where watch_mode = 'page'),
    'versions_watched', (select count(*) from (
      select 1
      from reg.requirements r
      where r.watch_spec->>'type' = 'eu' and r.review_state in ('approved', 'draft')
      group by case
        when r.watch_spec->>'celex' ~ '^0[^-]+-\d{8}$' then regexp_replace(r.watch_spec->>'celex', '-\d{8}$', '')
        when left(r.watch_spec->>'celex', 1) = '3' then '0' || substr(r.watch_spec->>'celex', 2)
        else r.watch_spec->>'celex'
      end
    ) v),
    'effects_watched', (select count(distinct substring(p->>'url' from 'legislation\.gov\.uk/([^/]+/[0-9]+/[0-9]+)'))
      from reg.requirements r
      cross join lateral jsonb_array_elements(r.watch_spec->'parts') p
      where r.watch_spec->>'type' = 'uk' and r.review_state in ('approved', 'draft')),
    'feeds_watched', (select count(*) from reg.watch_feeds),
    'manual_sources', coalesce((select jsonb_agg(s.title order by s.display_order) from reg.sources s where s.watch_mode = 'manual'), '[]'::jsonb),
    'unwatched', coalesce((
      select jsonb_agg(r.key order by r.key)
      from reg.requirements r join reg.sources s on s.id = r.source_id
      where r.review_state in ('approved', 'draft') and r.watch_spec is null and s.watch_mode = 'none'
    ), '[]'::jsonb),
    'open', (select count(*) from reg.changes where status = 'open'),
    'open_undrafted', (select count(*) from reg.changes where status = 'open' and drafted_at is null)
  );
end;
$$;

revoke execute on function public.reg_watch_draft_payload(uuid) from public, anon, authenticated;
revoke execute on function public.reg_watch_draft_save(uuid, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.reg_watch_draft_payload(uuid) to service_role;
grant execute on function public.reg_watch_draft_save(uuid, text, text, jsonb, text, text) to service_role;
grant execute on function public.reg_admin_changes(text) to authenticated;
grant execute on function public.reg_admin_watch_status() to authenticated;
