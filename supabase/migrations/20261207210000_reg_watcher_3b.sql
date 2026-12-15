-- Phase 3b: EU consolidated versions (CELLAR), UK unapplied effects, regulator feeds,
-- and FCA Handbook Notices. Still internal review only; nothing clients see moves on accept
-- except the watch baseline (fingerprint). Re-capture and publish stay 3c/3d.

-- ---------------------------------------------------------------- kinds and modes

alter table reg.changes drop constraint if exists changes_kind_check;
alter table reg.changes
  add constraint changes_kind_check
  check (kind in (
    'text_changed',
    'page_changed',
    'version_available',
    'effects_pending',
    'feed_item',
    'handbook_notice'
  ));

alter table reg.sources drop constraint if exists sources_watch_mode_check;
alter table reg.sources
  add constraint sources_watch_mode_check
  check (watch_mode in ('none', 'page', 'manual', 'feed'));

comment on column reg.sources.watch_mode is
  'page: hash the main text of the source page. feed: watch an Atom/RSS URL on this source. manual: checked by hand. none: watched per requirement or not at all.';

-- ---------------------------------------------------------------- feed watches (attributed to an existing source)

create table if not exists reg.watch_feeds (
  key text primary key,
  source_id uuid not null references reg.sources (id) on delete cascade,
  url text not null,
  kind text not null check (kind in ('feed_item', 'handbook_notice')),
  title_includes text null,
  fingerprint text null,
  checked_at timestamptz null
);

alter table reg.watch_feeds enable row level security;
grant select, insert, update on reg.watch_feeds to service_role;

comment on table reg.watch_feeds is
  'Atom/RSS watches for regulator publications. title_includes filters entries (case-insensitive). fingerprint is the hash of the last acknowledged entry set.';

-- Baselines for EU version and UK effects watches (one row per logical target).
create table if not exists reg.watch_state (
  kind text not null check (kind in ('eu_version', 'uk_effects')),
  target_key text not null,
  source_id uuid not null references reg.sources (id) on delete cascade,
  fingerprint text null,
  summary text null,
  checked_at timestamptz null,
  primary key (kind, target_key)
);

alter table reg.watch_state enable row level security;
grant select, insert, update on reg.watch_state to service_role;

comment on table reg.watch_state is
  'Last acknowledged fingerprint for EU consolidated CELEX watches and UK unapplied-effects feeds.';

-- ---------------------------------------------------------------- seed feeds

insert into reg.watch_feeds (key, source_id, url, kind, title_includes)
select v.key, s.id, v.url, v.kind, v.title_includes
from (values
  ('fca_news', 'fca_ai_approach',
   'https://www.fca.org.uk/news/rss.xml', 'feed_item', null::text),
  ('fca_handbook_notices', 'fca_handbook',
   'https://www.fca.org.uk/publications/rss.xml', 'handbook_notice', 'Handbook'),
  ('pra_news', 'pra_ss1_23',
   'https://www.bankofengland.co.uk/rss/news', 'feed_item', null::text)
) as v (key, source_key, url, kind, title_includes)
join reg.sources s on s.key = v.source_key
on conflict (key) do update
set url = excluded.url, kind = excluded.kind, title_includes = excluded.title_includes, source_id = excluded.source_id;

-- ---------------------------------------------------------------- targets

create or replace function public.reg_watch_targets()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'requirements', coalesce((
      select jsonb_agg(jsonb_build_object('key', r.key, 'spec', r.watch_spec, 'hash', r.captured_hash) order by r.key)
      from reg.requirements r
      where r.watch_spec is not null and r.review_state in ('approved', 'draft')
    ), '[]'::jsonb),
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object('key', s.key, 'url', s.url, 'hash', s.watch_hash) order by s.key)
      from reg.sources s
      where s.watch_mode = 'page'
    ), '[]'::jsonb),
    -- One EU version watch per distinct CELEX base, attributed to the law source.
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', x.source_key,
        'base_celex', x.base_celex,
        'pinned_celex', x.pinned_celex,
        'fingerprint', ws.fingerprint
      ) order by x.source_key)
      from (
        select
          s.key as source_key,
          s.id as source_id,
          case
            when r.watch_spec->>'celex' ~ '^0[^-]+-\d{8}$'
              then regexp_replace(r.watch_spec->>'celex', '-\d{8}$', '')
            when left(r.watch_spec->>'celex', 1) = '3'
              then '0' || substr(r.watch_spec->>'celex', 2)
            else r.watch_spec->>'celex'
          end as base_celex,
          max(r.watch_spec->>'celex') as pinned_celex
        from reg.requirements r
        join reg.sources s on s.id = r.source_id
        where r.watch_spec->>'type' = 'eu'
          and r.watch_spec->>'celex' is not null
          and r.review_state in ('approved', 'draft')
        group by s.key, s.id,
          case
            when r.watch_spec->>'celex' ~ '^0[^-]+-\d{8}$'
              then regexp_replace(r.watch_spec->>'celex', '-\d{8}$', '')
            when left(r.watch_spec->>'celex', 1) = '3'
              then '0' || substr(r.watch_spec->>'celex', 2)
            else r.watch_spec->>'celex'
          end
      ) x
      left join reg.watch_state ws
        on ws.kind = 'eu_version' and ws.target_key = x.base_celex
    ), '[]'::jsonb),
    -- One UK effects watch per instrument path derived from watched UK URLs.
    'effects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', x.source_key,
        'instrument', x.instrument,
        'feed_url', 'https://www.legislation.gov.uk/changes/unapplied/affected/' || x.instrument || '/data.feed',
        'fingerprint', ws.fingerprint
      ) order by x.source_key)
      from (
        select distinct
          s.key as source_key,
          s.id as source_id,
          substring(p->>'url' from 'legislation\.gov\.uk/([^/]+/[0-9]+/[0-9]+)') as instrument
        from reg.requirements r
        join reg.sources s on s.id = r.source_id
        cross join lateral jsonb_array_elements(r.watch_spec->'parts') p
        where r.watch_spec->>'type' = 'uk'
          and r.review_state in ('approved', 'draft')
          and p->>'url' ~ 'legislation\.gov\.uk/[^/]+/[0-9]+/[0-9]+'
      ) x
      left join reg.watch_state ws
        on ws.kind = 'uk_effects' and ws.target_key = x.instrument
      where x.instrument is not null
    ), '[]'::jsonb),
    'feeds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', f.key,
        'source_key', s.key,
        'url', f.url,
        'kind', f.kind,
        'title_includes', f.title_includes,
        'fingerprint', f.fingerprint
      ) order by f.key)
      from reg.watch_feeds f
      join reg.sources s on s.id = f.source_id
    ), '[]'::jsonb)
  );
$$;

-- p_results items may also be target version|effects|feed with kind for feed rows.
create or replace function public.reg_watch_record(p_trigger text, p_results jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_item jsonb;
  v_req reg.requirements;
  v_src reg.sources;
  v_feed reg.watch_feeds;
  v_checked int := 0;
  v_changed int := 0;
  v_failures jsonb := '[]'::jsonb;
  v_hash text;
  v_kind text;
  v_target_key text;
begin
  insert into reg.watch_runs (trigger) values (coalesce(nullif(p_trigger, ''), 'schedule'))
  returning id into v_run;

  for v_item in select * from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) loop
    v_checked := v_checked + 1;
    if not coalesce((v_item->>'ok')::boolean, false) then
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'target', v_item->>'target', 'key', v_item->>'key', 'error', left(coalesce(v_item->>'error', 'Unknown error'), 300)));
      continue;
    end if;
    v_hash := v_item->>'hash';

    if v_item->>'target' = 'requirement' then
      select * into v_req from reg.requirements where key = v_item->>'key';
      if v_req.id is null or v_req.captured_hash = v_hash then
        update reg.changes set status = 'dismissed', decided_at = now(), note = 'Source matches the registry again'
        where requirement_id = v_req.id and status = 'open' and v_req.id is not null;
        continue;
      end if;
      if exists (select 1 from reg.changes c where c.requirement_id = v_req.id and c.after_hash = v_hash and c.status <> 'open') then
        continue;
      end if;
      insert into reg.changes (run_id, source_id, requirement_id, kind, url, before_hash, after_hash, before_text, after_text)
      values (v_run, v_req.source_id, v_req.id, 'text_changed', v_item->>'url', v_req.captured_hash, v_hash,
              v_req.captured_text, v_item->>'text')
      on conflict ((coalesce(requirement_id, source_id)), kind) where status = 'open'
      do update set after_hash = excluded.after_hash, after_text = excluded.after_text, url = excluded.url,
                    run_id = excluded.run_id, last_seen_at = now(),
                    detected_at = case when reg.changes.after_hash = excluded.after_hash then reg.changes.detected_at else now() end;
      v_changed := v_changed + 1;

    elsif v_item->>'target' = 'page' then
      select * into v_src from reg.sources where key = v_item->>'key';
      if v_src.id is null then continue; end if;
      update reg.sources set watch_checked_at = now() where id = v_src.id;
      if v_src.watch_hash is null then
        update reg.sources set watch_hash = v_hash, watch_text = v_item->>'text' where id = v_src.id;
        continue;
      end if;
      if v_src.watch_hash = v_hash then
        update reg.changes set status = 'dismissed', decided_at = now(), note = 'Page matches the registry again'
        where source_id = v_src.id and requirement_id is null and kind = 'page_changed' and status = 'open';
        continue;
      end if;
      if exists (select 1 from reg.changes c where c.source_id = v_src.id and c.requirement_id is null
                 and c.kind = 'page_changed' and c.after_hash = v_hash and c.status <> 'open') then
        continue;
      end if;
      insert into reg.changes (run_id, source_id, kind, url, before_hash, after_hash, before_text, after_text)
      values (v_run, v_src.id, 'page_changed', v_item->>'url', v_src.watch_hash, v_hash, v_src.watch_text, v_item->>'text')
      on conflict ((coalesce(requirement_id, source_id)), kind) where status = 'open'
      do update set after_hash = excluded.after_hash, after_text = excluded.after_text, url = excluded.url,
                    run_id = excluded.run_id, last_seen_at = now(),
                    detected_at = case when reg.changes.after_hash = excluded.after_hash then reg.changes.detected_at else now() end;
      v_changed := v_changed + 1;

    elsif v_item->>'target' = 'version' then
      v_kind := 'version_available';
      v_target_key := v_item->>'target_key';
      select * into v_src from reg.sources where key = v_item->>'key';
      if v_src.id is null or v_target_key is null then continue; end if;
      insert into reg.watch_state (kind, target_key, source_id, fingerprint, summary, checked_at)
      values ('eu_version', v_target_key, v_src.id, null, null, now())
      on conflict (kind, target_key) do update set checked_at = now(), source_id = excluded.source_id;
      if not exists (
        select 1 from reg.watch_state ws
        where ws.kind = 'eu_version' and ws.target_key = v_target_key and ws.fingerprint is not null
      ) then
        update reg.watch_state
        set fingerprint = v_hash, summary = left(coalesce(v_item->>'text', ''), 500)
        where kind = 'eu_version' and target_key = v_target_key;
        continue;
      end if;
      if exists (
        select 1 from reg.watch_state ws
        where ws.kind = 'eu_version' and ws.target_key = v_target_key and ws.fingerprint = v_hash
      ) then
        update reg.changes set status = 'dismissed', decided_at = now(), note = 'Latest consolidated version matches the acknowledged baseline'
        where source_id = v_src.id and requirement_id is null and kind = v_kind and status = 'open';
        continue;
      end if;
      if exists (
        select 1 from reg.changes c
        where c.source_id = v_src.id and c.requirement_id is null and c.kind = v_kind
          and c.after_hash = v_hash and c.status <> 'open'
      ) then
        continue;
      end if;
      insert into reg.changes (run_id, source_id, kind, url, before_hash, after_hash, before_text, after_text)
      select v_run, v_src.id, v_kind, v_item->>'url', ws.fingerprint, v_hash, ws.summary, v_item->>'text'
      from reg.watch_state ws
      where ws.kind = 'eu_version' and ws.target_key = v_target_key
      on conflict ((coalesce(requirement_id, source_id)), kind) where status = 'open'
      do update set after_hash = excluded.after_hash, after_text = excluded.after_text, url = excluded.url,
                    run_id = excluded.run_id, last_seen_at = now(),
                    detected_at = case when reg.changes.after_hash = excluded.after_hash then reg.changes.detected_at else now() end;
      v_changed := v_changed + 1;

    elsif v_item->>'target' = 'effects' then
      v_kind := 'effects_pending';
      v_target_key := v_item->>'target_key';
      select * into v_src from reg.sources where key = v_item->>'key';
      if v_src.id is null or v_target_key is null then continue; end if;
      insert into reg.watch_state (kind, target_key, source_id, fingerprint, summary, checked_at)
      values ('uk_effects', v_target_key, v_src.id, null, null, now())
      on conflict (kind, target_key) do update set checked_at = now(), source_id = excluded.source_id;
      if not exists (
        select 1 from reg.watch_state ws
        where ws.kind = 'uk_effects' and ws.target_key = v_target_key and ws.fingerprint is not null
      ) then
        update reg.watch_state
        set fingerprint = v_hash, summary = left(coalesce(v_item->>'text', ''), 500)
        where kind = 'uk_effects' and target_key = v_target_key;
        continue;
      end if;
      if exists (
        select 1 from reg.watch_state ws
        where ws.kind = 'uk_effects' and ws.target_key = v_target_key and ws.fingerprint = v_hash
      ) then
        update reg.changes set status = 'dismissed', decided_at = now(), note = 'Unapplied effects match the acknowledged baseline'
        where source_id = v_src.id and requirement_id is null and kind = v_kind and status = 'open';
        continue;
      end if;
      if exists (
        select 1 from reg.changes c
        where c.source_id = v_src.id and c.requirement_id is null and c.kind = v_kind
          and c.after_hash = v_hash and c.status <> 'open'
      ) then
        continue;
      end if;
      insert into reg.changes (run_id, source_id, kind, url, before_hash, after_hash, before_text, after_text)
      select v_run, v_src.id, v_kind, v_item->>'url', ws.fingerprint, v_hash, ws.summary, v_item->>'text'
      from reg.watch_state ws
      where ws.kind = 'uk_effects' and ws.target_key = v_target_key
      on conflict ((coalesce(requirement_id, source_id)), kind) where status = 'open'
      do update set after_hash = excluded.after_hash, after_text = excluded.after_text, url = excluded.url,
                    run_id = excluded.run_id, last_seen_at = now(),
                    detected_at = case when reg.changes.after_hash = excluded.after_hash then reg.changes.detected_at else now() end;
      v_changed := v_changed + 1;

    elsif v_item->>'target' = 'feed' then
      v_kind := coalesce(nullif(v_item->>'kind', ''), 'feed_item');
      select * into v_feed from reg.watch_feeds where key = v_item->>'key';
      if v_feed.key is null then continue; end if;
      update reg.watch_feeds set checked_at = now() where key = v_feed.key;
      if v_feed.fingerprint is null then
        update reg.watch_feeds set fingerprint = v_hash where key = v_feed.key;
        continue;
      end if;
      if v_feed.fingerprint = v_hash then
        update reg.changes set status = 'dismissed', decided_at = now(), note = 'Feed matches the acknowledged baseline'
        where source_id = v_feed.source_id and requirement_id is null and kind = v_kind and status = 'open';
        continue;
      end if;
      if exists (
        select 1 from reg.changes c
        where c.source_id = v_feed.source_id and c.requirement_id is null and c.kind = v_kind
          and c.after_hash = v_hash and c.status <> 'open'
      ) then
        continue;
      end if;
      insert into reg.changes (run_id, source_id, kind, url, before_hash, after_hash, before_text, after_text)
      values (v_run, v_feed.source_id, v_kind, v_item->>'url', v_feed.fingerprint, v_hash, null, v_item->>'text')
      on conflict ((coalesce(requirement_id, source_id)), kind) where status = 'open'
      do update set after_hash = excluded.after_hash, after_text = excluded.after_text, url = excluded.url,
                    run_id = excluded.run_id, last_seen_at = now(),
                    detected_at = case when reg.changes.after_hash = excluded.after_hash then reg.changes.detected_at else now() end;
      v_changed := v_changed + 1;
    end if;
  end loop;

  update reg.watch_runs
  set finished_at = now(), checked = v_checked, changed = v_changed,
      failed = jsonb_array_length(v_failures), failures = v_failures
  where id = v_run;

  return jsonb_build_object('run_id', v_run, 'checked', v_checked, 'changed', v_changed,
                            'failed', jsonb_array_length(v_failures));
end;
$$;

-- Accepting a 3b notice only advances the watch baseline. Text re-capture and client publish stay later phases.
create or replace function public.reg_admin_decide_change(p_id uuid, p_decision text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_change reg.changes;
  v_req reg.requirements;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can review registry changes';
  end if;
  if p_decision not in ('accept', 'dismiss') then
    raise exception 'Decision must be accept or dismiss';
  end if;

  select * into v_change from reg.changes where id = p_id for update;
  if v_change.id is null or v_change.status <> 'open' then
    raise exception 'Change not found or already decided';
  end if;

  if p_decision = 'accept' then
    if v_change.kind = 'text_changed' then
      select * into v_req from reg.requirements where id = v_change.requirement_id;
      update reg.requirements
      set captured_text = v_change.after_text,
          captured_hash = v_change.after_hash,
          captured_url = coalesce(v_change.url, captured_url),
          captured_at = now(),
          updated_at = now()
      where id = v_change.requirement_id;
      insert into reg.review_log (requirement_id, action, changes, note, actor)
      values (v_change.requirement_id, 'edit',
              jsonb_build_object('captured_hash', jsonb_build_object('from', v_req.captured_hash, 'to', v_change.after_hash)),
              coalesce(nullif(trim(coalesce(p_note, '')), ''), 'Accepted text change from the official source'),
              auth.uid());
    elsif v_change.kind = 'page_changed' then
      update reg.sources
      set watch_hash = v_change.after_hash, watch_text = v_change.after_text
      where id = v_change.source_id;
    elsif v_change.kind = 'version_available' then
      update reg.watch_state
      set fingerprint = v_change.after_hash,
          summary = left(coalesce(v_change.after_text, summary), 500),
          checked_at = now()
      where source_id = v_change.source_id and kind = 'eu_version';
    elsif v_change.kind = 'effects_pending' then
      update reg.watch_state
      set fingerprint = v_change.after_hash,
          summary = left(coalesce(v_change.after_text, summary), 500),
          checked_at = now()
      where source_id = v_change.source_id and kind = 'uk_effects';
    elsif v_change.kind in ('feed_item', 'handbook_notice') then
      update reg.watch_feeds
      set fingerprint = v_change.after_hash, checked_at = now()
      where source_id = v_change.source_id and kind = v_change.kind;
    end if;
  end if;

  update reg.changes
  set status = case when p_decision = 'accept' then 'accepted' else 'dismissed' end,
      decided_by = auth.uid(), decided_at = now(),
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = p_id;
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
    'open', (select count(*) from reg.changes where status = 'open')
  );
end;
$$;

revoke execute on function public.reg_watch_targets() from public, anon, authenticated;
revoke execute on function public.reg_watch_record(text, jsonb) from public, anon, authenticated;
grant execute on function public.reg_watch_targets() to service_role;
grant execute on function public.reg_watch_record(text, jsonb) to service_role;
