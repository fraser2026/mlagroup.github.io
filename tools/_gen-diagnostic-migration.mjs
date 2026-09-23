import { readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sections = JSON.parse(readFileSync(join(root, 'tools/_diagnostic-seed.json'), 'utf8'))

// Mark multi q1_2 optional; everything else required for Continue.
for (const sec of sections) {
  for (const q of sec.questions || []) {
    q.is_required = q.question_kind !== 'multi'
  }
}

writeFileSync(join(root, 'tools/_diagnostic-seed.json'), JSON.stringify(sections, null, 2) + '\n')

const j = JSON.stringify(sections)

const sql = `-- Phase 2d: Diagnostic (org-wide) question bank.
-- Separate from assessment_questions (per-asset). Scoring engine keeps stable question_keys;
-- Control Centre edits prompts/options. Multi (q1_2) + uncertainty flags live in options jsonb.

create table if not exists public.diagnostic_sections (
  section_key text primary key,
  title text not null,
  description text null,
  display_order integer not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.diagnostic_questions (
  id uuid primary key default gen_random_uuid(),
  section_key text not null references public.diagnostic_sections(section_key) on delete cascade,
  question_key text not null unique,
  prompt text not null,
  hint text null,
  question_kind text not null default 'single' check (question_kind in ('single', 'multi')),
  is_required boolean not null default true,
  display_order integer not null default 0,
  is_active boolean not null default true,
  options jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint diagnostic_questions_options_is_array check (jsonb_typeof(options) = 'array')
);

create index if not exists diagnostic_questions_section_order_idx
  on public.diagnostic_questions (section_key, display_order)
  where is_active;

comment on table public.diagnostic_sections is
  'Org-wide diagnostic domains (lead funnel). Not the per-asset assessment engine.';
comment on table public.diagnostic_questions is
  'Diagnostic prompts + options. question_key feeds scoring, priority flags, and high-risk additions.';

alter table public.diagnostic_sections enable row level security;
alter table public.diagnostic_questions enable row level security;

drop policy if exists dqs_select on public.diagnostic_sections;
create policy dqs_select on public.diagnostic_sections for select to anon, authenticated using (true);
drop policy if exists dqs_mla_admin_write on public.diagnostic_sections;
create policy dqs_mla_admin_write on public.diagnostic_sections for all to authenticated
  using (public.is_mla_admin()) with check (public.is_mla_admin());

drop policy if exists dqq_select on public.diagnostic_questions;
create policy dqq_select on public.diagnostic_questions for select to anon, authenticated using (true);
drop policy if exists dqq_mla_admin_write on public.diagnostic_questions;
create policy dqq_mla_admin_write on public.diagnostic_questions for all to authenticated
  using (public.is_mla_admin()) with check (public.is_mla_admin());

grant select on public.diagnostic_sections to anon, authenticated;
grant select, insert, update, delete on public.diagnostic_sections to authenticated;
grant select on public.diagnostic_questions to anon, authenticated;
grant select, insert, update, delete on public.diagnostic_questions to authenticated;
`

const seedSql = `do $do$
declare
  seed jsonb := $json$${j}$json$::jsonb;
  sec jsonb;
  q jsonb;
begin
  if exists (select 1 from public.diagnostic_questions limit 1) then
    return;
  end if;
  for sec in select * from jsonb_array_elements(seed) loop
    insert into public.diagnostic_sections (section_key, title, description, display_order)
    values (
      sec->>'section_key',
      sec->>'title',
      sec->>'description',
      coalesce((sec->>'display_order')::int, 0)
    )
    on conflict (section_key) do update set
      title = excluded.title,
      description = excluded.description,
      display_order = excluded.display_order,
      is_active = true,
      updated_at = now();
    for q in select * from jsonb_array_elements(sec->'questions') loop
      insert into public.diagnostic_questions (
        section_key, question_key, prompt, hint, question_kind, is_required, display_order, options
      )
      values (
        sec->>'section_key',
        q->>'question_key',
        q->>'prompt',
        nullif(q->>'hint',''),
        case when q->>'question_kind' = 'multi' then 'multi' else 'single' end,
        coalesce((q->>'is_required')::boolean, true),
        coalesce((q->>'display_order')::int, 0),
        coalesce(q->'options', '[]'::jsonb)
      )
      on conflict (question_key) do update set
        section_key = excluded.section_key,
        prompt = excluded.prompt,
        hint = excluded.hint,
        question_kind = excluded.question_kind,
        is_required = excluded.is_required,
        display_order = excluded.display_order,
        options = excluded.options,
        is_active = true,
        updated_at = now();
    end loop;
  end loop;
end
$do$;
`

writeFileSync(join(root, 'supabase/migrations/20260915230000_diagnostic_question_bank.sql'), sql + '\n' + seedSql)
writeFileSync(join(root, 'tools/_diagnostic-seed.sql'), seedSql)
console.log('wrote diagnostic migration + seed', sections.length, 'sections')
