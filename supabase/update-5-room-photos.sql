-- Capital Grill POS · update 5 (Dec 2026): room photos and descriptions. Safe to run again.
alter table rooms add column if not exists photos jsonb not null default '[]'::jsonb,
                  add column if not exists description text;
select 'Update 5 done' as result;
