-- Capital Grill POS · update 3 (Dec 2026): Rewards Club (customer retention)
-- Run once in Supabase → SQL Editor → New query → paste all → Run. Safe to run again.

-- Club details on customers
alter table customers add column if not exists birthday date,
                      add column if not exists club boolean not null default false,
                      add column if not exists joined_at timestamptz,
                      add column if not exists code text,
                      add column if not exists referred_by uuid,
                      add column if not exists consent boolean not null default false,
                      add column if not exists source text;

-- Tables: rewards (vouchers), messages sent (so nobody gets the same message twice), feedback, promotions
do $$
declare t text;
begin
  foreach t in array array['rewards','club_messages','feedback','promos'] loop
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

alter table rewards add column if not exists customer_id uuid,
                    add column if not exists code text,
                    add column if not exists kind text,            -- welcome · birthday · friend · promo · custom
                    add column if not exists title text,
                    add column if not exists offer text,           -- free_item (up to value US$) · percent · amount
                    add column if not exists value numeric,
                    add column if not exists valid_from date,
                    add column if not exists valid_until date,
                    add column if not exists status text not null default 'active',
                    add column if not exists used_at timestamptz,
                    add column if not exists used_by text,
                    add column if not exists order_id uuid,
                    add column if not exists source_id uuid;
create unique index if not exists rewards_code on rewards (business_id, code);
alter table club_messages add column if not exists customer_id uuid, add column if not exists kind text,
                          add column if not exists key text, add column if not exists channel text, add column if not exists sent_by text;
alter table feedback add column if not exists customer_id uuid, add column if not exists stars int,
                     add column if not exists comment text, add column if not exists source text, add column if not exists handled boolean not null default false;
alter table promos add column if not exists title text, add column if not exists message text, add column if not exists audience text,
                   add column if not exists reward jsonb, add column if not exists starts date, add column if not exists ends date,
                   add column if not exists time_from text, add column if not exists time_to text, add column if not exists sent int not null default 0;

-- Short codes without look-alike letters (no 0/O, 1/I/L)
create or replace function club_code(len int default 6) returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '') from generate_series(1, len)
$$;

-- ---------- public functions for the sign-up and feedback pages (no login) ----------
create or replace function club_info(b uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'enabled', coalesce((settings->'club'->>'enabled')::boolean, false),
    'welcome', coalesce(settings->'club'->>'welcome_title', 'Free appetizer'), 'days', coalesce((settings->'club'->>'valid_days')::int, 14),
    'birthday', coalesce(settings->'club'->>'birthday_title', 'Free dessert on your birthday'), 'friend', coalesce((settings->'club'->>'friend_pct')::numeric, 15),
    'wa', coalesce(settings->'club'->>'wa', ''), 'review', coalesce(settings->'club'->>'review_url', ''),
    'address', coalesce(settings->>'address', ''), 'phone', coalesce(settings->>'phone', ''))
  from businesses where id = b
$$;

create or replace function club_join(b uuid, p_name text, p_phone text, p_email text default null, p_birthday date default null,
                                     p_ref text default null, p_consent boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare st jsonb; c customers; r rewards; digits text; refc uuid; days int; v_code text; is_new boolean := false;
begin
  select settings into st from businesses where id = b;
  if st is null or coalesce((st->'club'->>'enabled')::boolean, false) = false then raise exception 'The rewards club is not open right now'; end if;
  p_name := left(trim(coalesce(p_name, '')), 60); p_email := nullif(left(lower(trim(coalesce(p_email, ''))), 80), '');
  digits := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(p_name) < 2 then raise exception 'Please type your name'; end if;
  if length(digits) < 7 or length(digits) > 15 then raise exception 'Please type a valid phone number'; end if;
  if p_birthday is not null and (p_birthday > current_date or p_birthday < current_date - interval '110 years') then p_birthday := null; end if;
  select * into c from customers x where x.business_id = b and not x.deleted and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 8) = right(digits, 8) limit 1;
  if p_ref is not null then select x.id into refc from customers x where x.business_id = b and x.code = upper(p_ref) limit 1; end if;
  if c.id is null then
    is_new := true;
    loop v_code := club_code(6); exit when not exists (select 1 from customers x where x.business_id = b and x.code = v_code); end loop;
    insert into customers (id, business_id, name, phone, email, birthday, club, joined_at, code, referred_by, consent, source, created_by)
      values (gen_random_uuid(), b, p_name, left(trim(p_phone), 20), p_email, p_birthday, true, now(), v_code, case when refc is not null then refc end, coalesce(p_consent, true),
              case when refc is not null then 'friend' else 'qr' end, 'Rewards Club sign-up')
      returning * into c;
  else
    if not c.club then is_new := true; end if;
    update customers set club = true, joined_at = coalesce(joined_at, now()), email = coalesce(email, p_email), birthday = coalesce(birthday, p_birthday),
      code = coalesce(c.code, club_code(6)), consent = coalesce(p_consent, true), referred_by = coalesce(referred_by, case when refc <> c.id then refc end)
      where id = c.id returning * into c;
  end if;
  -- one welcome reward per person
  select * into r from rewards x where x.business_id = b and x.customer_id = c.id and x.kind = 'welcome' and not x.deleted limit 1;
  if r.id is null then
    days := greatest(1, least(90, coalesce((st->'club'->>'valid_days')::int, 14)));
    loop v_code := club_code(6); exit when not exists (select 1 from rewards x where x.business_id = b and x.code = v_code); end loop;
    insert into rewards (id, business_id, customer_id, code, kind, title, offer, value, valid_from, valid_until, status, created_by)
      values (gen_random_uuid(), b, c.id, v_code, 'welcome', coalesce(st->'club'->>'welcome_title', 'Free appetizer'), 'free_item',
              coalesce((st->'club'->>'welcome_value')::numeric, 5), current_date, current_date + days, 'active', 'Rewards Club sign-up')
      returning * into r;
  end if;
  return jsonb_build_object('new', is_new, 'name', c.name, 'member', c.code, 'code', r.code, 'title', r.title, 'status', r.status,
    'valid_until', r.valid_until, 'business', (select name from businesses where id = b));
end $$;

create or replace function club_feedback(b uuid, p_member text, p_stars int, p_comment text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare cid uuid; st jsonb;
begin
  if p_stars is null or p_stars < 1 or p_stars > 5 then raise exception 'Please choose 1 to 5 stars'; end if;
  select settings into st from businesses where id = b; if st is null then raise exception 'Unknown business'; end if;
  select id into cid from customers where business_id = b and code = upper(coalesce(p_member, '')) limit 1;
  insert into feedback (id, business_id, customer_id, stars, comment, source, created_by) values (gen_random_uuid(), b, cid, p_stars, left(p_comment, 1000), 'link', 'Feedback page');
  return jsonb_build_object('review', case when p_stars >= 4 then coalesce(st->'club'->>'review_url', '') else '' end);
end $$;

revoke all on function club_info(uuid), club_join(uuid, text, text, text, date, text, boolean), club_feedback(uuid, text, int, text) from public;
grant execute on function club_info(uuid), club_join(uuid, text, text, text, date, text, boolean), club_feedback(uuid, text, int, text) to anon, authenticated;

select 'Update 3 done' as result,
  (select count(*) from information_schema.tables where table_name in ('rewards','club_messages','feedback','promos')) as new_tables,
  (select count(*) from information_schema.columns where table_name = 'customers' and column_name in ('birthday','club','joined_at','code','referred_by','consent','source')) as customer_fields;
