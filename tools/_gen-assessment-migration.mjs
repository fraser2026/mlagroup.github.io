import { readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sections = JSON.parse(readFileSync(join(root, 'tools/_assessment-seed.json'), 'utf8'))
const jsonLiteral = JSON.stringify(sections).replace(/'/g, "''")

const sql = `-- Phase 2c: Asset assessment question bank (per-AI-asset engine).
-- Separate from diagnostic org-funnel questions. UI chrome stays in assessment.html;
-- Control Centre edits prompt/options/scores. Scoring keys (q1_1 etc.) must stay stable.

create table if not exists public.assessment_sections (
  section_key text primary key,
  title text not null,
  description text null,
  regulatory_basis text null,
  display_order integer not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.assessment_questions (
  id uuid primary key default gen_random_uuid(),
  section_key text not null references public.assessment_sections(section_key) on delete cascade,
  question_key text not null unique,
  prompt text not null,
  hint text null,
  display_order integer not null default 0,
  is_active boolean not null default true,
  options jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint assessment_questions_options_is_array check (jsonb_typeof(options) = 'array')
);

create index if not exists assessment_questions_section_order_idx
  on public.assessment_questions (section_key, display_order)
  where is_active;

comment on table public.assessment_sections is
  'Per-asset AI system assessment domains. Not the org diagnostic engine.';
comment on table public.assessment_questions is
  'Per-asset assessment prompts + scored options (jsonb). question_key feeds the scoring engine.';

alter table public.assessment_sections enable row level security;
alter table public.assessment_questions enable row level security;

drop policy if exists as_select on public.assessment_sections;
create policy as_select on public.assessment_sections for select to anon, authenticated using (true);
drop policy if exists as_mla_admin_write on public.assessment_sections;
create policy as_mla_admin_write on public.assessment_sections for all to authenticated
  using (public.is_mla_admin()) with check (public.is_mla_admin());

drop policy if exists aq_select on public.assessment_questions;
create policy aq_select on public.assessment_questions for select to anon, authenticated using (true);
drop policy if exists aq_mla_admin_write on public.assessment_questions;
create policy aq_mla_admin_write on public.assessment_questions for all to authenticated
  using (public.is_mla_admin()) with check (public.is_mla_admin());

grant select on public.assessment_sections to anon, authenticated;
grant select, insert, update, delete on public.assessment_sections to authenticated;
grant select on public.assessment_questions to anon, authenticated;
grant select, insert, update, delete on public.assessment_questions to authenticated;

do $$
declare
  seed jsonb := '${jsonLiteral}'::jsonb;
  sec jsonb;
  q jsonb;
begin
  if exists (select 1 from public.assessment_questions limit 1) then
    return;
  end if;

  for sec in select * from jsonb_array_elements(seed)
  loop
    insert into public.assessment_sections (section_key, title, description, regulatory_basis, display_order)
    values (
      sec->>'section_key',
      sec->>'title',
      sec->>'description',
      sec->>'regulatory_basis',
      coalesce((sec->>'display_order')::int, 0)
    )
    on conflict (section_key) do update set
      title = excluded.title,
      description = excluded.description,
      regulatory_basis = excluded.regulatory_basis,
      display_order = excluded.display_order,
      is_active = true,
      updated_at = now();

    for q in select * from jsonb_array_elements(sec->'questions')
    loop
      insert into public.assessment_questions (section_key, question_key, prompt, hint, display_order, options)
      values (
        sec->>'section_key',
        q->>'question_key',
        q->>'prompt',
        nullif(q->>'hint',''),
        coalesce((q->>'display_order')::int, 0),
        coalesce(q->'options', '[]'::jsonb)
      )
      on conflict (question_key) do update set
        section_key = excluded.section_key,
        prompt = excluded.prompt,
        hint = excluded.hint,
        display_order = excluded.display_order,
        options = excluded.options,
        is_active = true,
        updated_at = now();
    end loop;
  end loop;
end
$$;
`

writeFileSync(join(root, 'supabase/migrations/20260915220000_assessment_question_bank.sql'), sql)
console.log('wrote assessment_question_bank migration')
