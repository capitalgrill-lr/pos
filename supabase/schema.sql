-- =====================================================================
-- Capital Grill POS  ·  Database setup (Supabase / PostgreSQL)
-- Run this ONCE in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again: it only creates what is missing.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Business and who may use it
-- ---------------------------------------------------------------------
create table if not exists businesses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  settings    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Each Supabase login (owner account, device account) belongs to a business.
create table if not exists members (
  user_id     uuid primary key,
  business_id uuid not null references businesses(id),
  role        text not null check (role in ('owner','device')),
  email       text,
  created_at  timestamptz not null default now()
);

create or replace function my_business() returns uuid
language sql stable security definer set search_path = public as $$
  select business_id from members where user_id = auth.uid()
$$;

create or replace function my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from members where user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- Every business table has the same base columns so the app can sync
-- them the same way: id made on the device (works offline), business,
-- server-set updated_at (the sync cursor), soft delete, who and where.
-- ---------------------------------------------------------------------
create or replace function make_table(t text, cols text) returns void
language plpgsql as $$
begin
  execute format($f$
    create table if not exists %I (
      id          uuid primary key,
      business_id uuid not null references businesses(id) default my_business(),
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      deleted     boolean not null default false,
      created_by  text,
      device      text,
      %s
    )$f$, t, cols);
  execute format('create index if not exists %I on %I (business_id, updated_at)', t||'_sync', t);
end $$;

-- People
select make_table('staff',          $$name text not null, role text not null check (role in ('owner','manager','cashier','server','kitchen','bar')), pin_hash text, pin_salt text, shift_start text, phone text, active boolean not null default true$$);
select make_table('devices',        $$name text not null, code text not null, last_seen timestamptz$$);
select make_table('customers',      $$name text not null, phone text, email text, org text, address text, notes text, credit_limit numeric, points numeric not null default 0$$);
select make_table('suppliers',      $$name text not null, phone text, email text, notes text$$);

-- Menu and floor
select make_table('categories',     $$name text not null, area text not null default 'Food', sort int not null default 0$$);
select make_table('menu_items',     $$name text not null, category_id uuid, area text not null default 'Food', station text not null default 'kitchen' check (station in ('kitchen','bar','none')), price numeric not null default 0, currency text not null default 'USD' check (currency in ('USD','LRD')), options jsonb not null default '[]'::jsonb, active boolean not null default true, sort int not null default 0, stock_item_id uuid, stock_per_sale numeric not null default 1, image text$$);
select make_table('floor_tables',   $$name text not null, area text not null default 'Restaurant', seats int not null default 4, x numeric not null default 0, y numeric not null default 0, w numeric not null default 10, h numeric not null default 10, shape text not null default 'square'$$);

-- Sales
select make_table('orders',         $$number text not null, status text not null default 'open' check (status in ('open','paid','void','invoiced')), table_id uuid, table_label text, customer_id uuid, server_id uuid, server_name text, place text, guests int, discount_pct numeric not null default 0, service_pct numeric not null default 0, tax_pct numeric not null default 0, rate numeric not null, total_usd numeric not null default 0, total_lrd numeric not null default 0, opened_at timestamptz not null default now(), closed_at timestamptz, note text, void_reason text, void_by text, old boolean not null default false$$);
select make_table('order_items',    $$order_id uuid not null, item_id uuid, name text not null, qty numeric not null default 1, price numeric not null, currency text not null, area text, station text, options jsonb not null default '[]'::jsonb, note text, sent_qty numeric not null default 0, void boolean not null default false$$);
select make_table('payments',       $$order_id uuid, document_id uuid, method text not null, currency text not null check (currency in ('USD','LRD')), amount numeric not null, tendered numeric, change numeric, ref text, rate numeric not null, received_by text, received_at timestamptz not null default now(), receipt_no text, void boolean not null default false, void_reason text, old boolean not null default false$$);
select make_table('kitchen_tickets',$$order_id uuid, number text not null, station text not null, table_label text, server_name text, items jsonb not null, note text, status text not null default 'new' check (status in ('new','cooking','ready','served')), times jsonb not null default '{}'::jsonb$$);
select make_table('reservations',   $$customer_id uuid, name text not null, phone text, at timestamptz not null, guests int, table_id uuid, notes text, status text not null default 'booked' check (status in ('booked','arrived','no_show','cancelled'))$$);

-- Guesthouse
select make_table('rooms',          $$name text not null, type text not null default 'Fan', notes text, active boolean not null default true$$);
select make_table('stays',          $$room_id uuid not null, guest_name text not null, phone text, customer_id uuid, mode text not null default 'day', qty numeric not null default 1, check_in timestamptz not null, check_out_due timestamptz not null, checked_out_at timestamptz, order_id uuid$$);

-- Catering, quotations, proforma invoices, invoices
select make_table('documents',      $$type text not null check (type in ('quote','proforma','invoice')), number text not null, doc_date date not null, due_date date, valid_until date, currency text not null default 'USD', customer_id uuid, customer jsonb not null default '{}'::jsonb, event jsonb not null default '{}'::jsonb, lines jsonb not null default '[]'::jsonb, discount_pct numeric not null default 0, service_pct numeric not null default 0, tax_pct numeric not null default 0, deposit_pct numeric not null default 0, notes text, terms text, status text not null default 'Draft', from_number text, from_order_id uuid, old boolean not null default false$$);

-- Money control
select make_table('expenses',       $$day date not null, description text not null, amount numeric not null, currency text not null, taken_by text, given_by text$$);
select make_table('cash_counts',    $$day date not null, float_usd numeric, float_lrd numeric, counted_usd numeric, counted_lrd numeric, counted_by text$$);
select make_table('rates',          $$day date not null, rate numeric not null$$);

-- Stock
select make_table('stock_items',    $$name text not null, unit text not null default 'piece', reorder_level numeric not null default 0, cost numeric, cost_currency text default 'USD', supplier_id uuid, active boolean not null default true$$);
select make_table('stock_moves',    $$stock_item_id uuid not null, kind text not null check (kind in ('purchase','sale','waste','adjust','count','return')), qty numeric not null, cost numeric, ref text, by_name text, at timestamptz not null default now()$$);

-- People records that must never be changed later
select make_table('attendance',     $$staff_id uuid not null, staff_name text not null, clock_in timestamptz not null, clock_out timestamptz, in_by text, out_by text$$);
select make_table('activity_log',   $$at timestamptz not null default now(), staff_name text, action text not null, detail text$$);

create unique index if not exists cash_counts_day on cash_counts (business_id, day) where not deleted;
create unique index if not exists rates_day on rates (business_id, day) where not deleted;
create index if not exists order_items_order on order_items (order_id);
create index if not exists payments_order on payments (order_id);
create index if not exists stock_moves_item on stock_moves (stock_item_id);

-- ---------------------------------------------------------------------
-- updated_at is always the SERVER time of the last change.
-- Devices ask "what changed since my last sync?" using it.
-- ---------------------------------------------------------------------
create or replace function touch() returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

-- Records that are history: once written, only "void"/"deleted" style
-- flags and clock-out may change; amounts and times stay as they were.
create or replace function protect_history() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'activity_log' then
    raise exception 'The activity log cannot be changed';
  elsif tg_table_name = 'payments' then
    if new.amount <> old.amount or new.currency <> old.currency or new.method <> old.method or new.received_at <> old.received_at then
      raise exception 'A payment cannot be changed. Void it and record it again.';
    end if;
  elsif tg_table_name = 'stock_moves' then
    if new.qty <> old.qty or new.kind <> old.kind or new.stock_item_id <> old.stock_item_id then
      raise exception 'A stock movement cannot be changed. Add a correction instead.';
    end if;
  elsif tg_table_name = 'attendance' then
    if new.clock_in <> old.clock_in or (old.clock_out is not null and new.clock_out is distinct from old.clock_out) then
      raise exception 'A clock-in record cannot be changed once closed';
    end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['businesses','staff','devices','customers','suppliers','categories','menu_items','floor_tables',
    'orders','order_items','payments','kitchen_tickets','reservations','rooms','stays','documents','expenses','cash_counts',
    'rates','stock_items','stock_moves','attendance','activity_log'] loop
    execute format('drop trigger if exists %I on %I', t||'_touch', t);
    execute format('create trigger %I before insert or update on %I for each row execute function touch()', t||'_touch', t);
  end loop;
  foreach t in array array['activity_log','payments','stock_moves','attendance'] loop
    execute format('drop trigger if exists %I on %I', t||'_history', t);
    execute format('create trigger %I before update on %I for each row execute function protect_history()', t||'_history', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Security: a login only sees and changes its own business.
-- Nobody can hard-delete anything (records are marked deleted instead).
-- Only the owner account can change the business settings.
-- ---------------------------------------------------------------------
alter table businesses enable row level security;
alter table members enable row level security;

drop policy if exists biz_read on businesses;
create policy biz_read on businesses for select using (id = my_business());
drop policy if exists biz_owner_update on businesses;
create policy biz_owner_update on businesses for update using (id = my_business() and my_role() = 'owner');
drop policy if exists members_read on members;
create policy members_read on members for select using (business_id = my_business());

do $$
declare t text;
begin
  foreach t in array array['staff','devices','customers','suppliers','categories','menu_items','floor_tables',
    'orders','order_items','payments','kitchen_tickets','reservations','rooms','stays','documents','expenses','cash_counts',
    'rates','stock_items','stock_moves','attendance','activity_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t||'_read', t);
    execute format('create policy %I on %I for select using (business_id = my_business())', t||'_read', t);
    execute format('drop policy if exists %I on %I', t||'_add', t);
    execute format('create policy %I on %I for insert with check (business_id = my_business())', t||'_add', t);
    execute format('drop policy if exists %I on %I', t||'_change', t);
    execute format('create policy %I on %I for update using (business_id = my_business()) with check (business_id = my_business())', t||'_change', t);
  end loop;
end $$;

grant usage on schema public to authenticated;
grant select, insert, update on all tables in schema public to authenticated;
revoke delete on all tables in schema public from authenticated, anon;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------
-- Setup helpers the app calls
-- ---------------------------------------------------------------------

-- First time only: the owner account creates the business.
create or replace function setup_business(business_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from members where user_id = auth.uid()) then
    return (select business_id from members where user_id = auth.uid());
  end if;
  if exists (select 1 from businesses) then
    raise exception 'This database already has a business. Ask the owner to add this account as a device.';
  end if;
  insert into businesses (name) values (business_name) returning id into b;
  insert into members (user_id, business_id, role, email)
    values (auth.uid(), b, 'owner', (select email from auth.users where id = auth.uid()));
  return b;
end $$;

-- The owner adds the shared device account (created in Supabase → Authentication → Add user).
create or replace function add_device_account(device_email text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if my_role() is distinct from 'owner' then raise exception 'Only the owner can add a device account'; end if;
  select id into u from auth.users where lower(email) = lower(device_email);
  if u is null then raise exception 'No login with that email. Create it first in Supabase → Authentication → Add user.'; end if;
  insert into members (user_id, business_id, role, email) values (u, my_business(), 'device', device_email)
    on conflict (user_id) do update set business_id = excluded.business_id, role = 'device';
end $$;

-- The owner can switch off a lost or stolen device account at once.
create or replace function remove_device_account(device_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if my_role() is distinct from 'owner' then raise exception 'Only the owner can remove a device account'; end if;
  delete from members where lower(email) = lower(device_email) and role = 'device' and business_id = my_business();
end $$;

grant execute on function setup_business(text), add_device_account(text), remove_device_account(text), my_business(), my_role() to authenticated;

-- Live updates to other devices (kitchen screen, owner's phone)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['orders','order_items','payments','kitchen_tickets','stays','attendance','activity_log','expenses','cash_counts'] loop
      if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename=t) then
        execute format('alter publication supabase_realtime add table %I', t);
      end if;
    end loop;
  end if;
end $$;

drop function if exists make_table(text, text);

-- Added 30 Nov 2026: staff ID numbers and photos for ID cards; automatic ids for rows added by SQL.
alter table staff add column if not exists staff_no text, add column if not exists photo text;
alter table categories alter column id set default gen_random_uuid();
alter table menu_items alter column id set default gen_random_uuid();
alter table floor_tables alter column id set default gen_random_uuid();
alter table cash_counts add column if not exists closed_at timestamptz, add column if not exists closed_by text, add column if not exists note text;
