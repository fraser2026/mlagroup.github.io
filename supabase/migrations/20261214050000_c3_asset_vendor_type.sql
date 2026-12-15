-- C3 AI Vendor Governance is asset-scoped (is_org_level false) but was typed
-- as organisation, so catalogue offered Adopt and hid Assign after adopt.
-- Align control_type with is_org_level.

update public.governance_controls
set control_type = 'system'
where org_id is null
  and is_active
  and control_number = 3
  and is_org_level = false
  and control_type = 'organisation';
