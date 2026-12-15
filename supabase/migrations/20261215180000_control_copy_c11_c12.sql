-- Client copy: Control 11 is Article 11, not the quality management system.
-- Control 12 describes the gateway log without asking the client to confirm records it does not hold.

update public.governance_controls
set
  description = 'Keep a technical record of how this system works. Architecture, training data, and accuracy benchmarks stay with you when RegAnchor does not hold them.',
  purpose = 'Article 11 technical documentation for providers of high-risk systems. The quality management system is Control 1.'
where control_number = 11;

update public.governance_controls
set
  description = 'Trace how this system is used through records you can retrieve. The gateway log is not a model decision log, a human override, or an access record.',
  purpose = 'Audit logs are one of the most important governance artefacts regulators examine. They provide the evidence trail that demonstrates responsible AI operation.'
where control_number = 12;

update public.control_tasks ct
set description = 'Confirm the logging you can evidence. Decision logs, human overrides, and access records stay with you when the gateway does not hold them.'
from public.governance_controls gc
where ct.control_id = gc.id
  and gc.control_number = 12
  and ct.task_number = 1;
