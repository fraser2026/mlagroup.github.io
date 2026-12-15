-- Strong obligation fit for C1–C12 (phase 5i).
-- W1 catalogue remap + evidence_types
-- W3 structured obligation fields on ai_systems
-- W4 governance_incidents spine
-- W2 attestation helper RPC (files text artefact into evidence_uploads)

-- ---------------------------------------------------------------------------
-- W1: Remap C10 primary Art. 15 → Art. 26(5); refine Art. 26 slices
-- ---------------------------------------------------------------------------

-- C10: demote Art. 15, promote Art. 26(5)
update public.control_requirement_map m
set is_primary = false, updated_at = now()
from public.governance_controls gc, reg.requirements r
where m.control_id = gc.id
  and m.requirement_id = r.id
  and gc.control_number = 10
  and r.key = 'eu_ai_act:art15';

-- Unique on (control_id, obligation_id): each control may link Article 26 once.
-- Point that row at the precise reg.requirements subsection.

-- C10: existing Art. 26 map → Art. 26(5), make primary
update public.control_requirement_map m
set
  requirement_id = r.id,
  is_primary = true,
  is_active = true,
  updated_at = now()
from public.governance_controls gc,
     public.compliance_frameworks cf,
     reg.requirements r
where m.control_id = gc.id
  and m.obligation_id = cf.id
  and gc.control_number = 10
  and cf.obligation_key = 'euaia_art26'
  and r.key = 'eu_ai_act:art26(5)';

-- C3: existing Art. 26 map → Art. 26(1), make primary
update public.control_requirement_map m
set
  requirement_id = r.id,
  is_primary = true,
  is_active = true,
  updated_at = now()
from public.governance_controls gc,
     public.compliance_frameworks cf,
     reg.requirements r
where m.control_id = gc.id
  and m.obligation_id = cf.id
  and gc.control_number = 3
  and cf.obligation_key = 'euaia_art26'
  and r.key = 'eu_ai_act:art26(1)';

-- C5 → Art. 26(2) secondary (no prior Art. 26 row)
insert into public.control_requirement_map (control_id, obligation_id, requirement_id, is_primary, is_active, display_order)
select gc.id, cf.id, r.id, false, true, 20
from public.governance_controls gc
cross join reg.requirements r
cross join public.compliance_frameworks cf
where gc.control_number = 5
  and r.key = 'eu_ai_act:art26(2)'
  and cf.obligation_key = 'euaia_art26'
  and not exists (
    select 1 from public.control_requirement_map x
    where x.control_id = gc.id and x.obligation_id = cf.id
  );

-- C8 → Art. 26(5) secondary
insert into public.control_requirement_map (control_id, obligation_id, requirement_id, is_primary, is_active, display_order)
select gc.id, cf.id, r.id, false, true, 20
from public.governance_controls gc
cross join reg.requirements r
cross join public.compliance_frameworks cf
where gc.control_number = 8
  and r.key = 'eu_ai_act:art26(5)'
  and cf.obligation_key = 'euaia_art26'
  and not exists (
    select 1 from public.control_requirement_map x
    where x.control_id = gc.id and x.obligation_id = cf.id
  );

-- C12 → Art. 26(6) secondary
insert into public.control_requirement_map (control_id, obligation_id, requirement_id, is_primary, is_active, display_order)
select gc.id, cf.id, r.id, false, true, 20
from public.governance_controls gc
cross join reg.requirements r
cross join public.compliance_frameworks cf
where gc.control_number = 12
  and r.key = 'eu_ai_act:art26(6)'
  and cf.obligation_key = 'euaia_art26'
  and not exists (
    select 1 from public.control_requirement_map x
    where x.control_id = gc.id and x.obligation_id = cf.id
  );

-- C6 → Art. 26(11) secondary
insert into public.control_requirement_map (control_id, obligation_id, requirement_id, is_primary, is_active, display_order)
select gc.id, cf.id, r.id, false, true, 30
from public.governance_controls gc
cross join reg.requirements r
cross join public.compliance_frameworks cf
where gc.control_number = 6
  and r.key = 'eu_ai_act:art26(11)'
  and cf.obligation_key = 'euaia_art26'
  and not exists (
    select 1 from public.control_requirement_map x
    where x.control_id = gc.id and x.obligation_id = cf.id
  );

-- C7 → Art. 26(9) secondary
insert into public.control_requirement_map (control_id, obligation_id, requirement_id, is_primary, is_active, display_order)
select gc.id, cf.id, r.id, false, true, 30
from public.governance_controls gc
cross join reg.requirements r
cross join public.compliance_frameworks cf
where gc.control_number = 7
  and r.key = 'eu_ai_act:art26(9)'
  and cf.obligation_key = 'euaia_art26'
  and not exists (
    select 1 from public.control_requirement_map x
    where x.control_id = gc.id and x.obligation_id = cf.id
  );

-- ---------------------------------------------------------------------------
-- W1: Obligation-shaped evidence_types (named slots + platform artefacts)
-- ---------------------------------------------------------------------------
update public.governance_controls set evidence_types = to_jsonb(array[
  'Published AI governance policy (Policies)',
  'Board or leadership approval record',
  'Internal governance framework documentation'
]::text[]) where control_number = 1;

update public.governance_controls set evidence_types = to_jsonb(array[
  'AI system inventory attestation (from Registry)',
  'System ownership assignments',
  'Inventory review logs'
]::text[]) where control_number = 2;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Provider instructions for use',
  'Intended purpose statement',
  'Vendor contracts',
  'Supplier due diligence records'
]::text[]) where control_number = 3;

update public.governance_controls set evidence_types = to_jsonb(array[
  'AI system classification report',
  'Risk assessment documentation',
  'Dated FRIA and notification record',
  'Internal review approval'
]::text[]) where control_number = 4;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Named overseer (compliance owner)',
  'Pause and intervention log',
  'Oversight procedure document',
  'Training records'
]::text[]) where control_number = 5;

update public.governance_controls set evidence_types = to_jsonb(array[
  'User disclosure statement',
  'High-risk instructions for use',
  'Deepfake or AI-text labelling record',
  'Privacy notice'
]::text[]) where control_number = 6;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Operational data-protection attestation (from Monitoring)',
  'Dated DPIA on the asset',
  'Data lineage or source documentation',
  'Bias testing report'
]::text[]) where control_number = 7;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Monitoring summary attestation (from Monitoring)',
  'Model performance and error records',
  'Model inventory change log',
  'Drift or performance analysis'
]::text[]) where control_number = 8;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Security and robustness test attestation',
  'Red-team or adversarial test results',
  'Version control documentation'
]::text[]) where control_number = 9;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Incident record linked to gateway events',
  'Incident investigation report',
  'Incident response policy',
  'Remediation documentation'
]::text[]) where control_number = 10;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Governance dossier (Annex IV technical record)',
  'System architecture diagrams',
  'Model documentation',
  'Risk assessment report'
]::text[]) where control_number = 11;

update public.governance_controls set evidence_types = to_jsonb(array[
  'Audit and activity export with retention statement',
  'Access control records',
  'Log review reports'
]::text[]) where control_number = 12;

-- ---------------------------------------------------------------------------
-- W3: Structured obligation fields on ai_systems
-- ---------------------------------------------------------------------------
alter table public.ai_systems
  add column if not exists provider_ifu text,
  add column if not exists intended_purpose text,
  add column if not exists user_disclosure text,
  add column if not exists labelling_notes text,
  add column if not exists dpia_file_path text,
  add column if not exists dpia_dated_at date,
  add column if not exists fria_file_path text,
  add column if not exists fria_dated_at date,
  add column if not exists fria_notified_at date;

comment on column public.ai_systems.provider_ifu is 'Art. 26(1) provider instructions for use (text or summary).';
comment on column public.ai_systems.intended_purpose is 'Art. 26(1) intended purpose for this asset.';
comment on column public.ai_systems.user_disclosure is 'Art. 50(1) / 26(11) disclosure shown to users or affected persons.';
comment on column public.ai_systems.labelling_notes is 'Art. 50(4) deepfake / AI-generated text labelling process.';
comment on column public.ai_systems.dpia_file_path is 'Storage path for dated DPIA (UK GDPR Art. 35 / Art. 26(9)).';
comment on column public.ai_systems.fria_file_path is 'Storage path for dated FRIA (Art. 27).';

-- ---------------------------------------------------------------------------
-- W4: Incident spine
-- ---------------------------------------------------------------------------
create table if not exists public.governance_incidents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  system_id uuid references public.ai_systems(id) on delete set null,
  title text not null,
  status text not null default 'open'
    check (status in ('open', 'investigating', 'notified', 'closed')),
  severity text not null default 'medium'
    check (severity in ('low', 'medium', 'high', 'critical')),
  summary text,
  decision text,
  owner_id uuid references auth.users(id) on delete set null,
  gateway_event_ids uuid[] not null default '{}',
  detected_at timestamptz not null default now(),
  notified_at timestamptz,
  closed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists governance_incidents_org_idx
  on public.governance_incidents (org_id, status, detected_at desc);
create index if not exists governance_incidents_system_idx
  on public.governance_incidents (system_id, detected_at desc);

alter table public.governance_incidents enable row level security;

drop policy if exists governance_incidents_select on public.governance_incidents;
create policy governance_incidents_select on public.governance_incidents
  for select to authenticated
  using (public.can_access_org(org_id));

drop policy if exists governance_incidents_write on public.governance_incidents;
create policy governance_incidents_write on public.governance_incidents
  for all to authenticated
  using (public.can_access_org(org_id))
  with check (public.can_access_org(org_id));

grant select, insert, update on public.governance_incidents to authenticated;

-- W2 attestations are filed by the app: upload markdown to governance-reports,
-- then insert evidence_uploads (same path as manual uploads). Kind is stored in description.
