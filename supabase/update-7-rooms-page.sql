-- Capital Grill POS · update 7 (Dec 2026): "Our rooms" page for guests, with room booking requests. Safe to run again.

alter table reservations add column if not exists kind text not null default 'table',
                         add column if not exists room_type text,
                         add column if not exists nights int;

-- Room types with photos, description, prices (from the Rooms menu) and how many are free now. No room names or guests.
create or replace function public_rooms(b uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', bz.name, 'address', coalesce(bz.settings->>'address', ''), 'phone', coalesce(bz.settings->>'phone', ''),
    'open', coalesce((bz.settings->'online'->>'rooms')::boolean, false), 'note', coalesce(bz.settings->'online'->>'rooms_note', ''),
    'types', coalesce((select jsonb_agg(t order by t->>'type') from (
      select jsonb_build_object(
        'type', r.type,
        'rooms', count(*),
        'free', count(*) filter (where not exists (select 1 from stays s where s.room_id = r.id and not s.deleted and s.checked_out_at is null)),
        'description', (array_agg(r.description order by r.name) filter (where coalesce(r.description, '') <> ''))[1],
        'cover', (select p from rooms r2, jsonb_array_elements(coalesce(r2.photos, '[]'::jsonb)) p
                    where r2.business_id = b and r2.type = r.type and not r2.deleted and r2.active order by r2.name limit 1),
        'photo_count', (select count(*) from rooms r2, jsonb_array_elements(coalesce(r2.photos, '[]'::jsonb)) p
                    where r2.business_id = b and r2.type = r.type and not r2.deleted and r2.active),
        'prices', coalesce((select jsonb_agg(jsonb_build_object('name', m.name, 'price', m.price, 'currency', m.currency) order by m.price)
                    from menu_items m where m.business_id = b and not m.deleted and m.active and m.area = 'Rooms'
                    and lower(m.name) like lower(case r.type when 'Fan' then 'Fan room' when 'AC' then 'AC room' when 'Suite' then 'AC suite' else r.type end) || '%'), '[]'::jsonb)
      ) t from rooms r where r.business_id = b and not r.deleted and r.active group by r.type) q), '[]'::jsonb))
  from businesses bz where bz.id = b
$$;

-- All photos of one room type (up to 10), loaded when the guest opens it.
create or replace function room_photos(b uuid, p_type text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(p), '[]'::jsonb) from (select p from rooms r, jsonb_array_elements(coalesce(r.photos, '[]'::jsonb)) p
    where r.business_id = b and r.type = p_type and not r.deleted and r.active order by r.name limit 10) x
$$;

create or replace function book_room(b uuid, p_name text, p_phone text, p_type text, p_at timestamptz, p_nights int, p_guests int, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare st jsonb; r uuid := gen_random_uuid(); ph text;
begin
  select settings into st from businesses where id = b;
  if st is null or coalesce((st->'online'->>'rooms')::boolean, false) = false then raise exception 'Online room booking is closed right now. Please call us.'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7 then raise exception 'Please type your name and phone number'; end if;
  if not exists (select 1 from rooms where business_id = b and type = p_type and not deleted and active) then raise exception 'Choose a room type'; end if;
  if p_at is null or p_at < now() - interval '1 day' or p_at > now() + interval '180 days' then raise exception 'Please choose a date in the next 6 months'; end if;
  ph := right(regexp_replace(p_phone, '\D', '', 'g'), 8);
  if exists (select 1 from customers where business_id = b and not deleted and coalesce(blocked, false) and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 8) = ph) then
    raise exception 'Sorry, we cannot take bookings from this number. Please call us.'; end if;
  if (select count(*) from reservations where business_id = b and status = 'requested' and created_at > now() - interval '1 hour'
      and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 8) = ph) >= 3 then
    raise exception 'You already sent requests. Please wait for us to confirm.'; end if;
  insert into reservations (id, business_id, name, phone, at, guests, notes, status, kind, room_type, nights, created_by)
    values (r, b, left(trim(p_name), 60), left(trim(p_phone), 20), p_at, greatest(1, least(20, coalesce(p_guests, 1))), left(p_note, 300), 'requested', 'room', p_type,
            greatest(1, least(60, coalesce(p_nights, 1))), 'Online booking');
  return jsonb_build_object('id', r);
end $$;

revoke all on function public_rooms(uuid), room_photos(uuid, text), book_room(uuid, text, text, text, timestamptz, int, int, text) from public;
grant execute on function public_rooms(uuid), room_photos(uuid, text), book_room(uuid, text, text, text, timestamptz, int, int, text) to anon, authenticated;

select 'Update 7 done' as result;
