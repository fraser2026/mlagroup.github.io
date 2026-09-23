import { readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sections = JSON.parse(readFileSync(join(root, 'tools/_assessment-seed.json'), 'utf8'))
const j = JSON.stringify(sections)

const sql = `do $do$
declare
  seed jsonb := $json$${j}$json$::jsonb;
  sec jsonb;
  q jsonb;
begin
  if exists (select 1 from public.assessment_questions limit 1) then
    return;
  end if;
  for sec in select * from jsonb_array_elements(seed) loop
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
    for q in select * from jsonb_array_elements(sec->'questions') loop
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
$do$;
`

writeFileSync(join(root, 'tools/_assessment-seed.sql'), sql)
console.log('seed sql', sql.length)
