-- Staff add their own passport photo and signature to their HR profile (My HR > My overview).
--   * Passport photo: an employee document of type passport_photo, which staff may now upload for themselves (they
--     could already upload leave evidence). The newest one is the photo shown.
--   * Signature: drawn or typed on screen, kept on the employee record as a PNG (data URL, at most 300 KB), with how
--     it was made and when. Only the person sets their own; HR sees it on the employee record.

drop policy if exists "staff upload their own leave evidence" on public.employee_documents;
create policy "staff upload their own leave evidence" on public.employee_documents for insert to authenticated
  with check (app.is_own_employee_record(employee_id) and document_type in ('medical_report', 'other', 'passport_photo'));

alter table public.employees add column if not exists signature_image text
  check (signature_image is null or (signature_image like 'data:image/png;base64,%' and length(signature_image) <= 300000));
alter table public.employees add column if not exists signature_method text
  check (signature_method is null or signature_method in ('drawn', 'typed'));
alter table public.employees add column if not exists signature_updated_at timestamptz;

comment on column public.employees.signature_image is 'The employee''s own signature (PNG data URL), drawn or typed by them in My HR.';

create or replace function public.set_my_signature(p_image text, p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee_id uuid;
  v_in_workflow boolean := app.in_workflow();
begin
  select id into v_employee_id from public.employees where staff_id = auth.uid() and status in ('probation', 'active');
  if v_employee_id is null then
    raise exception 'you need an HR record to save a signature' using errcode = 'no_data_found';
  end if;
  if p_image is null or p_image not like 'data:image/png;base64,%' or length(p_image) > 300000 then
    raise exception 'draw or type your signature first' using errcode = 'check_violation';
  end if;
  if p_method is null or p_method not in ('drawn', 'typed') then
    raise exception 'say whether the signature was drawn or typed' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.employees
     set signature_image = p_image, signature_method = p_method, signature_updated_at = now()
   where id = v_employee_id;
  if not v_in_workflow then
    perform app.end_workflow();
  end if;
end;
$$;
revoke all on function public.set_my_signature(text, text) from public, anon;
grant execute on function public.set_my_signature(text, text) to authenticated;
