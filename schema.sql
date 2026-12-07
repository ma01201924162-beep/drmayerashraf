-- شغّل الملف ده كله مرة واحدة في Supabase > SQL Editor
-- (لو كنت شغّلت النسخة القديمة، امسح الجداول القديمة الأول أو اعمل مشروع جديد)

-- ============ الجداول ============
create table public.settings (
  key text primary key,
  value text not null
);
insert into public.settings (key, value) values ('doctor_code', '7979');

create table public.patients (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  phone text,
  created_at timestamptz default now()
);

create table public.appointments (
  id bigint generated always as identity primary key,
  patient_id bigint not null references public.patients(id) on delete cascade,
  session_date date not null,
  session_time time not null,
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- منع حجز نفس الساعة مرتين
create unique index appt_unique_slot
  on public.appointments (session_date, session_time) where status = 'confirmed';

-- الجداول مقفولة تماماً: الموقع بيتعامل معاها من خلال الدوال تحت بس
alter table public.settings enable row level security;
alter table public.patients enable row level security;
alter table public.appointments enable row level security;

-- ============ دوال مساعدة ============
create or replace function public._assert_doctor(p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_code is distinct from (select value from public.settings where key = 'doctor_code') then
    raise exception 'كود الدكتور غلط';
  end if;
end $$;
revoke execute on function public._assert_doctor(text) from public, anon, authenticated;

create or replace function public._patient_by_code(p_code text)
returns public.patients language plpgsql security definer set search_path = public as $$
declare p public.patients;
begin
  select * into p from public.patients where code = p_code;
  if not found then raise exception 'الكود غلط'; end if;
  return p;
end $$;
revoke execute on function public._patient_by_code(text) from public, anon, authenticated;

-- ============ الدخول ============
create or replace function public.app_login(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.patients;
begin
  if p_code = (select value from public.settings where key = 'doctor_code') then
    return jsonb_build_object('role', 'doctor');
  end if;
  select * into p from public.patients where code = p_code;
  if found then
    return jsonb_build_object('role', 'patient', 'name', p.name);
  end if;
  return jsonb_build_object('role', null);
end $$;

-- ============ المريض ============
create or replace function public.patient_me(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.patients; a public.appointments;
begin
  p := public._patient_by_code(p_code);
  select * into a from public.appointments
   where patient_id = p.id and status = 'confirmed'
     and (session_date + session_time) >= (now() at time zone 'Africa/Cairo')
   order by session_date, session_time limit 1;
  return jsonb_build_object(
    'name', p.name,
    'appointment', case when a.id is null then null else jsonb_build_object(
      'id', a.id, 'date', a.session_date, 'time', to_char(a.session_time, 'HH24:MI')) end
  );
end $$;

create or replace function public.patient_taken(p_code text, p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.patients; res jsonb;
begin
  p := public._patient_by_code(p_code);
  select coalesce(jsonb_agg(jsonb_build_object(
           'time', to_char(session_time, 'HH24:MI'), 'mine', patient_id = p.id)), '[]'::jsonb)
    into res
    from public.appointments where session_date = p_date and status = 'confirmed';
  return res;
end $$;

create or replace function public.patient_book(p_code text, p_date date, p_time time)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.patients; a public.appointments;
begin
  p := public._patient_by_code(p_code);
  if (p_date + p_time) <= (now() at time zone 'Africa/Cairo') then
    raise exception 'الميعاد ده عدّى، اختار ميعاد جاي';
  end if;

  select * into a from public.appointments
   where patient_id = p.id and status = 'confirmed'
     and (session_date + session_time) >= (now() at time zone 'Africa/Cairo')
   order by session_date, session_time limit 1;

  if found then
    update public.appointments
       set session_date = p_date, session_time = p_time, updated_at = now()
     where id = a.id;
  else
    insert into public.appointments (patient_id, session_date, session_time)
    values (p.id, p_date, p_time);
  end if;
  return public.patient_me(p_code);
exception when unique_violation then
  raise exception 'الميعاد ده اتحجز، اختار ميعاد تاني';
end $$;

create or replace function public.patient_cancel(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.patients;
begin
  p := public._patient_by_code(p_code);
  update public.appointments set status = 'cancelled', updated_at = now()
   where patient_id = p.id and status = 'confirmed'
     and (session_date + session_time) >= (now() at time zone 'Africa/Cairo');
  return public.patient_me(p_code);
end $$;

-- ============ الدكتور ============
create or replace function public.doctor_appointments(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  perform public._assert_doctor(p_code);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'date', a.session_date, 'time', to_char(a.session_time, 'HH24:MI'),
           'name', p.name, 'phone', p.phone, 'code', p.code)
         order by a.session_date, a.session_time), '[]'::jsonb)
    into res
    from public.appointments a join public.patients p on p.id = a.patient_id
   where a.status = 'confirmed';
  return res;
end $$;

create or replace function public.doctor_patients(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  perform public._assert_doctor(p_code);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'name', name, 'phone', phone, 'code', code) order by id desc), '[]'::jsonb)
    into res from public.patients;
  return res;
end $$;

create or replace function public.doctor_add_patient(
  p_code text, p_name text, p_phone text, p_patient_code text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c text; dc text; new_id bigint;
begin
  perform public._assert_doctor(p_code);
  if coalesce(trim(p_name), '') = '' then raise exception 'اكتب اسم المريض'; end if;
  select value into dc from public.settings where key = 'doctor_code';
  c := nullif(trim(p_patient_code), '');
  if c is null then
    loop
      c := (floor(random() * 900000) + 100000)::int::text;
      exit when c <> dc and not exists (select 1 from public.patients where code = c);
    end loop;
  else
    if c = dc then raise exception 'الكود ده مش متاح'; end if;
    if exists (select 1 from public.patients where code = c) then
      raise exception 'الكود ده مستخدم لمريض تاني';
    end if;
  end if;
  insert into public.patients (code, name, phone)
  values (c, trim(p_name), nullif(trim(p_phone), '')) returning id into new_id;
  return jsonb_build_object('id', new_id, 'code', c, 'name', trim(p_name));
end $$;

create or replace function public.doctor_delete_patient(p_code text, p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_doctor(p_code);
  delete from public.patients where id = p_id;
end $$;

create or replace function public.doctor_cancel_appt(p_code text, p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_doctor(p_code);
  update public.appointments set status = 'cancelled', updated_at = now() where id = p_id;
end $$;

-- ============ الصلاحيات ============
grant execute on function
  public.app_login(text),
  public.patient_me(text),
  public.patient_taken(text, date),
  public.patient_book(text, date, time),
  public.patient_cancel(text),
  public.doctor_appointments(text),
  public.doctor_patients(text),
  public.doctor_add_patient(text, text, text, text),
  public.doctor_delete_patient(text, bigint),
  public.doctor_cancel_appt(text, bigint)
to anon, authenticated;

-- لتغيير كود الدكتور بعدين:
-- update public.settings set value = 'الكود-الجديد' where key = 'doctor_code';
