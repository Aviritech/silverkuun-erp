-- Documents: one place to store files and to search every document a staff member is allowed to see.
--
-- What it adds
--   * public.documents: a library for files that don't belong to a single member, loan, employee or payment
--     (circulars, board papers, contracts with suppliers, templates, branch reports, ...). Files live in the private
--     "documents" bucket at <document id>/<file>.
--   * public.document_index: one searchable list over the library and the documents already kept on records
--     (member, loan and employee documents, and payment evidence).
--   * public.search_documents(): full-text search over that list, best matches first.
--
-- Who sees what (role-based, enforced by row level security, never only by the app)
--   * A library document has an audience:
--       private     only the person who uploaded it
--       everyone    every active staff member (or, when it is tied to a branch, everyone who works at that branch)
--       permission  whoever holds a permission, usually a department's module.<department> ("everyone in Credit"),
--                   for the document's branch when it has one, or anywhere when it has none
--     The uploader always sees their own documents, and can only choose an audience they belong to themselves.
--   * documents.read_all (Internal Audit, the CEO, System Administrators) reads every library document in its scope,
--     archived ones included.
--   * documents.manage (System Administrators and heads of department) edits, archives and restores any library
--     document shared with them. Uploaders edit and archive their own. Nothing is deleted: archiving hides a document
--     from everyone but its uploader, document managers and documents.read_all.
--   * The record documents keep their own rules. document_index is a security_invoker view, so each row is checked
--     against the policies of the table it comes from: a Credit officer finds loan documents for their branch, HR
--     finds employee documents, and nobody finds anything they couldn't already open on the record itself.
--   * Downloading a library file is allowed exactly when its row is visible (storage policy below).
--
-- Indexing
--   * Library documents keep a weighted tsvector (title, then tags/description/file name, then the text inside the
--     file, which the app extracts from PDFs, Word, Excel, CSV and text files on upload) with a GIN index.
--   * Record documents are searched on their file name, type and the record they belong to (member name and number,
--     loan number, employee name and number, payment number and description).
--   * Search uses the 'simple' configuration (no stemming) with prefix matching, so "ade" finds "Adebayo" and
--     "LN-MBM" finds the loan number.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

insert into public.permissions (code, description) values
  ('documents.read_all', 'Read every library document in scope, including private and archived ones'),
  ('documents.manage', 'Edit and archive any library document they can see')
on conflict (code) do nothing;

insert into public.role_permissions (role_code, permission_code)
select r.code, p.code
from (values
  ('internal_auditor', 'documents.read_all'),
  ('ceo', 'documents.read_all'),
  ('system_admin', 'documents.read_all'),
  ('system_admin', 'documents.manage'),
  ('head_of_administration', 'documents.manage'),
  ('head_of_hr', 'documents.manage'),
  ('financial_controller', 'documents.manage'),
  ('credit_manager', 'documents.manage')
) as p(role_code, code)
join public.roles r on r.code = p.role_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The permission for a branch, or anywhere when there is no branch.
create or replace function app.has_scoped_permission(p_permission text, p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_branch_id is null then app.has_permission(p_permission)
    else app.has_branch_permission(p_permission, p_branch_id)
  end;
$$;

-- True when the signed-in staff member works at the branch: it is their home branch, or one of their roles covers it.
create or replace function app.works_at_branch(p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff s where s.id = auth.uid() and s.is_active and s.home_branch_id = p_branch_id)
      or exists (
        select 1
        from public.my_permissions() mp
        where (mp.branch_id is null and mp.region_id is null)
           or mp.branch_id = p_branch_id
           or mp.region_id = (select b.region_id from public.branches b where b.id = p_branch_id)
      );
$$;

-- Display names are shown next to documents (the organogram already shows every name to every staff member).
create or replace function app.staff_name(p_staff_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.full_name from public.staff s where s.id = p_staff_id and app.is_active_staff();
$$;

create or replace function public.staff_display_names(p_ids uuid[])
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.full_name from public.staff s where s.id = any (p_ids) and app.is_active_staff();
$$;
revoke all on function public.staff_display_names(uuid[]) from public, anon;
grant execute on function public.staff_display_names(uuid[]) to authenticated;

revoke all on function app.has_scoped_permission(text, uuid) from public, anon;
revoke all on function app.works_at_branch(uuid) from public, anon;
revoke all on function app.staff_name(uuid) from public, anon;
grant execute on function app.has_scoped_permission(text, uuid) to authenticated;
grant execute on function app.works_at_branch(uuid) to authenticated;
grant execute on function app.staff_name(uuid) to authenticated;

-- The words of a text, for indexing. Punctuation becomes a space first, so "KUUN-000777" indexes as "kuun" and
-- "000777" (Postgres would otherwise read "-000777" as a negative number), matching how app.document_query() splits
-- what people type.
create or replace function app.search_words(p_text text)
returns tsvector
language sql
immutable
set search_path = ''
as $$
  select to_tsvector('simple'::regconfig, regexp_replace(coalesce(p_text, ''), '[^[:alnum:]]+', ' ', 'g'));
$$;
grant execute on function app.search_words(text) to authenticated;

-- ---------------------------------------------------------------------------
-- The library
-- ---------------------------------------------------------------------------

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 200),
  description text check (description is null or length(description) <= 2000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  category text not null default 'general' check (category in (
    'general', 'policy', 'circular', 'contract', 'report', 'template', 'minutes', 'correspondence', 'other'
  )),
  department_code text references public.departments (code),
  branch_id uuid references public.branches (id),
  audience text not null default 'permission' check (audience in ('private', 'everyone', 'permission')),
  required_permission text references public.permissions (code),
  file_name text not null check (length(file_name) between 1 and 200),
  storage_path text not null unique,
  mime_type text not null check (mime_type in (
    'application/pdf', 'image/jpeg', 'image/png', 'text/plain', 'text/csv',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  content_text text,
  search_vector tsvector,
  uploaded_by uuid not null default auth.uid() references public.staff (id),
  uploaded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.staff (id),
  constraint documents_audience_permission check ((audience = 'permission') = (required_permission is not null)),
  constraint documents_archive check ((archived_at is null) = (archived_by is null))
);
create index if not exists documents_search_idx on public.documents using gin (search_vector);
create index if not exists documents_branch_idx on public.documents (branch_id, uploaded_at desc);
create index if not exists documents_uploaded_by_idx on public.documents (uploaded_by, uploaded_at desc);
create index if not exists documents_uploaded_at_idx on public.documents (uploaded_at desc);

-- Who can see a library document (used by the table policy, the storage policy and the app).
create or replace function app.can_see_document(
  p_uploaded_by uuid, p_audience text, p_required_permission text, p_branch_id uuid, p_archived boolean
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_staff() and (
    p_uploaded_by = auth.uid()
    or app.has_scoped_permission('documents.read_all', p_branch_id)
    or ((not p_archived or app.has_scoped_permission('documents.manage', p_branch_id)) and (
      (p_audience = 'everyone' and (p_branch_id is null or app.works_at_branch(p_branch_id)))
      or (p_audience = 'permission' and app.has_scoped_permission(p_required_permission, p_branch_id))
    ))
  );
$$;
revoke all on function app.can_see_document(uuid, text, text, uuid, boolean) from public, anon;
grant execute on function app.can_see_document(uuid, text, text, uuid, boolean) to authenticated;

create or replace function app.documents_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manager boolean;
begin
  new.title := trim(new.title);
  new.description := nullif(trim(new.description), '');
  new.tags := coalesce(
    (select array_agg(distinct t order by t) from unnest(new.tags) as u(x), lateral (select lower(trim(u.x)) as t) l
     where t <> '' and length(t) <= 40),
    '{}'
  );
  new.content_text := left(nullif(trim(new.content_text), ''), 100000);
  if new.audience <> 'permission' then
    new.required_permission := null;
  end if;

  if tg_op = 'INSERT' then
    if not app.is_active_staff() then
      raise exception 'only active staff can upload documents' using errcode = 'insufficient_privilege';
    end if;
    new.uploaded_by := auth.uid();
    new.uploaded_at := now();
    new.archived_at := null;
    new.archived_by := null;
    if new.storage_path not like new.id::text || '/%' or new.storage_path like '%..%' then
      raise exception 'the file must be stored under the document''s own folder' using errcode = 'insufficient_privilege';
    end if;
    if not exists (select 1 from storage.objects o
                   where o.bucket_id = 'documents' and o.name = new.storage_path and o.owner = auth.uid()) then
      raise exception 'upload the file before saving the document' using errcode = 'check_violation';
    end if;
  else
    -- The file itself never changes; upload a new document instead.
    if new.id <> old.id or new.storage_path <> old.storage_path or new.file_name <> old.file_name
       or new.mime_type <> old.mime_type or new.size_bytes <> old.size_bytes
       or new.uploaded_by <> old.uploaded_by or new.uploaded_at <> old.uploaded_at then
      raise exception 'a document''s file can''t be changed; upload a new one' using errcode = 'check_violation';
    end if;
    if new.content_text is distinct from old.content_text and old.uploaded_by <> auth.uid() then
      new.content_text := old.content_text;
    end if;
    v_manager := app.has_scoped_permission('documents.manage', coalesce(new.branch_id, old.branch_id));
    if old.uploaded_by <> auth.uid() and not v_manager then
      raise exception 'only the person who uploaded it, or a manager of documents, can change it'
        using errcode = 'insufficient_privilege';
    end if;
    if new.archived_at is not null and old.archived_at is null then
      new.archived_at := now();
      new.archived_by := auth.uid();
    elsif new.archived_at is null then
      new.archived_by := null;
    else
      new.archived_at := old.archived_at;
      new.archived_by := old.archived_by;
    end if;
  end if;

  -- The audience has to be one the person saving it belongs to, so nobody hides a document from themselves or
  -- shares it with a group they aren't part of.
  if new.branch_id is not null and not app.works_at_branch(new.branch_id) then
    raise exception 'you can only file documents under a branch you work at' using errcode = 'insufficient_privilege';
  end if;
  if new.audience = 'permission' and not app.has_scoped_permission(new.required_permission, new.branch_id) then
    raise exception 'you can only share a document with a group you belong to' using errcode = 'insufficient_privilege';
  end if;

  new.updated_at := now();
  new.search_vector :=
       setweight(app.search_words(coalesce(new.title, '')), 'A')
    || setweight(app.search_words(
         array_to_string(new.tags, ' ') || ' ' || coalesce(new.description, '') || ' ' || new.file_name || ' '
         || new.category), 'B')
    || setweight(app.search_words(coalesce(new.content_text, '')), 'C');
  return new;
end;
$$;

drop trigger if exists documents_guard on public.documents;
create trigger documents_guard
  before insert or update on public.documents
  for each row execute function app.documents_guard();

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.documents'::regclass) then
    perform app.enable_audit('public.documents');
  end if;
end;
$$;

alter table public.documents enable row level security;

drop policy if exists "staff see documents shared with them" on public.documents;
create policy "staff see documents shared with them" on public.documents for select to authenticated
  using (app.can_see_document(uploaded_by, audience, required_permission, branch_id, archived_at is not null));
drop policy if exists "staff upload documents" on public.documents;
create policy "staff upload documents" on public.documents for insert to authenticated
  with check (uploaded_by = auth.uid() and app.is_active_staff());
drop policy if exists "uploaders and document managers edit documents" on public.documents;
create policy "uploaders and document managers edit documents" on public.documents for update to authenticated
  using (
    app.can_see_document(uploaded_by, audience, required_permission, branch_id, archived_at is not null)
    and (uploaded_by = auth.uid() or app.has_scoped_permission('documents.manage', branch_id))
  )
  with check (uploaded_by = auth.uid() or app.has_scoped_permission('documents.manage', branch_id));
-- No delete policy: documents are archived, never deleted.

-- ---------------------------------------------------------------------------
-- Storage: library files
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array[
  'application/pdf', 'image/jpeg', 'image/png', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
])
on conflict (id) do nothing;

create or replace function app.can_read_document_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.storage_path = p_name
      and app.can_see_document(d.uploaded_by, d.audience, d.required_permission, d.branch_id, d.archived_at is not null)
  );
$$;

-- The file is uploaded first, to <new document id>/<file>, and the row is saved after it (the row's guard checks that
-- the uploader stored the file). Nobody can add a file to an existing document's folder. A file whose row was never
-- saved can't be downloaded by anyone, because downloads need a visible row.
create or replace function app.can_upload_document_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_staff()
     and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
     and p_name not like '%..%'
     and not exists (select 1 from public.documents d where d.id = split_part(p_name, '/', 1)::uuid);
$$;
revoke all on function app.can_read_document_file(text) from public, anon;
revoke all on function app.can_upload_document_file(text) from public, anon;
grant execute on function app.can_read_document_file(text) to authenticated;
grant execute on function app.can_upload_document_file(text) to authenticated;

drop policy if exists "staff download documents they can see" on storage.objects;
create policy "staff download documents they can see" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and app.can_read_document_file(name));
drop policy if exists "uploaders store their document's file" on storage.objects;
create policy "uploaders store their document's file" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and app.can_upload_document_file(name));
-- No update or delete policies: stored files are kept.

-- ---------------------------------------------------------------------------
-- One searchable list of every document, checked against each source table's own policies
-- ---------------------------------------------------------------------------

create or replace view public.document_index
with (security_invoker = true)
as
  select
    'library'::text as source,
    d.id,
    d.title,
    d.category as document_type,
    d.file_name,
    d.mime_type,
    d.size_bytes,
    d.branch_id,
    null::uuid as record_id,
    nullif(concat_ws(' · ', initcap(d.category), dep.name), '') as record_label,
    d.uploaded_by,
    d.uploaded_at,
    d.archived_at,
    d.audience,
    d.required_permission,
    d.search_vector
  from public.documents d
  left join public.departments dep on dep.code = d.department_code

  union all
  select
    'member',
    md.id,
    initcap(replace(md.document_type::text, '_', ' ')),
    md.document_type::text,
    md.file_name,
    md.mime_type,
    md.size_bytes,
    md.branch_id,
    md.member_id,
    concat_ws(' ', m.first_name, m.last_name) || coalesce(' (' || m.membership_no || ')', ''),
    md.uploaded_by,
    md.uploaded_at,
    null::timestamptz,
    null::text,
    null::text,
       setweight(app.search_words(replace(md.document_type::text, '_', ' ')), 'A')
    || setweight(app.search_words(concat_ws(' ', m.first_name, m.middle_name, m.last_name, m.membership_no)), 'A')
    || setweight(app.search_words(md.file_name || ' member'), 'B')
  from public.member_documents md
  left join public.members m on m.id = md.member_id

  union all
  select
    'loan',
    ld.id,
    initcap(replace(ld.document_type::text, '_', ' ')),
    ld.document_type::text,
    ld.file_name,
    ld.mime_type,
    ld.size_bytes,
    ld.branch_id,
    ld.loan_id,
    l.loan_no || coalesce(' · ' || concat_ws(' ', m.first_name, m.last_name), ''),
    ld.uploaded_by,
    ld.uploaded_at,
    null::timestamptz,
    null::text,
    null::text,
       setweight(app.search_words(replace(ld.document_type::text, '_', ' ')), 'A')
    || setweight(app.search_words(concat_ws(' ', l.loan_no, m.first_name, m.middle_name, m.last_name, m.membership_no)), 'A')
    || setweight(app.search_words(ld.file_name || ' loan'), 'B')
  from public.loan_documents ld
  left join public.loans l on l.id = ld.loan_id
  left join public.members m on m.id = l.member_id

  union all
  select
    'employee',
    ed.id,
    initcap(replace(ed.document_type::text, '_', ' ')),
    ed.document_type::text,
    ed.file_name,
    ed.mime_type,
    ed.size_bytes,
    e.branch_id,
    ed.employee_id,
    concat_ws(' ', e.first_name, e.last_name) || coalesce(' (' || e.employee_no || ')', ''),
    ed.uploaded_by,
    ed.uploaded_at,
    null::timestamptz,
    null::text,
    null::text,
       setweight(app.search_words(replace(ed.document_type::text, '_', ' ')), 'A')
    || setweight(app.search_words(concat_ws(' ', e.first_name, e.middle_name, e.last_name, e.employee_no)), 'A')
    || setweight(app.search_words(ed.file_name || ' employee staff'), 'B')
  from public.employee_documents ed
  left join public.employees e on e.id = ed.employee_id

  union all
  select
    'payment',
    fa.id,
    case fa.kind when 'payment_proof' then 'Proof of payment' else 'Supporting document' end,
    fa.kind,
    fa.file_name,
    fa.mime_type,
    fa.size_bytes,
    fa.branch_id,
    fa.transaction_id,
    ft.txn_no || coalesce(' · ' || left(ft.description, 80), ''),
    fa.uploaded_by,
    fa.uploaded_at,
    null::timestamptz,
    null::text,
    null::text,
       setweight(app.search_words(replace(fa.kind, '_', ' ')), 'A')
    || setweight(app.search_words(coalesce(ft.txn_no, '')), 'A')
    || setweight(app.search_words(coalesce(ft.description, '') || ' ' || fa.file_name || ' payment'), 'B')
  from public.finance_attachments fa
  left join public.finance_transactions ft on ft.id = fa.transaction_id;

revoke all on public.document_index from anon;
grant select on public.document_index to authenticated;

-- Turns what someone typed into a prefix-matching query: "ade loan" -> 'ade':* & 'loan':*
create or replace function app.document_query(p_text text)
returns tsquery
language sql
immutable
set search_path = ''
as $$
  select case when count(*) = 0 then null
              else to_tsquery('simple'::regconfig, string_agg(quote_literal(w) || ':*', ' & '))
         end
  from (
    select w
    from regexp_split_to_table(lower(left(coalesce(p_text, ''), 200)), '[^[:alnum:]]+') as w
    where w <> ''
    limit 10
  ) words;
$$;
grant execute on function app.document_query(text) to authenticated;

-- Search every document the signed-in staff member may see. Runs with the caller's rights (security invoker),
-- so each source table's row level security decides what comes back.
create or replace function public.search_documents(
  p_query text default null,
  p_source text default null,
  p_include_archived boolean default false,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  source text, id uuid, title text, document_type text, file_name text, mime_type text, size_bytes integer,
  branch_id uuid, branch_name text, record_id uuid, record_label text, uploaded_by uuid, uploaded_by_name text,
  uploaded_at timestamptz, archived_at timestamptz, audience text, required_permission text, rank real,
  snippet text, total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (select app.document_query(p_query) as tsq),
  hits as (
    select di.*, case when q.tsq is null then 0 else ts_rank_cd(di.search_vector, q.tsq) end as rank, q.tsq
    from public.document_index di, q
    where (q.tsq is null or di.search_vector @@ q.tsq)
      and (p_source is null or di.source = p_source)
      and (di.archived_at is null or coalesce(p_include_archived, false))
  ),
  page as (
    select h.*, count(*) over () as total_count
    from hits h
    order by h.rank desc, h.uploaded_at desc, h.id
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select
    p.source, p.id, p.title, p.document_type, p.file_name, p.mime_type, p.size_bytes,
    p.branch_id, b.name, p.record_id, p.record_label, p.uploaded_by, app.staff_name(p.uploaded_by),
    p.uploaded_at, p.archived_at, p.audience, p.required_permission, p.rank::real,
    case when p.source = 'library' and p.tsq is not null then (
      select ts_headline('simple'::regconfig, d.content_text, p.tsq,
                         'StartSel=<<, StopSel=>>, MaxWords=25, MinWords=10, MaxFragments=2')
      from public.documents d
      where d.id = p.id and d.content_text is not null
        and app.search_words(d.content_text) @@ p.tsq
    ) end,
    p.total_count
  from page p
  left join public.branches b on b.id = p.branch_id
  order by p.rank desc, p.uploaded_at desc, p.id;
$$;
revoke all on function public.search_documents(text, text, boolean, integer, integer) from public, anon;
grant execute on function public.search_documents(text, text, boolean, integer, integer) to authenticated;
