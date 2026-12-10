-- Prevent concurrent first-load sign-ins (across tabs or devices) from creating
-- duplicate organisations for the same user.
create unique index if not exists uq_organisations_created_by
  on public.organisations (created_by)
  where created_by is not null;
