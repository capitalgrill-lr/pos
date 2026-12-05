-- Capital Grill POS · update 6 (Dec 2026): protection against fake online orders, order numbers that
-- never repeat, and menu photos that load only when a guest scrolls to them. Safe to run again.

alter table customers add column if not exists blocked boolean not null default false;

create or replace function public_menu(b uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', bz.name, 'online', coalesce(bz.settings->'online', '{}'::jsonb), 'rate', coalesce((select rate from rates where business_id = b and not deleted order by day desc limit 1), (bz.settings->>'rate')::numeric, 160),
    'address', coalesce(bz.settings->>'address', ''), 'phone', coalesce(bz.settings->>'phone', ''), 'om', coalesce(bz.settings->>'om', ''), 'momo', coalesce(bz.settings->>'momo', ''),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'area', area) order by sort) from categories where business_id = b and not deleted and area <> 'Rooms'), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'category_id', category_id, 'area', area, 'price', price, 'currency', currency,
        'has_image', image is not null and image <> '', 'description', description, 'special', special) order by sort)
      from menu_items where business_id = b and not deleted and active and online and area <> 'Rooms'), '[]'::jsonb),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'area', area)) from floor_tables where business_id = b and not deleted), '[]'::jsonb))
  from businesses bz where bz.id = b
$$;

create or replace function place_order(b uuid, p_type text, p_table uuid, p_name text, p_phone text, p_address text, p_area text, p_items jsonb, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare st jsonb; o uuid := gen_random_uuid(); it jsonb; mi menu_items; v_qty numeric; v_price numeric; v_rate numeric; u numeric := 0; l numeric := 0;
        n int := 0; num text; tlabel text; fee numeric := 0; hm text; dow int; sp jsonb; ph text; today date;
begin
  select settings into st from businesses where id = b;
  if st is null or coalesce((st->'online'->>'enabled')::boolean, false) = false then raise exception 'Online ordering is closed right now'; end if;
  if p_type not in ('table','takeaway','delivery') then raise exception 'Choose how you want your order'; end if;
  if p_type = 'delivery' and coalesce((st->'online'->>'delivery')::boolean, false) = false then raise exception 'Delivery is not available right now'; end if;
  if p_type <> 'table' and (length(trim(coalesce(p_name, ''))) < 2 or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7) then raise exception 'Please type your name and phone number'; end if;
  if p_type = 'delivery' and length(trim(coalesce(p_address, ''))) < 4 then raise exception 'Please type the delivery address'; end if;
  -- protection against fake orders: blocked numbers, too many waiting orders from one phone, one table, or overall
  ph := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 8);
  if length(ph) >= 7 and exists (select 1 from customers where business_id = b and not deleted and coalesce(blocked, false)
      and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 8) = ph) then
    raise exception 'Sorry, we cannot take orders from this number. Please call us.'; end if;
  if length(ph) >= 7 and (select count(*) from orders where business_id = b and status = 'pending' and created_at > now() - interval '30 minutes'
      and right(regexp_replace(coalesce(contact->>'phone', ''), '\D', '', 'g'), 8) = ph) >= 2 then
    raise exception 'You already have orders waiting. Please wait for us to confirm them.'; end if;
  if p_type = 'table' and (select count(*) from orders where business_id = b and status = 'pending' and table_id = p_table and created_at > now() - interval '15 minutes') >= 3 then
    raise exception 'This table already has orders waiting. Please ask a server.'; end if;
  if (select count(*) from orders where business_id = b and status = 'pending' and channel <> 'pos' and created_at > now() - interval '10 minutes') >= 25 then
    raise exception 'We are very busy right now. Please try again in a few minutes or call us.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 40 then raise exception 'Your order is empty'; end if;
  select coalesce((select rate from rates where business_id = b and not deleted order by day desc limit 1), (st->>'rate')::numeric, 160) into v_rate;
  if p_type = 'table' then select name into tlabel from floor_tables where id = p_table and business_id = b and not deleted; if tlabel is null then raise exception 'Unknown table. Please scan the code on your table again.'; end if;
  else tlabel := initcap(p_type) || ' · ' || left(trim(p_name), 40); end if;
  hm := to_char(now() at time zone 'Africa/Monrovia', 'HH24:MI'); dow := extract(dow from now() at time zone 'Africa/Monrovia');
  -- order numbers count from 1 each day (Monrovia time) and never repeat
  today := (now() at time zone 'Africa/Monrovia')::date;
  select count(*) + 1 into n from orders where business_id = b and channel <> 'pos' and (opened_at at time zone 'Africa/Monrovia')::date = today;
  loop
    num := 'W-' || to_char(today, 'DDMM') || '-' || lpad(n::text, 2, '0');
    exit when not exists (select 1 from orders where business_id = b and number = num);
    n := n + 1;
  end loop;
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


-- photos for the online menu, fetched a few at a time as the guest scrolls
create or replace function menu_images(b uuid, ids uuid[]) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(id, image), '{}'::jsonb) from (
    select id, image from menu_items where business_id = b and id = any(ids[1:40]) and not deleted and active and online and image is not null) x
$$;
revoke all on function menu_images(uuid, uuid[]) from public;
grant execute on function menu_images(uuid, uuid[]) to anon, authenticated;

select 'Update 6 done' as result;
