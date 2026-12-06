-- Phase 3a: regulatory watcher, text watch and review queue.
--
-- The reg-watch edge function re-reads watched requirements from their official source (CELLAR
-- for EU law, legislation.gov.uk for UK law) and the pages of watched guidance documents, then
-- calls reg_watch_record. A difference opens a change in reg.changes; nothing a client sees moves
-- until an MLA admin accepts it in Control Centre and edits the requirement where needed.

-- ---------------------------------------------------------------- watch settings

alter table reg.requirements
  add column if not exists watch_spec jsonb null;

comment on column reg.requirements.watch_spec is
  'How the watcher re-reads the captured text. {"type":"eu","celex","article","para"} or {"type":"eu","celex","annex","point","letter"}, or {"type":"uk","parts":[{"url","id"}]}. Null: not watched by text.';

alter table reg.sources
  add column if not exists watch_mode text not null default 'none',
  add column if not exists watch_hash text null,
  add column if not exists watch_text text null,
  add column if not exists watch_checked_at timestamptz null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sources_watch_mode_check') then
    alter table reg.sources add constraint sources_watch_mode_check
      check (watch_mode in ('none', 'page', 'manual'));
  end if;
end;
$$;

comment on column reg.sources.watch_mode is
  'page: the watcher hashes the main text of the source page. manual: cannot be read by a script (paywall, bot challenge or script-only site); checked by hand. none: watched per requirement or not at all.';

-- ---------------------------------------------------------------- runs and changes

create table if not exists reg.watch_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz null,
  trigger text not null default 'schedule' check (trigger in ('schedule', 'manual')),
  checked integer not null default 0,
  changed integer not null default 0,
  failed integer not null default 0,
  failures jsonb not null default '[]'::jsonb
);

create table if not exists reg.changes (
  id uuid primary key default gen_random_uuid(),
  run_id uuid null references reg.watch_runs (id) on delete set null,
  source_id uuid not null references reg.sources (id) on delete cascade,
  requirement_id uuid null references reg.requirements (id) on delete cascade,
  kind text not null check (kind in ('text_changed', 'page_changed')),
  url text null,
  before_hash text null,
  after_hash text not null,
  before_text text null,
  after_text text null,
  detected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  decided_by uuid null,
  decided_at timestamptz null,
  note text null
);

create unique index if not exists changes_one_open_per_target
  on reg.changes (coalesce(requirement_id, source_id), kind)
  where status = 'open';

create index if not exists changes_status_idx on reg.changes (status, detected_at desc);

alter table reg.watch_runs enable row level security;
alter table reg.changes enable row level security;
grant select, insert, update on reg.watch_runs, reg.changes to service_role;

comment on table reg.changes is
  'Differences the watcher found between the registry and the official source. One open change per requirement or source page; decided by an MLA admin.';

-- ---------------------------------------------------------------- seed: requirement text watch

update reg.requirements r
set watch_spec = l.spec::jsonb
from (values
  ('eu_ai_act:art4', '{"type":"eu","celex":"02024R1689-20260727","article":"4"}'),
  ('eu_ai_act:art4a', '{"type":"eu","celex":"02024R1689-20260727","article":"4a"}'),
  ('eu_ai_act:art5', '{"type":"eu","celex":"02024R1689-20260727","article":"5"}'),
  ('eu_ai_act:art6', '{"type":"eu","celex":"02024R1689-20260727","article":"6"}'),
  ('eu_ai_act:annex3(4)', '{"type":"eu","celex":"02024R1689-20260727","annex":"III","point":"4"}'),
  ('eu_ai_act:annex3(5)(b)', '{"type":"eu","celex":"02024R1689-20260727","annex":"III","point":"5","letter":"b"}'),
  ('eu_ai_act:annex3(5)(c)', '{"type":"eu","celex":"02024R1689-20260727","annex":"III","point":"5","letter":"c"}'),
  ('eu_ai_act:art9', '{"type":"eu","celex":"02024R1689-20260727","article":"9"}'),
  ('eu_ai_act:art10', '{"type":"eu","celex":"02024R1689-20260727","article":"10"}'),
  ('eu_ai_act:art11', '{"type":"eu","celex":"02024R1689-20260727","article":"11"}'),
  ('eu_ai_act:art12', '{"type":"eu","celex":"02024R1689-20260727","article":"12"}'),
  ('eu_ai_act:art13', '{"type":"eu","celex":"02024R1689-20260727","article":"13"}'),
  ('eu_ai_act:art14', '{"type":"eu","celex":"02024R1689-20260727","article":"14"}'),
  ('eu_ai_act:art15', '{"type":"eu","celex":"02024R1689-20260727","article":"15"}'),
  ('eu_ai_act:art17', '{"type":"eu","celex":"02024R1689-20260727","article":"17"}'),
  ('eu_ai_act:art26', '{"type":"eu","celex":"02024R1689-20260727","article":"26"}'),
  ('eu_ai_act:art26(1)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":1}'),
  ('eu_ai_act:art26(2)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":2}'),
  ('eu_ai_act:art26(5)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":5}'),
  ('eu_ai_act:art26(6)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":6}'),
  ('eu_ai_act:art26(7)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":7}'),
  ('eu_ai_act:art26(9)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":9}'),
  ('eu_ai_act:art26(11)', '{"type":"eu","celex":"02024R1689-20260727","article":"26","para":11}'),
  ('eu_ai_act:art27', '{"type":"eu","celex":"02024R1689-20260727","article":"27"}'),
  ('eu_ai_act:art50', '{"type":"eu","celex":"02024R1689-20260727","article":"50"}'),
  ('eu_ai_act:art50(1)', '{"type":"eu","celex":"02024R1689-20260727","article":"50","para":1}'),
  ('eu_ai_act:art50(2)', '{"type":"eu","celex":"02024R1689-20260727","article":"50","para":2}'),
  ('eu_ai_act:art50(4)', '{"type":"eu","celex":"02024R1689-20260727","article":"50","para":4}'),
  ('eu_ai_act:art86', '{"type":"eu","celex":"02024R1689-20260727","article":"86"}'),
  ('eu_ai_act:art99', '{"type":"eu","celex":"02024R1689-20260727","article":"99"}'),
  ('eu_gdpr:art5', '{"type":"eu","celex":"32016R0679","article":"5"}'),
  ('eu_gdpr:art22', '{"type":"eu","celex":"32016R0679","article":"22"}'),
  ('eu_gdpr:art32', '{"type":"eu","celex":"32016R0679","article":"32"}'),
  ('eu_gdpr:art35', '{"type":"eu","celex":"32016R0679","article":"35"}'),
  ('eu_dora:art17', '{"type":"eu","celex":"32022R2554","article":"17"}'),
  ('eu_dora:art19', '{"type":"eu","celex":"32022R2554","article":"19"}'),
  ('eu_dora:art28', '{"type":"eu","celex":"32022R2554","article":"28"}'),
  ('uk_gdpr:art5', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/5","id":"article-5"}]}'),
  ('uk_gdpr:art6', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/6","id":"article-6"}]}'),
  ('uk_gdpr:art13-14', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/13","id":"article-13"},{"url":"https://www.legislation.gov.uk/eur/2016/679/article/14","id":"article-14"}]}'),
  ('uk_gdpr:art22a-22d', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/22A","id":"article-22A"},{"url":"https://www.legislation.gov.uk/eur/2016/679/article/22B","id":"article-22B"},{"url":"https://www.legislation.gov.uk/eur/2016/679/article/22C","id":"article-22C"},{"url":"https://www.legislation.gov.uk/eur/2016/679/article/22D","id":"article-22D"}]}'),
  ('uk_gdpr:art22b', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/22B","id":"article-22B"}]}'),
  ('uk_gdpr:art22c', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/22C","id":"article-22C"}]}'),
  ('uk_gdpr:art25', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/25","id":"article-25"}]}'),
  ('uk_gdpr:art28', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/28","id":"article-28"}]}'),
  ('uk_gdpr:art30', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/30","id":"article-30"}]}'),
  ('uk_gdpr:art32', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/32","id":"article-32"}]}'),
  ('uk_gdpr:art35', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/eur/2016/679/article/35","id":"article-35"}]}'),
  ('uk_dpa_2018:s164a', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/ukpga/2018/12/section/164A","id":"section-164A"}]}'),
  ('uk_fsma_2000:s19', '{"type":"uk","parts":[{"url":"https://www.legislation.gov.uk/ukpga/2000/8/section/19","id":"section-19"}]}')
) as l (key, spec)
where r.key = l.key and r.captured_hash is not null;

-- Guidance documents: watch the page. ISO is paywalled behind a bot challenge and the FCA
-- Handbook renders by script only, so both are checked by hand.
update reg.sources set watch_mode = 'page'
where key in ('fca_ai_approach', 'fca_ai_good_practice', 'fca_fg21_1', 'fca_ps22_9',
              'pra_ss1_23', 'pra_ss2_21', 'ico_accountability', 'ico_ai_guidance');
update reg.sources set watch_mode = 'manual' where key in ('iso_42001', 'fca_handbook');

-- ---------------------------------------------------------------- edge function surface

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
    ), '[]'::jsonb)
  );
$$;

-- p_results: [{"target":"requirement"|"page","key","ok":bool,"hash","text","url","error"}]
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
  v_checked int := 0;
  v_changed int := 0;
  v_failures jsonb := '[]'::jsonb;
  v_hash text;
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
      -- A decision already taken on this exact text is not reopened.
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
        where source_id = v_src.id and requirement_id is null and status = 'open';
        continue;
      end if;
      if exists (select 1 from reg.changes c where c.source_id = v_src.id and c.requirement_id is null
                 and c.after_hash = v_hash and c.status <> 'open') then
        continue;
      end if;
      insert into reg.changes (run_id, source_id, kind, url, before_hash, after_hash, before_text, after_text)
      values (v_run, v_src.id, 'page_changed', v_item->>'url', v_src.watch_hash, v_hash, v_src.watch_text, v_item->>'text')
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

-- ---------------------------------------------------------------- Control Centre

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
  impact jsonb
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
         )
  from reg.changes c
  join reg.sources s on s.id = c.source_id
  left join reg.requirements r on r.id = c.requirement_id
  left join public.profiles p on p.id = c.decided_by
  where p_status is null or c.status = p_status
  order by c.status = 'open' desc, c.detected_at desc;
end;
$$;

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
    else
      update reg.sources
      set watch_hash = v_change.after_hash, watch_text = v_change.after_text
      where id = v_change.source_id;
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

-- ---------------------------------------------------------------- cron secret and schedule

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'reg_watch_cron') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'reg_watch_cron',
      'Authenticates the scheduled reg-watch edge function run.'
    );
  end if;
end;
$$;

create or replace function public.reg_watch_cron_ok(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_secret is null or length(p_secret) < 32 then
    return false;
  end if;
  return exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'reg_watch_cron' and s.decrypted_secret = p_secret
  );
end;
$$;

select cron.unschedule(jobid) from cron.job where jobname = 'reg-watch-weekly';

select cron.schedule(
  'reg-watch-weekly',
  '0 6 * * 1',
  $job$
  select net.http_post(
    url := 'https://hueftewwenjaiagdoqmb.supabase.co/functions/v1/reg-watch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reg_watch_cron')
    ),
    body := '{"trigger":"schedule"}'::jsonb,
    timeout_milliseconds := 300000
  );
  $job$
);

-- ---------------------------------------------------------------- grants

revoke execute on function public.reg_watch_targets() from public, anon, authenticated;
revoke execute on function public.reg_watch_record(text, jsonb) from public, anon, authenticated;
revoke execute on function public.reg_watch_cron_ok(text) from public, anon, authenticated;
revoke execute on function public.reg_admin_changes(text) from public, anon;
revoke execute on function public.reg_admin_decide_change(uuid, text, text) from public, anon;
revoke execute on function public.reg_admin_watch_status() from public, anon;

grant execute on function public.reg_watch_targets() to service_role;
grant execute on function public.reg_watch_record(text, jsonb) to service_role;
grant execute on function public.reg_watch_cron_ok(text) to service_role;
grant execute on function public.reg_admin_changes(text) to authenticated;
grant execute on function public.reg_admin_decide_change(uuid, text, text) to authenticated;
grant execute on function public.reg_admin_watch_status() to authenticated;
