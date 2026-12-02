-- Kuun's paper "KYC FORM - CUSTOMER PROFILE": the member file now holds every field on it, so the member form, the
-- client's sign-up form and the member's details follow the paper form, and the KYC form prints from the file.
--
-- What maps onto columns that already exist:
--   Title → title (Mr, Mrs, Miss, or whatever was written under "Others")
--   Surname / First name / Other name → last_name / first_name / middle_name
--   Street name → address; Nearest bus stop / landmark → address_landmark; City / town, LGA, State → address_*
--   Mobile → phone; National ID card no. → nin
--   Next of kin mobile → next_of_kin_phone; Next of kin relationship → next_of_kin_relationship
-- next_of_kin_name stays as the next of kin's full name (the app joins the three name parts into it), and
-- id_type / id_number stay as the member's main means of ID (the app takes the driver's licence, else the passport,
-- else the national ID card), so letters and loan forms that read them keep working.

-- ---------------------------------------------------------------------------
-- 1. The KYC fields
-- ---------------------------------------------------------------------------

alter table public.members
  add column if not exists marital_status text check (marital_status in ('single', 'married', 'divorced', 'widowed')),
  add column if not exists address_street_number text check (address_street_number is null or length(trim(address_street_number)) between 1 and 20),
  add column if not exists nationality text check (nationality is null or length(trim(nationality)) between 1 and 60),
  add column if not exists business_address text check (business_address is null or length(trim(business_address)) between 1 and 300),
  -- A landline or second number; the mobile is "phone".
  add column if not exists telephone text check (telephone is null or length(trim(telephone)) between 7 and 30),
  add column if not exists mother_maiden_name text check (mother_maiden_name is null or length(trim(mother_maiden_name)) between 1 and 100),
  add column if not exists place_of_birth text check (place_of_birth is null or length(trim(place_of_birth)) between 1 and 100),
  add column if not exists religion text check (religion is null or length(trim(religion)) between 1 and 60),
  add column if not exists place_of_worship text check (place_of_worship is null or length(trim(place_of_worship)) between 1 and 300),
  add column if not exists state_of_origin text check (state_of_origin is null or length(trim(state_of_origin)) between 1 and 100),
  add column if not exists lga_of_origin text check (lga_of_origin is null or length(trim(lga_of_origin)) between 1 and 100),
  add column if not exists drivers_licence_no text check (drivers_licence_no is null or length(trim(drivers_licence_no)) between 1 and 40),
  add column if not exists passport_no text check (passport_no is null or length(trim(passport_no)) between 1 and 40),
  add column if not exists pencom_pin text check (pencom_pin is null or length(trim(pencom_pin)) between 1 and 40),
  add column if not exists tax_id text check (tax_id is null or length(trim(tax_id)) between 1 and 40),
  add column if not exists other_id text check (other_id is null or length(trim(other_id)) between 1 and 100),
  add column if not exists residence_status text check (residence_status in ('tenant', 'owner')),
  add column if not exists occupation text check (occupation is null or length(trim(occupation)) between 1 and 100),
  add column if not exists business_category text check (business_category is null or length(trim(business_category)) between 1 and 100),
  add column if not exists business_sector text check (business_sector is null or length(trim(business_sector)) between 1 and 100),
  add column if not exists statutory_information text check (statutory_information is null or length(trim(statutory_information)) between 1 and 300),
  add column if not exists employment_status text check (employment_status in ('unemployed', 'civil_servant', 'self_employed', 'private_sector', 'others')),
  add column if not exists employer_name text check (employer_name is null or length(trim(employer_name)) between 1 and 200),
  add column if not exists employer_address text check (employer_address is null or length(trim(employer_address)) between 1 and 300),
  add column if not exists employer_country text check (employer_country is null or length(trim(employer_country)) between 1 and 60),
  add column if not exists employer_state text check (employer_state is null or length(trim(employer_state)) between 1 and 100),
  add column if not exists employer_lga text check (employer_lga is null or length(trim(employer_lga)) between 1 and 100),
  add column if not exists spouse_surname text check (spouse_surname is null or length(trim(spouse_surname)) between 1 and 100),
  add column if not exists spouse_first_name text check (spouse_first_name is null or length(trim(spouse_first_name)) between 1 and 100),
  add column if not exists spouse_other_name text check (spouse_other_name is null or length(trim(spouse_other_name)) between 1 and 100),
  add column if not exists next_of_kin_surname text check (next_of_kin_surname is null or length(trim(next_of_kin_surname)) between 1 and 100),
  add column if not exists next_of_kin_first_name text check (next_of_kin_first_name is null or length(trim(next_of_kin_first_name)) between 1 and 100),
  add column if not exists next_of_kin_other_name text check (next_of_kin_other_name is null or length(trim(next_of_kin_other_name)) between 1 and 100),
  add column if not exists next_of_kin_address text check (next_of_kin_address is null or length(trim(next_of_kin_address)) between 1 and 300),
  add column if not exists next_of_kin_gender text check (next_of_kin_gender in ('female', 'male')),
  add column if not exists next_of_kin_telephone text check (next_of_kin_telephone is null or length(trim(next_of_kin_telephone)) between 7 and 30),
  add column if not exists next_of_kin_occupation text check (next_of_kin_occupation is null or length(trim(next_of_kin_occupation)) between 1 and 100);

-- ---------------------------------------------------------------------------
-- 2. Existing files: carry their means of ID and next of kin over to the KYC fields
-- ---------------------------------------------------------------------------

-- Done as one workflow step, so approved files change without an amendment reason (nothing about them changes).
do $kyc$
begin
perform app.begin_workflow();

update public.members set drivers_licence_no = left(trim(id_number), 40) where id_type = 'drivers_licence';
update public.members set passport_no = left(trim(id_number), 40) where id_type = 'international_passport';
update public.members set other_id = left('Voter''s card ' || trim(id_number), 100) where id_type = 'voters_card';

-- "Ada Grace Obi" → first name Ada, other name Grace, surname Obi. One word goes in as the first name.
update public.members m
   set next_of_kin_first_name = left(p.parts[1], 100),
       next_of_kin_other_name = case when cardinality(p.parts) > 2
                                     then left(array_to_string(p.parts[2:cardinality(p.parts) - 1], ' '), 100) end,
       next_of_kin_surname = case when cardinality(p.parts) > 1 then left(p.parts[cardinality(p.parts)], 100) end
  from (
    select id, regexp_split_to_array(trim(next_of_kin_name), '\s+') as parts
      from public.members
     where next_of_kin_name is not null and trim(next_of_kin_name) <> ''
  ) p
 where m.id = p.id;

perform app.end_workflow();
end;
$kyc$;

-- ---------------------------------------------------------------------------
-- 3. The client's own form (sign-up and fix links) saves the KYC fields too
-- ---------------------------------------------------------------------------

-- Writes the KYC fields of a member from the client's form. Called only inside the two functions below, as a
-- workflow step; never granted to anyone.
create or replace function app.set_member_kyc(p_member_id uuid, p_member jsonb)
returns void
language sql
set search_path = ''
as $$
  update public.members m set (
    marital_status, address_street_number, nationality, business_address, telephone, mother_maiden_name,
    place_of_birth, religion, place_of_worship, state_of_origin, lga_of_origin,
    drivers_licence_no, passport_no, pencom_pin, tax_id, other_id,
    residence_status, occupation, business_category, business_sector, statutory_information,
    employment_status, employer_name, employer_address, employer_country, employer_state, employer_lga,
    spouse_surname, spouse_first_name, spouse_other_name,
    next_of_kin_surname, next_of_kin_first_name, next_of_kin_other_name, next_of_kin_address, next_of_kin_gender,
    next_of_kin_telephone, next_of_kin_occupation
  ) = (
    select
      r.marital_status, r.address_street_number, r.nationality, r.business_address, r.telephone, r.mother_maiden_name,
      r.place_of_birth, r.religion, r.place_of_worship, r.state_of_origin, r.lga_of_origin,
      r.drivers_licence_no, r.passport_no, r.pencom_pin, r.tax_id, r.other_id,
      r.residence_status, r.occupation, r.business_category, r.business_sector, r.statutory_information,
      r.employment_status, r.employer_name, r.employer_address, r.employer_country, r.employer_state, r.employer_lga,
      r.spouse_surname, r.spouse_first_name, r.spouse_other_name,
      r.next_of_kin_surname, r.next_of_kin_first_name, r.next_of_kin_other_name, r.next_of_kin_address, r.next_of_kin_gender,
      r.next_of_kin_telephone, r.next_of_kin_occupation
    from jsonb_populate_record(null::public.members, p_member) r
  )
  where m.id = p_member_id;
$$;
revoke all on function app.set_member_kyc(uuid, jsonb) from public, anon, authenticated;

-- As in 20261116000040, with the KYC fields saved after the member is created.
create or replace function public.submit_member_signup(p_token_hash text, p_member_id uuid, p_member jsonb, p_documents jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.member_signup_links;
  v_doc jsonb;
begin
  select * into v_link from public.member_signup_links where token_hash = p_token_hash for update;
  if not found then
    raise exception 'this link is not valid' using errcode = 'no_data_found';
  end if;
  if v_link.used_at is not null or v_link.revoked_at is not null or v_link.expires_at <= now()
     or not exists (select 1 from public.staff s where s.id = v_link.created_by and s.is_active) then
    raise exception 'this link has expired or has already been used' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_documents) is distinct from 'array' or jsonb_array_length(p_documents) > 8 then
    raise exception 'too many documents' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();

  insert into public.members (
    id, branch_id, status, created_by, introduced_by, source, signup_link_id,
    title, first_name, middle_name, last_name, date_of_birth, gender, phone, email,
    address, address_city, address_lga, address_state, address_landmark,
    nin, id_type, id_number, next_of_kin_name, next_of_kin_phone, next_of_kin_relationship,
    bank_code, bank_name, bank_account_no
  ) values (
    p_member_id, v_link.branch_id, 'draft', v_link.created_by, v_link.created_by, 'self_signup', v_link.id,
    p_member ->> 'title', p_member ->> 'first_name', p_member ->> 'middle_name', p_member ->> 'last_name',
    (p_member ->> 'date_of_birth')::date, p_member ->> 'gender', p_member ->> 'phone', p_member ->> 'email',
    p_member ->> 'address', p_member ->> 'address_city', p_member ->> 'address_lga', p_member ->> 'address_state',
    p_member ->> 'address_landmark',
    p_member ->> 'nin', p_member ->> 'id_type', p_member ->> 'id_number',
    p_member ->> 'next_of_kin_name', p_member ->> 'next_of_kin_phone', p_member ->> 'next_of_kin_relationship',
    p_member ->> 'bank_code', p_member ->> 'bank_name', p_member ->> 'bank_account_no'
  );
  perform app.set_member_kyc(p_member_id, p_member);

  -- Documents the client uploaded. The link's owner is recorded as the uploader; the file's source says it was the client.
  for v_doc in select * from jsonb_array_elements(p_documents) loop
    if v_doc ->> 'document_type' not in ('nin_slip', 'means_of_id', 'utility_bill', 'passport_photo') then
      raise exception 'clients can upload only their NIN slip, ID, utility bill and photo' using errcode = 'check_violation';
    end if;
    insert into public.member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes, uploaded_by)
    values (p_member_id, v_link.branch_id, (v_doc ->> 'document_type')::public.member_document_type, v_doc ->> 'file_name',
            v_doc ->> 'storage_path', v_doc ->> 'mime_type', (v_doc ->> 'size_bytes')::bigint, v_link.created_by);
  end loop;

  update public.members
     set status = 'with_marketer', sent_to_marketer_at = now()
   where id = p_member_id;

  update public.member_signup_links set used_at = now(), member_id = p_member_id where id = v_link.id;

  perform app.end_workflow();
  return p_member_id;
end;
$$;
revoke all on function public.submit_member_signup(text, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.submit_member_signup(text, uuid, jsonb, jsonb) to service_role;

-- As in 20261116000060, with the KYC fields saved alongside the other details.
create or replace function public.submit_member_fix(p_token_hash text, p_member jsonb, p_documents jsonb)
returns table (removed_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.member_fix_links;
  v_member public.members;
  v_doc jsonb;
  v_removed text[] := '{}';
  v_paths text[];
begin
  select * into v_link from public.member_fix_links where token_hash = p_token_hash for update;
  if not found then
    raise exception 'this link is not valid' using errcode = 'no_data_found';
  end if;
  select * into v_member from public.members where id = v_link.member_id for update;
  if v_link.used_at is not null or v_link.revoked_at is not null or v_link.expires_at <= now()
     or v_member.status <> 'returned'
     or not exists (select 1 from public.staff s where s.id = v_link.created_by and s.is_active) then
    raise exception 'this link has expired or has already been used' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_documents) is distinct from 'array' or jsonb_array_length(p_documents) > 8 then
    raise exception 'too many documents' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();

  update public.members set
    title = p_member ->> 'title', first_name = p_member ->> 'first_name', middle_name = p_member ->> 'middle_name',
    last_name = p_member ->> 'last_name', date_of_birth = (p_member ->> 'date_of_birth')::date,
    gender = p_member ->> 'gender', phone = p_member ->> 'phone', email = p_member ->> 'email',
    address = p_member ->> 'address', address_city = p_member ->> 'address_city', address_lga = p_member ->> 'address_lga',
    address_state = p_member ->> 'address_state', address_landmark = p_member ->> 'address_landmark',
    nin = p_member ->> 'nin', id_type = p_member ->> 'id_type', id_number = p_member ->> 'id_number',
    next_of_kin_name = p_member ->> 'next_of_kin_name', next_of_kin_phone = p_member ->> 'next_of_kin_phone',
    next_of_kin_relationship = p_member ->> 'next_of_kin_relationship',
    bank_code = p_member ->> 'bank_code', bank_name = p_member ->> 'bank_name', bank_account_no = p_member ->> 'bank_account_no'
  where id = v_member.id;
  perform app.set_member_kyc(v_member.id, p_member);

  for v_doc in select * from jsonb_array_elements(p_documents) loop
    if v_doc ->> 'document_type' not in ('nin_slip', 'means_of_id', 'utility_bill', 'passport_photo') then
      raise exception 'clients can upload only their NIN slip, ID, utility bill and photo' using errcode = 'check_violation';
    end if;
    -- A new file replaces the one of the same type already on the file.
    with gone as (
      delete from public.member_documents d
       where d.member_id = v_member.id and d.document_type = (v_doc ->> 'document_type')::public.member_document_type
      returning d.storage_path
    )
    select coalesce(array_agg(storage_path), '{}') into v_paths from gone;
    v_removed := v_removed || v_paths;
    insert into public.member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes, uploaded_by)
    values (v_member.id, v_member.branch_id, (v_doc ->> 'document_type')::public.member_document_type, v_doc ->> 'file_name',
            v_doc ->> 'storage_path', v_doc ->> 'mime_type', (v_doc ->> 'size_bytes')::bigint, v_link.created_by);
  end loop;

  -- Marked used first, so the trigger that closes open links on this file leaves this one as used.
  update public.member_fix_links set used_at = now() where id = v_link.id;

  -- Back to the staff member who brought the client in, as a new sign-up goes. The reason is kept in the audit log.
  update public.members
     set status = 'with_marketer', sent_to_marketer_by = null, sent_to_marketer_at = now(),
         marketer_id = null, marketer_reviewed_at = null, marketer_note = null,
         submitted_by = null, submitted_at = null, return_reason = null, returned_by = null
   where id = v_member.id;

  perform app.end_workflow();
  return query select unnest(v_removed);
end;
$$;
revoke all on function public.submit_member_fix(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.submit_member_fix(text, jsonb, jsonb) to service_role;

-- As in 20261116000060, with the KYC fields in the details the client's fix form opens with.
create or replace function public.member_fix_link_status(p_token_hash text)
returns table (
  link_id uuid, member_id uuid, branch_id uuid, branch_name text, staff_name text, expires_at timestamptz,
  return_reason text, state text, member jsonb, documents jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, m.id, m.branch_id, b.name, s.full_name, l.expires_at, l.return_reason,
         case
           when l.used_at is not null then 'used'
           when l.revoked_at is not null then 'revoked'
           when l.expires_at <= now() then 'expired'
           when m.status <> 'returned' or not s.is_active or not b.is_active then 'revoked'
           else 'open'
         end,
         case when l.used_at is null and l.revoked_at is null and l.expires_at > now() and m.status = 'returned' then
           jsonb_build_object(
             'title', m.title, 'first_name', m.first_name, 'middle_name', m.middle_name, 'last_name', m.last_name,
             'date_of_birth', m.date_of_birth, 'gender', m.gender, 'phone', m.phone, 'email', m.email,
             'address', m.address, 'address_city', m.address_city, 'address_lga', m.address_lga,
             'address_state', m.address_state, 'address_landmark', m.address_landmark,
             'nin', m.nin, 'id_type', m.id_type, 'id_number', m.id_number,
             'next_of_kin_name', m.next_of_kin_name, 'next_of_kin_phone', m.next_of_kin_phone,
             'next_of_kin_relationship', m.next_of_kin_relationship,
             'bank_code', m.bank_code, 'bank_name', m.bank_name, 'bank_account_no', m.bank_account_no
           ) || (
             select to_jsonb(k) from (
               select m.marital_status, m.address_street_number, m.nationality, m.business_address, m.telephone,
                      m.mother_maiden_name, m.place_of_birth, m.religion, m.place_of_worship, m.state_of_origin,
                      m.lga_of_origin, m.drivers_licence_no, m.passport_no, m.pencom_pin, m.tax_id, m.other_id,
                      m.residence_status, m.occupation, m.business_category, m.business_sector, m.statutory_information,
                      m.employment_status, m.employer_name, m.employer_address, m.employer_country, m.employer_state,
                      m.employer_lga, m.spouse_surname, m.spouse_first_name, m.spouse_other_name,
                      m.next_of_kin_surname, m.next_of_kin_first_name, m.next_of_kin_other_name, m.next_of_kin_address,
                      m.next_of_kin_gender, m.next_of_kin_telephone, m.next_of_kin_occupation
             ) k
           )
         end,
         case when l.used_at is null and l.revoked_at is null and l.expires_at > now() and m.status = 'returned' then
           coalesce((select jsonb_agg(jsonb_build_object('document_type', d.document_type, 'file_name', d.file_name)
                                      order by d.uploaded_at)
                     from public.member_documents d where d.member_id = m.id), '[]'::jsonb)
         end
  from public.member_fix_links l
  join public.members m on m.id = l.member_id
  join public.branches b on b.id = m.branch_id
  join public.staff s on s.id = l.created_by
  where l.token_hash = p_token_hash;
$$;
revoke all on function public.member_fix_link_status(text) from public, anon, authenticated;
grant execute on function public.member_fix_link_status(text) to service_role;
