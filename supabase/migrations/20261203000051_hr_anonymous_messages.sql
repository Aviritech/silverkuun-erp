-- Anonymous messages to HR, from the old HR system: suggestions, complaints and concerns any staff member can send
-- HR without giving their name, and follow up for HR's replies.
--
--   new ──▶ in_review ──▶ resolved        (HR can reopen a resolved message)
--
--   * Like Speak up, a message stores nothing about who sent it: no staff id, no audit trail entry, and only the day
--     it arrived, not the time. The sender gets a reference and a one-time access code to read HR's replies and
--     answer them. (The old system kept the sender for administrators to see; here nobody can.)
--   * HR (hr.messages) reads and answers them. Serious wrongdoing belongs in Speak up, which goes to Internal Audit;
--     the form says so.

insert into public.permissions (code, description) values
  ('hr.messages', 'Read and answer anonymous messages to HR')
on conflict (code) do nothing;

insert into public.role_permissions (role_code, permission_code) values
  ('hr_officer', 'hr.messages'),
  ('head_of_hr', 'hr.messages')
on conflict do nothing;

create table if not exists public.anonymous_messages (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  access_code_hash text not null,
  category text not null check (category in (
    'suggestion', 'complaint', 'concern', 'harassment', 'safety', 'misconduct', 'other'
  )),
  subject text not null check (length(trim(subject)) between 3 and 200),
  body text not null check (length(trim(body)) between 10 and 4000),
  status text not null default 'new' check (status in ('new', 'in_review', 'resolved')),
  -- Only the day, so a message can't be matched to sign-in times.
  received_on date not null default current_date,
  resolved_on date
);
create index if not exists anonymous_messages_status_idx on public.anonymous_messages (status, received_on);

create table if not exists public.anonymous_message_replies (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.anonymous_messages (id) on delete restrict,
  from_sender boolean not null,
  -- The HR staff member who wrote it; null for the sender's own replies.
  author_id uuid references public.staff (id),
  body text not null check (length(trim(body)) between 1 and 4000),
  sent_on date not null default current_date,
  -- Orders the conversation without recording the time of day.
  seq bigint generated always as identity,
  constraint anonymous_message_replies_author check (from_sender = (author_id is null))
);
create index if not exists anonymous_message_replies_message_idx on public.anonymous_message_replies (message_id);

-- Sent messages and the sender's replies come only through the functions below and aren't audited (the audit trail
-- records the login). HR's status changes are audited as usual.
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.anonymous_messages'::regclass) then
    create trigger audit_log_changes after update or delete on public.anonymous_messages
      for each row execute function app.log_change();
  end if;
end;
$$;

create or replace function app.anonymous_messages_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.in_workflow() then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' and tg_table_name = 'anonymous_message_replies' then
    if new.from_sender then
      raise exception 'senders reply through their reference' using errcode = 'insufficient_privilege';
    end if;
    new.author_id := auth.uid();
    new.sent_on := current_date;
    return new;
  end if;
  if tg_op = 'INSERT' or tg_op = 'DELETE' then
    raise exception 'messages are sent through the form and never deleted' using errcode = 'insufficient_privilege';
  end if;
  if tg_table_name = 'anonymous_messages' then
    if new.reference is distinct from old.reference or new.access_code_hash is distinct from old.access_code_hash
       or new.category is distinct from old.category or new.subject is distinct from old.subject
       or new.body is distinct from old.body or new.received_on is distinct from old.received_on then
      raise exception 'what the sender wrote can''t be changed' using errcode = 'insufficient_privilege';
    end if;
    new.resolved_on := case when new.status = 'resolved' then coalesce(old.resolved_on, current_date) end;
    return new;
  end if;
  raise exception 'replies can''t be changed' using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists anonymous_messages_guard on public.anonymous_messages;
create trigger anonymous_messages_guard before insert or update or delete on public.anonymous_messages
  for each row execute function app.anonymous_messages_guard();
drop trigger if exists anonymous_message_replies_guard on public.anonymous_message_replies;
create trigger anonymous_message_replies_guard before insert or update or delete on public.anonymous_message_replies
  for each row execute function app.anonymous_messages_guard();

alter table public.anonymous_messages enable row level security;
alter table public.anonymous_message_replies enable row level security;

drop policy if exists "HR reads anonymous messages" on public.anonymous_messages;
create policy "HR reads anonymous messages" on public.anonymous_messages for select to authenticated
  using (app.has_permission('hr.messages'));
drop policy if exists "HR updates anonymous messages" on public.anonymous_messages;
create policy "HR updates anonymous messages" on public.anonymous_messages for update to authenticated
  using (app.has_permission('hr.messages')) with check (app.has_permission('hr.messages'));
drop policy if exists "HR reads replies" on public.anonymous_message_replies;
create policy "HR reads replies" on public.anonymous_message_replies for select to authenticated
  using (app.has_permission('hr.messages'));
drop policy if exists "HR replies to senders" on public.anonymous_message_replies;
create policy "HR replies to senders" on public.anonymous_message_replies for insert to authenticated
  with check (app.has_permission('hr.messages') and not from_sender);

-- Sends a message. Returns the reference and an access code shown to the sender once.
create or replace function public.send_anonymous_message(p_category text, p_subject text, p_body text)
returns table (reference text, access_code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reference text;
  v_code text := upper(substr(encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'), 1, 12));
begin
  if not exists (select 1 from public.staff where id = auth.uid() and is_active) then
    raise exception 'sign in to send a message' using errcode = 'insufficient_privilege';
  end if;
  loop
    v_reference := 'HR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.anonymous_messages m where m.reference = v_reference);
  end loop;

  perform app.begin_workflow();
  insert into public.anonymous_messages (reference, access_code_hash, category, subject, body)
  values (v_reference, app.access_code_hash(v_code), p_category, trim(p_subject), trim(p_body));
  perform app.end_workflow();

  return query select v_reference, substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4) || '-' || substr(v_code, 9, 4);
end;
$$;

-- What the sender can see, given the reference and access code.
create or replace function public.anonymous_message_thread(p_reference text, p_access_code text)
returns table (reference text, subject text, body text, status text, received_on date, replies jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select m.reference, m.subject, m.body, m.status, m.received_on,
         coalesce((select jsonb_agg(jsonb_build_object('from_sender', r.from_sender, 'body', r.body, 'sent_on', r.sent_on)
                                    order by r.seq)
                   from public.anonymous_message_replies r where r.message_id = m.id), '[]'::jsonb)
  from public.anonymous_messages m
  where m.reference = upper(trim(p_reference))
    and m.access_code_hash = app.access_code_hash(replace(p_access_code, '-', ''))
    and exists (select 1 from public.staff s where s.id = auth.uid() and s.is_active);
$$;

-- The sender answers HR, still anonymously.
create or replace function public.anonymous_message_reply(p_reference text, p_access_code text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.anonymous_messages;
begin
  select * into v_message from public.anonymous_messages m
  where m.reference = upper(trim(p_reference)) and m.access_code_hash = app.access_code_hash(replace(p_access_code, '-', ''))
    and exists (select 1 from public.staff s where s.id = auth.uid() and s.is_active);
  if v_message.id is null then
    raise exception 'that reference and code don''t match a message' using errcode = 'no_data_found';
  end if;
  if p_body is null or length(trim(p_body)) = 0 then
    raise exception 'write a message' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  -- Only the reply is written: changing the message itself would put the sender's login in the audit trail. HR's list
  -- shows a message as waiting for HR whenever the sender has the last word.
  insert into public.anonymous_message_replies (message_id, from_sender, body) values (v_message.id, true, left(trim(p_body), 4000));
  perform app.end_workflow();
end;
$$;

revoke all on function public.send_anonymous_message(text, text, text) from public, anon;
revoke all on function public.anonymous_message_thread(text, text) from public, anon;
revoke all on function public.anonymous_message_reply(text, text, text) from public, anon;
grant execute on function public.send_anonymous_message(text, text, text) to authenticated;
grant execute on function public.anonymous_message_thread(text, text) to authenticated;
grant execute on function public.anonymous_message_reply(text, text, text) to authenticated;
