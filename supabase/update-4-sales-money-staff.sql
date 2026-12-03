-- Capital Grill POS · update 4 (Dec 2026): online ordering & bookings, cashier shifts, recipes, purchases,
-- customer credit accounts, payroll and rota.
-- Run once in Supabase → SQL Editor → New query → paste all → Run. Safe to run again.

-- ---------- menu: photos, descriptions, time specials, recipes ----------
alter table menu_items add column if not exists description text,
                       add column if not exists online boolean not null default true,
                       add column if not exists special jsonb,          -- {price, from:'16:00', to:'19:00', days:[0..6]}
                       add column if not exists recipe jsonb not null default '[]'::jsonb,   -- [{stock_item_id, qty}]
                       add column if not exists cost numeric;
alter table stock_items add column if not exists purchase_unit text, add column if not exists per_purchase numeric;

-- ---------- orders from the QR menu, takeaway and delivery ----------
alter table orders drop constraint if exists orders_status_check;
alter table orders add constraint orders_status_check check (status in ('open','paid','void','invoiced','pending','rejected'));
alter table orders add column if not exists channel text not null default 'pos',
                   add column if not exists contact jsonb,
                   add column if not exists delivery jsonb,
                   add column if not exists online_status text;
alter table reservations drop constraint if exists reservations_status_check;
alter table reservations add constraint reservations_status_check check (status in ('requested','booked','arrived','no_show','cancelled'));

-- ---------- money control ----------
alter table payments add column if not exists shift_id uuid, add column if not exists customer_id uuid;
alter table expenses add column if not exists shift_id uuid;
alter table staff add column if not exists salary numeric, add column if not exists salary_period text;

do $$
declare t text;
begin
  foreach t in array array['shifts','purchases','payroll','staff_money','rota'] loop
    execute format($f$create table if not exists %I (
      id uuid primary key default gen_random_uuid(),
      business_id uuid not null references businesses(id) default my_business(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      deleted boolean not null default false,
      created_by text, device text)$f$, t);
    execute format('create index if not exists %I on %I (business_id, updated_at)', t || '_sync', t);
    execute format('drop trigger if exists %I on %I', t || '_touch', t);
    execute format('create trigger %I before insert or update on %I for each row execute function touch()', t || '_touch', t);
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select using (business_id = my_business())', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_add', t);
    execute format('create policy %I on %I for insert with check (business_id = my_business())', t || '_add', t);
    execute format('drop policy if exists %I on %I', t || '_change', t);
    execute format('create policy %I on %I for update using (business_id = my_business()) with check (business_id = my_business())', t || '_change', t);
    execute format('grant select, insert, update on %I to authenticated', t);
    execute format('revoke delete on %I from authenticated, anon', t);
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
-- cashier shift: opened with a float, closed with a count
alter table shifts add column if not exists staff_id uuid, add column if not exists staff_name text, add column if not exists opened_at timestamptz,
  add column if not exists closed_at timestamptz, add column if not exists float_usd numeric, add column if not exists float_lrd numeric,
  add column if not exists counted_usd numeric, add column if not exists counted_lrd numeric, add column if not exists expected_usd numeric,
  add column if not exists expected_lrd numeric, add column if not exists note text, add column if not exists handed_to text;
-- purchases from suppliers (lines and payments kept inside)
alter table purchases add column if not exists supplier_id uuid, add column if not exists supplier_name text, add column if not exists number text,
  add column if not exists date date, add column if not exists status text not null default 'ordered', add column if not exists currency text not null default 'USD',
  add column if not exists lines jsonb not null default '[]'::jsonb, add column if not exists payments jsonb not null default '[]'::jsonb,
  add column if not exists total numeric not null default 0, add column if not exists due_date date, add column if not exists notes text, add column if not exists received_at timestamptz;
-- payroll: one row per person per pay period
alter table payroll add column if not exists period text, add column if not exists staff_id uuid, add column if not exists staff_name text,
  add column if not exists days numeric, add column if not exists hours numeric, add column if not exists late_mins numeric,
  add column if not exists base numeric, add column if not exists bonus numeric, add column if not exists advances numeric, add column if not exists deductions numeric,
  add column if not exists net numeric, add column if not exists currency text not null default 'USD', add column if not exists status text not null default 'draft',
  add column if not exists paid_at timestamptz, add column if not exists method text, add column if not exists note text;
-- advances, bonuses and deductions during the month
alter table staff_money add column if not exists staff_id uuid, add column if not exists staff_name text, add column if not exists kind text,
  add column if not exists amount numeric, add column if not exists currency text not null default 'USD', add column if not exists day date,
  add column if not exists reason text, add column if not exists period text, add column if not exists from_drawer boolean not null default false;
-- weekly rota
alter table rota add column if not exists staff_id uuid, add column if not exists staff_name text, add column if not exists day date,
  add column if not exists start_time text, add column if not exists end_time text, add column if not exists job text, add column if not exists note text;

-- ---------- public functions for the QR menu / order page and the booking page (no login) ----------
create or replace function public_menu(b uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', bz.name, 'online', coalesce(bz.settings->'online', '{}'::jsonb), 'rate', coalesce((select rate from rates where business_id = b and not deleted order by day desc limit 1), (bz.settings->>'rate')::numeric, 160),
    'address', coalesce(bz.settings->>'address', ''), 'phone', coalesce(bz.settings->>'phone', ''), 'om', coalesce(bz.settings->>'om', ''), 'momo', coalesce(bz.settings->>'momo', ''),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'area', area) order by sort) from categories where business_id = b and not deleted and area <> 'Rooms'), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'category_id', category_id, 'area', area, 'price', price, 'currency', currency,
        'image', image, 'description', description, 'special', special) order by sort)
      from menu_items where business_id = b and not deleted and active and online and area <> 'Rooms'), '[]'::jsonb),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'area', area)) from floor_tables where business_id = b and not deleted), '[]'::jsonb))
  from businesses bz where bz.id = b
$$;

create or replace function place_order(b uuid, p_type text, p_table uuid, p_name text, p_phone text, p_address text, p_area text, p_items jsonb, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare st jsonb; o uuid := gen_random_uuid(); it jsonb; mi menu_items; v_qty numeric; v_price numeric; v_rate numeric; u numeric := 0; l numeric := 0;
        n int := 0; num text; tlabel text; fee numeric := 0; hm text; dow int; sp jsonb;
begin
  select settings into st from businesses where id = b;
  if st is null or coalesce((st->'online'->>'enabled')::boolean, false) = false then raise exception 'Online ordering is closed right now'; end if;
  if p_type not in ('table','takeaway','delivery') then raise exception 'Choose how you want your order'; end if;
  if p_type = 'delivery' and coalesce((st->'online'->>'delivery')::boolean, false) = false then raise exception 'Delivery is not available right now'; end if;
  if p_type <> 'table' and (length(trim(coalesce(p_name, ''))) < 2 or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7) then raise exception 'Please type your name and phone number'; end if;
  if p_type = 'delivery' and length(trim(coalesce(p_address, ''))) < 4 then raise exception 'Please type the delivery address'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 40 then raise exception 'Your order is empty'; end if;
  select coalesce((select rate from rates where business_id = b and not deleted order by day desc limit 1), (st->>'rate')::numeric, 160) into v_rate;
  if p_type = 'table' then select name into tlabel from floor_tables where id = p_table and business_id = b and not deleted; if tlabel is null then raise exception 'Unknown table. Please scan the code on your table again.'; end if;
  else tlabel := initcap(p_type) || ' · ' || left(trim(p_name), 40); end if;
  hm := to_char(now() at time zone 'Africa/Monrovia', 'HH24:MI'); dow := extract(dow from now() at time zone 'Africa/Monrovia');
  select count(*) + 1 into n from orders where business_id = b and channel <> 'pos' and opened_at > now() - interval '1 day';
  num := 'W-' || to_char(now() at time zone 'Africa/Monrovia', 'DDMM') || '-' || lpad(n::text, 2, '0');
  insert into orders (id, business_id, number, status, table_id, table_label, place, rate, opened_at, channel, contact, delivery, online_status, note, created_by)
    values (o, b, num, 'pending', case when p_type = 'table' then p_table end, tlabel, case when p_type = 'table' then (select area from floor_tables where id = p_table) else 'Restaurant' end,
            v_rate, now(), case when p_type = 'table' then 'qr' else 'online' end,
            jsonb_build_object('name', left(trim(coalesce(p_name, '')), 60), 'phone', left(trim(coalesce(p_phone, '')), 20), 'type', p_type),
            case when p_type = 'delivery' then jsonb_build_object('address', left(trim(p_address), 200), 'area', left(trim(coalesce(p_area, '')), 60)) end,
            'new', left(p_note, 300), 'Online order');
  for it in select * from jsonb_array_elements(p_items) loop
    select * into mi from menu_items where id = (it->>'id')::uuid and business_id = b and not deleted and active and online;
    if mi.id is null then continue; end if;
    v_qty := greatest(1, least(50, coalesce((it->>'qty')::numeric, 1)));
    v_price := mi.price; sp := mi.special;
    if sp is not null and sp->>'price' is not null and hm >= coalesce(sp->>'from', '00:00') and hm <= coalesce(sp->>'to', '23:59')
       and (sp->'days' is null or jsonb_array_length(sp->'days') = 0 or sp->'days' @> to_jsonb(dow)) then v_price := (sp->>'price')::numeric; end if;
    insert into order_items (id, business_id, order_id, item_id, name, qty, price, currency, area, station, options, note, sent_qty, created_by)
      values (gen_random_uuid(), b, o, mi.id, mi.name, v_qty, v_price, mi.currency, mi.area, mi.station, '[]'::jsonb, left(it->>'note', 120), 0, 'Online order');
    if mi.currency = 'LRD' then l := l + v_qty * v_price; else u := u + v_qty * v_price; end if;
  end loop;
  if u + l = 0 then raise exception 'Your order is empty'; end if;
  if p_type = 'delivery' then
    select coalesce((a->>'fee')::numeric, 0) into fee from jsonb_array_elements(coalesce(st->'online'->'areas', '[]'::jsonb)) a where a->>'name' = p_area limit 1;
    if coalesce(fee, 0) > 0 then
      insert into order_items (id, business_id, order_id, name, qty, price, currency, area, station, options, sent_qty, created_by)
        values (gen_random_uuid(), b, o, 'Delivery · ' || coalesce(p_area, ''), 1, fee, 'USD', 'Food', 'none', '[]'::jsonb, 1, 'Online order');
      u := u + fee;
    end if;
  end if;
  update orders set total_usd = round(u + l / v_rate, 2), total_lrd = round((u + l / v_rate) * v_rate) where id = o;
  return jsonb_build_object('id', o, 'number', num, 'total_usd', round(u + l / v_rate, 2), 'total_lrd', round((u + l / v_rate) * v_rate), 'table', tlabel);
end $$;

create or replace function order_status(b uuid, o uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('number', number, 'status', status, 'online_status', online_status, 'total_usd', total_usd, 'total_lrd', total_lrd,
    'kitchen', coalesce((select jsonb_agg(status) from kitchen_tickets where order_id = o and not deleted), '[]'::jsonb))
  from orders where id = o and business_id = b
$$;

create or replace function book_table(b uuid, p_name text, p_phone text, p_at timestamptz, p_guests int, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare st jsonb; r uuid := gen_random_uuid();
begin
  select settings into st from businesses where id = b;
  if st is null or coalesce((st->'online'->>'bookings')::boolean, false) = false then raise exception 'Online booking is closed right now. Please call us.'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7 then raise exception 'Please type your name and phone number'; end if;
  if p_at is null or p_at < now() or p_at > now() + interval '90 days' then raise exception 'Please choose a date and time in the next 3 months'; end if;
  insert into reservations (id, business_id, name, phone, at, guests, notes, status, created_by)
    values (r, b, left(trim(p_name), 60), left(trim(p_phone), 20), p_at, greatest(1, least(200, coalesce(p_guests, 2))), left(p_note, 300), 'requested', 'Online booking');
  return jsonb_build_object('id', r, 'name', (select name from businesses where id = b));
end $$;

revoke all on function public_menu(uuid), place_order(uuid, text, uuid, text, text, text, text, jsonb, text), order_status(uuid, uuid),
  book_table(uuid, text, text, timestamptz, int, text) from public;
grant execute on function public_menu(uuid), place_order(uuid, text, uuid, text, text, text, text, jsonb, text), order_status(uuid, uuid),
  book_table(uuid, text, text, timestamptz, int, text) to anon, authenticated;

select 'Update 4 done' as result,
  (select count(*) from information_schema.tables where table_name in ('shifts','purchases','payroll','staff_money','rota')) as new_tables,
  (select count(*) from pg_proc where proname in ('public_menu','place_order','order_status','book_table')) as public_functions;
