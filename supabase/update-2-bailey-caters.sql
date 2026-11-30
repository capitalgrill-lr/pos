-- Capital Grill POS · update 2 (30 Nov 2026): Bailey Caters
-- Run once in Supabase → SQL Editor → New query → paste all → Run. Safe to run again.

-- Which business issued a quotation / invoice: 'cg' = Capital Grill, 'bailey' = Bailey Caters
alter table documents add column if not exists brand text not null default 'cg';

-- Staff: which business they work for, event staff roles, and their pay rate
alter table staff add column if not exists unit text not null default 'Capital Grill',
                  add column if not exists pay_rate numeric,
                  add column if not exists pay_unit text,
                  add column if not exists skills text;
alter table staff drop constraint if exists staff_role_check;
alter table staff add constraint staff_role_check
  check (role in ('owner','manager','cashier','server','kitchen','bar','event_lead','event'));

-- Events (Bailey Caters): date, venue, guests, menu, tasks, staff on the event and their pay, costs
create table if not exists events (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) default my_business(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  created_by  text,
  device      text,
  name text not null, brand text not null default 'bailey', customer_id uuid,
  client jsonb not null default '{}'::jsonb, document_id uuid, date date, start_time text, end_time text, venue text,
  guests int, status text not null default 'Enquiry', menu text, notes text,
  tasks jsonb not null default '[]'::jsonb, staff jsonb not null default '[]'::jsonb, costs jsonb not null default '[]'::jsonb
);
create index if not exists events_sync on events (business_id, updated_at);
alter table events alter column id set default gen_random_uuid();
drop trigger if exists events_touch on events;
create trigger events_touch before insert or update on events for each row execute function touch();
alter table events enable row level security;
drop policy if exists events_read on events;
create policy events_read on events for select using (business_id = my_business());
drop policy if exists events_add on events;
create policy events_add on events for insert with check (business_id = my_business());
drop policy if exists events_change on events;
create policy events_change on events for update using (business_id = my_business()) with check (business_id = my_business());
grant select, insert, update on events to authenticated;
revoke delete on events from authenticated, anon;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'events') then
    alter publication supabase_realtime add table events;
  end if;
end $$;

select 'Update 2 done' as result,
  (select count(*) from information_schema.columns where table_name = 'documents' and column_name = 'brand') as documents_brand,
  (select count(*) from information_schema.columns where table_name = 'staff' and column_name in ('unit','pay_rate','pay_unit','skills')) as staff_fields,
  (select count(*) from information_schema.tables where table_name = 'events') as events_table;
