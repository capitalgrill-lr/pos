-- Update 8: money checks, supervisor access and delivery receipt photos.
-- Safe to run more than once. Nothing is deleted.
alter table staff     add column if not exists can_audit boolean not null default false;   -- "Can check the money" (read-only)
alter table payments  add column if not exists checked_by text,                            -- mobile money checklist: who saw it
                      add column if not exists checked_at timestamptz;
alter table purchases add column if not exists receipt_photo text,                         -- photo of the supplier's receipt
                      add column if not exists received_by text;
notify pgrst, 'reload schema';
