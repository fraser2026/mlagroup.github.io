-- Phase 3d: publish accepted watcher changes into a methodology baseline.
-- Client change notices already compare assessment snapshots to live captured_hash
-- (asset_regulatory_changes). This step freezes the live registry and records which
-- accepted watcher items were included in that publish.

alter table reg.changes
  add column if not exists published_in_version_id uuid null
    references public.methodology_versions (id) on delete set null;

create index if not exists changes_unpublished_accepted_idx
  on reg.changes (status)
  where status = 'accepted' and published_in_version_id is null;

comment on column reg.changes.published_in_version_id is
  'Methodology version that first froze the registry after this change was accepted. Null until an MLA admin publishes a baseline.';

-- Extend publish: freeze registry, attach unpublished accepted watcher changes, note them.
create or replace function public.publish_methodology_version(
  p_version_label text,
  p_note text default null
)
returns public.methodology_versions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_controls jsonb;
  v_frameworks jsonb;
  v_maps jsonb;
  v_requirements jsonb;
  v_citations jsonb;
  v_watcher jsonb;
  v_snapshot jsonb;
  v_hash text;
  v_row public.methodology_versions;
  v_note text;
  v_watch_n int;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can publish methodology versions';
  end if;

  if p_version_label is null or length(trim(p_version_label)) = 0 then
    raise exception 'version_label is required';
  end if;

  select coalesce(jsonb_agg(to_jsonb(c) order by c.control_number nulls last, c.id), '[]'::jsonb)
  into v_controls
  from public.governance_controls c;

  select coalesce(jsonb_agg(to_jsonb(f) order by f.framework, f.display_order, f.id), '[]'::jsonb)
  into v_frameworks
  from public.compliance_frameworks f;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.display_order, m.id), '[]'::jsonb)
  into v_maps
  from public.control_requirement_map m
  where m.is_active is distinct from false;

  select coalesce(jsonb_agg(jsonb_build_object(
           'key', r.key,
           'source', s.key,
           'kind', r.kind,
           'citation', r.citation,
           'short_citation', r.short_citation,
           'title', r.title,
           'summary', r.summary,
           'applies_to', r.applies_to,
           'effective_from', r.effective_from,
           'effective_to', r.effective_to,
           'official_url', r.official_url,
           'captured_hash', r.captured_hash,
           'reviewed_at', r.reviewed_at
         ) order by r.key), '[]'::jsonb)
  into v_requirements
  from reg.requirements r
  join reg.sources s on s.id = r.source_id
  where r.review_state = 'approved';

  select coalesce(jsonb_agg(jsonb_build_object(
           'requirement', r.key,
           'target_type', c.target_type,
           'target_key', c.target_key,
           'is_primary', c.is_primary
         ) order by c.target_type, c.target_key, r.key), '[]'::jsonb)
  into v_citations
  from public.requirement_citations c
  join reg.requirements r on r.id = c.requirement_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id,
           'kind', c.kind,
           'source_key', s.key,
           'requirement_key', r.key,
           'citation', r.citation,
           'decided_at', c.decided_at,
           'draft_classification', c.draft_classification,
           'draft_summary', left(coalesce(c.draft_summary, ''), 400)
         ) order by c.decided_at nulls last, c.detected_at), '[]'::jsonb),
         count(*)
  into v_watcher, v_watch_n
  from reg.changes c
  join reg.sources s on s.id = c.source_id
  left join reg.requirements r on r.id = c.requirement_id
  where c.status = 'accepted' and c.published_in_version_id is null;

  v_snapshot := jsonb_build_object(
    'version', 2,
    'controls', v_controls,
    'frameworks', v_frameworks,
    'maps', v_maps,
    'requirements', v_requirements,
    'citations', v_citations,
    'watcher_changes', coalesce(v_watcher, '[]'::jsonb)
  );

  v_hash := substr(encode(extensions.digest(v_snapshot::text, 'sha256'), 'hex'), 1, 16);

  v_note := nullif(trim(coalesce(p_note, '')), '');
  if v_watch_n > 0 then
    v_note := trim(both from coalesce(v_note || E'\n', '') ||
      (v_watch_n::text || ' accepted source change' ||
       case when v_watch_n = 1 then '' else 's' end ||
       ' included from the registry watcher.'));
  end if;

  update public.methodology_versions
  set is_current = false
  where is_current;

  insert into public.methodology_versions (
    version_label,
    note,
    catalogue_hash,
    snapshot,
    is_current,
    published_by,
    published_at
  )
  values (
    trim(p_version_label),
    v_note,
    v_hash,
    v_snapshot,
    true,
    auth.uid(),
    now()
  )
  returning * into v_row;

  update reg.changes
  set published_in_version_id = v_row.id
  where status = 'accepted' and published_in_version_id is null;

  return v_row;
end;
$$;

comment on function public.publish_methodology_version(text, text) is
  'Freeze the live methodology catalogue and approved requirement registry into a named version. Attaches any accepted, unpublished registry watcher changes for provenance.';

-- Status for Source changes: what would be included in the next publish.
create or replace function public.reg_admin_publish_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_current record;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can view the registry watcher';
  end if;

  select v.id, v.version_label, v.published_at, v.catalogue_hash
  into v_current
  from public.methodology_versions v
  where v.is_current
  limit 1;

  return jsonb_build_object(
    'current_version', case when v_current.id is null then null else jsonb_build_object(
      'id', v_current.id,
      'version_label', v_current.version_label,
      'published_at', v_current.published_at,
      'catalogue_hash', v_current.catalogue_hash
    ) end,
    'accepted_unpublished', (
      select count(*) from reg.changes
      where status = 'accepted' and published_in_version_id is null
    ),
    'accepted_unpublished_kinds', coalesce((
      select jsonb_object_agg(kind, n)
      from (
        select c.kind, count(*)::int as n
        from reg.changes c
        where c.status = 'accepted' and c.published_in_version_id is null
        group by c.kind
      ) k
    ), '{}'::jsonb),
    'open', (select count(*) from reg.changes where status = 'open')
  );
end;
$$;

revoke execute on function public.reg_admin_publish_status() from public, anon;
grant execute on function public.reg_admin_publish_status() to authenticated;
grant execute on function public.publish_methodology_version(text, text) to authenticated;
