create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  organization text,
  country text,
  role text not null default 'member',
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles add column if not exists email text not null default '';
alter table public.profiles add column if not exists full_name text not null default '';
alter table public.profiles add column if not exists organization text;
alter table public.profiles add column if not exists country text;
alter table public.profiles add column if not exists is_active boolean not null default true;
alter table public.profiles add column if not exists must_change_password boolean not null default false;
alter table public.profiles add column if not exists timezone text not null default 'UTC';
alter table public.profiles add column if not exists notification_preferences jsonb not null default '{"in_app": true, "email": false}'::jsonb;
alter table public.profiles add column if not exists avatar_path text;
update public.profiles p
set email = coalesce(u.email, '')
from auth.users u
where p.id = u.id and p.email = '';
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles
set role = 'member', is_active = false
where role in ('user', 'donor');
alter table public.profiles alter column role set default 'member';
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'member', 'sponsor'));

create table if not exists public.records (
  id text primary key,
  record_type text not null check (record_type in ('Funder', 'Fellowship / Award', 'Search platform')),
  name text not null,
  church_status text not null check (church_status in ('Church / faith-based', 'Non-church')),
  organisation_type text,
  headquarters text,
  primary_category text not null check (primary_category in ('Pastoral', 'Development', 'Charity', 'Emergency')),
  also_funds text,
  comboni_projects boolean not null default false,
  case_relevant boolean not null default false,
  ist_relevant boolean not null default false,
  fit text check (fit in ('High', 'Medium', 'Low')),
  description text,
  projects_funded text,
  grant_amounts text,
  funding_priorities text,
  requirements_eligibility text,
  application_procedure text,
  deadlines_cycle text,
  next_deadline date,
  contacts text,
  website text,
  most_relevant_for text,
  notes_tips text,
  source text,
  where_it_appears text,
  countries_funded text[] not null default '{}',
  sectors text[] not null default '{}',
  status text not null default 'Active' check (status in ('Active', 'To verify', 'Closed')),
  tags_check text not null default 'Auto-filled - verify',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

alter table public.records add column if not exists organisation_type text;
alter table public.records add column if not exists headquarters text;
alter table public.records add column if not exists also_funds text;
alter table public.records add column if not exists comboni_projects boolean not null default false;
alter table public.records add column if not exists case_relevant boolean not null default false;
alter table public.records add column if not exists ist_relevant boolean not null default false;
alter table public.records add column if not exists fit text;
alter table public.records add column if not exists projects_funded text;
alter table public.records add column if not exists grant_amounts text;
alter table public.records add column if not exists funding_priorities text;
alter table public.records add column if not exists requirements_eligibility text;
alter table public.records add column if not exists application_procedure text;
alter table public.records add column if not exists deadlines_cycle text;
alter table public.records add column if not exists next_deadline date;
alter table public.records add column if not exists contacts text;
alter table public.records add column if not exists website text;
alter table public.records add column if not exists most_relevant_for text;
alter table public.records add column if not exists notes_tips text;
alter table public.records add column if not exists source text;
alter table public.records add column if not exists where_it_appears text;
alter table public.records add column if not exists countries_funded text[] not null default '{}';
alter table public.records add column if not exists sectors text[] not null default '{}';
alter table public.records add column if not exists status text not null default 'To verify';
alter table public.records add column if not exists tags_check text not null default 'Auto-filled - verify';
alter table public.records add column if not exists updated_at timestamptz not null default now();
alter table public.records add column if not exists updated_by uuid references public.profiles(id) on delete set null;
alter table public.records add column if not exists source_record_type text;
alter table public.records add column if not exists source_status text;
alter table public.records add column if not exists source_deadline text;
alter table public.records add column if not exists days_left integer;
alter table public.records add column if not exists number_of_themes integer;
alter table public.records add column if not exists potential_score integer;
alter table public.records add column if not exists priority_themes text[] not null default '{}';
alter table public.records add column if not exists best_comboni_lead text;
alter table public.records add column if not exists source_files text;

create table if not exists public.funding_database_references (
  reference_key text primary key,
  entry_type text not null check (entry_type in ('excluded', 'platform')),
  name text not null,
  details jsonb not null default '{}'::jsonb,
  source text,
  updated_at timestamptz not null default now()
);

create table if not exists public.funding_database_sources (
  source_key text primary key,
  source_type text not null check (source_type in ('file', 'web_check')),
  source_name text not null,
  source_folder text,
  contribution text not null,
  merged_record_count integer not null check (merged_record_count >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.project_ideas (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  country text not null,
  community_or_province text,
  sector text not null,
  primary_category text,
  church_preference text not null default 'Any',
  budget_usd numeric check (budget_usd is null or budget_usd >= 0),
  funding_secured_usd numeric not null default 0 check (funding_secured_usd >= 0),
  beneficiaries integer check (beneficiaries is null or beneficiaries >= 0),
  stage text not null default 'Idea' check (stage in ('Idea', 'Concept', 'Under evaluation', 'Funded', 'Active', 'Completed')),
 source_key text,
 source_project_category text,
 source_status text,
 target_group text,
 estimated_budget_text text,
 funders_or_donors text,
 source_reference text,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.project_ideas add column if not exists is_published boolean not null default false;
alter table public.project_ideas add column if not exists primary_category text;
alter table public.project_ideas add column if not exists church_preference text not null default 'Any';
alter table public.project_ideas add column if not exists source_key text;
alter table public.project_ideas add column if not exists source_project_category text;
alter table public.project_ideas add column if not exists source_status text;
alter table public.project_ideas add column if not exists target_group text;
alter table public.project_ideas add column if not exists estimated_budget_text text;
alter table public.project_ideas add column if not exists funders_or_donors text;
alter table public.project_ideas add column if not exists source_reference text;
alter table public.project_ideas drop constraint if exists project_ideas_primary_category_check;
alter table public.project_ideas add constraint project_ideas_primary_category_check
  check (primary_category is null or primary_category in ('Pastoral', 'Development', 'Charity', 'Emergency'));
alter table public.project_ideas drop constraint if exists project_ideas_church_preference_check;
alter table public.project_ideas add constraint project_ideas_church_preference_check
  check (church_preference in ('Any', 'Church / faith-based', 'Non-church'));

create table if not exists public.project_donors (
  project_id uuid not null references public.project_ideas(id) on delete cascade,
  donor_id text not null references public.records(id) on delete cascade,
  role text not null check (role in ('Suggested', 'Approached', 'Committed')),
  amount_usd numeric check (amount_usd is null or amount_usd >= 0),
  primary key (project_id, donor_id)
);

create table if not exists public.favourites (
  user_id uuid not null references public.profiles(id) on delete cascade,
  record_id text not null references public.records(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, record_id)
);

create table if not exists public.private_notes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  record_id text not null references public.records(id) on delete cascade,
  note text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, record_id)
);

create table if not exists public.campaign_ads (
  id uuid primary key default gen_random_uuid(),
  campaign_type text not null check (campaign_type in ('internal', 'external')),
  title text not null,
  message text not null default '',
  image_url text,
  target_url text,
  cta_label text not null default 'Learn more',
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  is_published boolean not null default false,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);

create table if not exists public.project_applications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project_ideas(id) on delete cascade,
  applicant_id uuid not null references public.profiles(id) on delete cascade,
  message text not null default '',
  check (char_length(message) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  process_status text not null default 'received'
    check (process_status in ('received', 'reviewing', 'interview', 'offer', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, applicant_id)
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_application_id uuid references public.project_applications(id) on delete cascade,
  kind text not null default 'application' check (kind in ('application', 'message', 'project', 'system')),
  related_id uuid,
  href text,
  title text not null,
  message text not null default '',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.notifications add column if not exists kind text not null default 'application';
alter table public.notifications add column if not exists related_id uuid;
alter table public.notifications add column if not exists href text;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('application', 'message', 'project', 'system'));

create table if not exists public.project_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project_ideas(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '',
  due_date date,
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'completed', 'blocked')),
  position integer not null default 0,
  created_by uuid not null references public.profiles(id) on delete restrict,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.fundraising_pledges (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project_ideas(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete restrict,
  sponsor_id uuid references public.profiles(id) on delete set null,
  donor_name text not null check (char_length(donor_name) between 1 and 160),
  donor_email text not null default '',
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pledged' check (status in ('pledged', 'confirmed', 'received', 'cancelled')),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.fundraising_pledges add column if not exists sponsor_id uuid references public.profiles(id) on delete set null;

create table if not exists public.sponsor_opportunities (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 180),
  organization text not null check (char_length(organization) between 1 and 160),
  country text not null check (char_length(country) between 1 and 100),
  category text not null check (char_length(category) between 1 and 80),
  opportunity_type text not null check (opportunity_type in ('Grant', 'Partnership', 'Fellowship', 'Award', 'Emergency support', 'Other')),
  budget_range text not null default '',
  deadline date,
  description text not null check (char_length(description) between 20 and 4000),
  status text not null default 'pending_review' check (status in ('pending_review', 'published', 'rejected', 'closed')),
  admin_note text not null default '',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sponsor_opportunity_applications (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.sponsor_opportunities(id) on delete cascade,
  applicant_id uuid not null references public.profiles(id) on delete cascade,
  applicant_name text not null check (char_length(applicant_name) between 1 and 160),
  applicant_country text not null default '',
  message text not null default '' check (char_length(message) <= 2000),
  status text not null default 'received' check (status in ('received', 'reviewing', 'shortlisted', 'declined', 'awarded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (opportunity_id, applicant_id)
);

create table if not exists public.sponsor_project_assignments (
  sponsor_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid not null references public.project_ideas(id) on delete cascade,
  assigned_by uuid not null references public.profiles(id) on delete restrict,
  admin_note text not null default '',
  created_at timestamptz not null default now(),
  primary key (sponsor_id, project_id)
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('project', 'direct')),
  project_id uuid references public.project_ideas(id) on delete cascade,
  counterparty_id uuid references public.profiles(id) on delete cascade,
  subject text not null default '',
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (type = 'project' and project_id is not null and counterparty_id is null)
    or (type = 'direct' and project_id is null and counterparty_id is not null)
  )
);

alter table public.conversations add column if not exists counterparty_id uuid references public.profiles(id) on delete cascade;
alter table public.conversations drop constraint if exists conversations_check;
alter table public.conversations add constraint conversations_check
  check (
    (type = 'project' and project_id is not null and counterparty_id is null)
    or (type = 'direct' and project_id is null and counterparty_id is not null)
  );

create unique index if not exists conversations_project_creator_unique
  on public.conversations (project_id, created_by) where type = 'project';
create unique index if not exists conversations_direct_pair_unique
  on public.conversations (created_by, counterparty_id) where type = 'direct';

create table if not exists public.conversation_participants (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete restrict,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);

create table if not exists public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-avatars',
  'profile-avatars',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create index if not exists records_type_category_idx on public.records (record_type, primary_category);
create index if not exists records_deadline_idx on public.records (next_deadline) where next_deadline is not null;
create index if not exists records_status_idx on public.records (status);
create index if not exists project_ideas_owner_created_idx on public.project_ideas (created_by, created_at desc);
create index if not exists project_ideas_country_sector_idx on public.project_ideas (country, sector);
create unique index if not exists project_ideas_source_key_unique_idx
  on public.project_ideas (source_key);
create index if not exists campaign_ads_live_idx on public.campaign_ads (is_published, starts_at, ends_at);
create index if not exists project_applications_project_created_idx
  on public.project_applications (project_id, created_at desc);
create index if not exists project_applications_applicant_created_idx
  on public.project_applications (applicant_id, created_at desc);
create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);
create index if not exists project_milestones_project_position_idx
  on public.project_milestones (project_id, position, due_date);
create index if not exists fundraising_pledges_project_status_idx
  on public.fundraising_pledges (project_id, status, created_at desc);
create index if not exists fundraising_pledges_sponsor_idx
  on public.fundraising_pledges (sponsor_id, created_at desc) where sponsor_id is not null;
create index if not exists sponsor_opportunities_owner_status_idx
  on public.sponsor_opportunities (sponsor_id, status, created_at desc);
create index if not exists sponsor_opportunities_public_deadline_idx
  on public.sponsor_opportunities (deadline) where status = 'published';
create index if not exists sponsor_opportunity_applications_opportunity_idx
  on public.sponsor_opportunity_applications (opportunity_id, created_at desc);
create index if not exists sponsor_project_assignments_project_idx
  on public.sponsor_project_assignments (project_id);
create index if not exists conversation_participants_user_idx
  on public.conversation_participants (user_id, conversation_id);
create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at desc);
create index if not exists saved_searches_user_updated_idx
  on public.saved_searches (user_id, updated_at desc);
create index if not exists audit_logs_created_idx
  on public.audit_logs (created_at desc);

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array[
      'campaign_ads', 'records', 'funding_database_references', 'funding_database_sources',
      'project_ideas', 'project_applications', 'notifications',
      'project_milestones', 'fundraising_pledges', 'sponsor_opportunities',
      'sponsor_opportunity_applications', 'sponsor_project_assignments', 'conversations',
      'conversation_participants', 'messages'
    ]
    loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', table_name);
      end if;
    end loop;
  end if;
end;
$$;

create or replace function public.current_profile_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = (select auth.uid()) and is_active
$$;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_profile_role() = 'admin', false)
$$;

create or replace function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_active
  )
$$;

create or replace function public.is_active_sponsor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_profile_role() = 'sponsor', false)
$$;

create or replace function public.is_conversation_participant(target_conversation uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.conversation_participants cp
    join public.profiles p on p.id = cp.user_id
    where cp.conversation_id = target_conversation
      and cp.user_id = (select auth.uid())
      and p.is_active
  )
$$;

create or replace function public.capture_audit_log()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  before_row jsonb := '{}'::jsonb;
  after_row jsonb := '{}'::jsonb;
  changed_fields jsonb := '[]'::jsonb;
  entity_key text;
  actor uuid;
begin
  if tg_op <> 'INSERT' then before_row := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then after_row := to_jsonb(new); end if;

  select coalesce(jsonb_agg(key), '[]'::jsonb)
    into changed_fields
    from jsonb_object_keys(before_row || after_row) as fields(key)
    where key not in ('body', 'note', 'donor_email', 'email', 'full_name')
      and before_row -> key is distinct from after_row -> key;

  entity_key := coalesce(
    after_row ->> 'id', before_row ->> 'id',
    after_row ->> 'project_id', before_row ->> 'project_id',
    after_row ->> 'conversation_id', before_row ->> 'conversation_id'
  );
  actor := coalesce(
    auth.uid(),
    nullif(coalesce(after_row ->> 'created_by', after_row ->> 'updated_by', after_row ->> 'user_id', after_row ->> 'sender_id'), '')::uuid,
    nullif(coalesce(before_row ->> 'created_by', before_row ->> 'updated_by', before_row ->> 'user_id', before_row ->> 'sender_id'), '')::uuid
  );

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    actor,
    lower(tg_op),
    tg_table_name,
    entity_key,
    jsonb_build_object('changed_fields', changed_fields)
  );
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.notify_conversation_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  thread_title text;
begin
  select case
    when c.type = 'project' then coalesce(p.title, 'Project conversation')
    else coalesce(nullif(c.subject, ''), 'Private conversation')
  end
  into thread_title
  from public.conversations c
  left join public.project_ideas p on p.id = c.project_id
  where c.id = new.conversation_id;

  insert into public.notifications (user_id, kind, related_id, href, title, message)
  select cp.user_id, 'message', new.conversation_id,
    '/messages?conversation_id=' || new.conversation_id::text,
    'New message: ' || coalesce(thread_title, 'Conversation'),
    left(new.body, 180)
  from public.conversation_participants cp
  join public.profiles p on p.id = cp.user_id and p.is_active
    and coalesce(p.notification_preferences ->> 'in_app', 'true') <> 'false'
  where cp.conversation_id = new.conversation_id
    and cp.user_id <> new.sender_id;
  return new;
end;
$$;

create or replace function public.touch_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.conversations set updated_at = new.created_at where id = new.conversation_id;
  return new;
end;
$$;

create or replace function public.notify_pledge_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  project_title text;
begin
  select title into project_title from public.project_ideas where id = new.project_id;
  if tg_op = 'INSERT' then
    if not public.is_platform_admin() then
      insert into public.notifications (user_id, kind, related_id, href, title, message)
      select p.id, 'system', new.id, '/fundraising',
        'New project pledge',
        new.currency || ' ' || new.amount::text || ' was recorded for ' || coalesce(project_title, 'a project') || '.'
      from public.profiles p
      where p.role = 'admin' and p.is_active
        and p.id <> new.created_by
        and coalesce(p.notification_preferences ->> 'in_app', 'true') <> 'false';
    end if;
    insert into public.notifications (user_id, kind, related_id, href, title, message)
    select owner.id, 'system', new.id, '/fundraising',
      'New project pledge',
      case when new.sponsor_id is not null then 'A sponsor recorded '
        else 'A pledge of ' end
        || new.currency || ' ' || new.amount::text || ' for your project '
        || coalesce(project.title, 'a project') || '.'
    from public.project_ideas project
    join public.profiles owner on owner.id = project.created_by
    where project.id = new.project_id
      and owner.role = 'member'
      and owner.is_active
      and owner.id <> new.created_by
      and coalesce(owner.notification_preferences ->> 'in_app', 'true') <> 'false';
  elsif tg_op = 'UPDATE' and old.status is distinct from new.status
    and coalesce(auth.uid(), new.created_by) <> new.created_by then
    insert into public.notifications (user_id, kind, related_id, href, title, message)
    select p.id, 'system', new.id, '/fundraising',
      'Pledge status updated',
      'Your ' || new.currency || ' ' || new.amount::text || ' pledge for '
        || coalesce(project_title, 'a project') || ' is now ' || new.status || '.'
    from public.profiles p
    where p.id = new.created_by
      and coalesce(p.notification_preferences ->> 'in_app', 'true') <> 'false';
  end if;
  return new;
end;
$$;

create or replace function public.guard_project_publication()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_published and not public.is_platform_admin() then
    raise exception 'Only administrators can publish projects.';
  end if;
  return new;
end;
$$;

create or replace function public.set_sponsor_opportunity_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select organization
  into new.organization
  from public.profiles
  where id = new.sponsor_id and role = 'sponsor' and is_active;
  if new.organization is null then
    raise exception 'An active sponsor organization is required.';
  end if;
  if tg_op = 'INSERT' then
    new.status := 'pending_review';
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists set_sponsor_opportunity_owner on public.sponsor_opportunities;
create trigger set_sponsor_opportunity_owner
  before insert or update of sponsor_id, organization on public.sponsor_opportunities
  for each row execute procedure public.set_sponsor_opportunity_owner();

create or replace function public.set_sponsor_opportunity_applicant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select coalesce(nullif(full_name, ''), email), coalesce(country, '')
  into new.applicant_name, new.applicant_country
  from public.profiles
  where id = new.applicant_id and role = 'member' and is_active;
  if new.applicant_name is null then
    raise exception 'An active member account is required to apply.';
  end if;
  new.status := 'received';
  return new;
end;
$$;

drop trigger if exists set_sponsor_opportunity_applicant on public.sponsor_opportunity_applications;
create trigger set_sponsor_opportunity_applicant
  before insert on public.sponsor_opportunity_applications
  for each row execute procedure public.set_sponsor_opportunity_applicant();

drop trigger if exists guard_project_publication on public.project_ideas;
drop trigger if exists guard_project_publication_insert on public.project_ideas;
drop trigger if exists guard_project_publication_update on public.project_ideas;
create trigger guard_project_publication_insert
  before insert on public.project_ideas
  for each row execute procedure public.guard_project_publication();
create trigger guard_project_publication_update
  before update of is_published on public.project_ideas
  for each row execute procedure public.guard_project_publication();

create or replace function public.notify_project_application_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  project_title text;
  applicant_name text;
begin
  select title into project_title from public.project_ideas where id = new.project_id;
  if tg_op = 'INSERT' then
    select full_name into applicant_name from public.profiles where id = new.applicant_id;
    insert into public.notifications (user_id, project_application_id, title, message)
    select p.id, new.id, 'New project application',
      coalesce(nullif(applicant_name, ''), 'A member') || ' applied to ' || coalesce(project_title, 'a project') || '.'
    from public.profiles p
    where p.role = 'admin' and p.is_active
      and coalesce(p.notification_preferences ->> 'in_app', 'true') <> 'false';
  elsif old.status is distinct from new.status
    or old.process_status is distinct from new.process_status then
    insert into public.notifications (user_id, project_application_id, title, message)
    select p.id, new.id, 'Application status updated',
      'Your application for ' || coalesce(project_title, 'a project')
        || ' is ' || replace(new.status, '_', ' ')
        || ' · process: ' || replace(new.process_status, '_', ' ') || '.'
    from public.profiles p
    where p.id = new.applicant_id
      and coalesce(p.notification_preferences ->> 'in_app', 'true') <> 'false';
  end if;
  return new;
end;
$$;

drop trigger if exists notify_project_application_changes on public.project_applications;
drop trigger if exists notify_project_application_insert on public.project_applications;
drop trigger if exists notify_project_application_update on public.project_applications;
create trigger notify_project_application_insert
  after insert on public.project_applications
  for each row execute procedure public.notify_project_application_changes();
create trigger notify_project_application_update
  after update of status, process_status on public.project_applications
  for each row execute procedure public.notify_project_application_changes();

drop trigger if exists audit_project_ideas on public.project_ideas;
create trigger audit_project_ideas after insert or update or delete on public.project_ideas
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_records on public.records;
create trigger audit_records after insert or update or delete on public.records
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_conversations on public.conversations;
create trigger audit_conversations after insert or update or delete on public.conversations
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_project_milestones on public.project_milestones;
create trigger audit_project_milestones after insert or update or delete on public.project_milestones
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_fundraising_pledges on public.fundraising_pledges;
create trigger audit_fundraising_pledges after insert or update or delete on public.fundraising_pledges
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_sponsor_opportunities on public.sponsor_opportunities;
create trigger audit_sponsor_opportunities after insert or update or delete on public.sponsor_opportunities
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_sponsor_opportunity_applications on public.sponsor_opportunity_applications;
create trigger audit_sponsor_opportunity_applications after insert or update or delete on public.sponsor_opportunity_applications
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_sponsor_project_assignments on public.sponsor_project_assignments;
create trigger audit_sponsor_project_assignments after insert or update or delete on public.sponsor_project_assignments
  for each row execute procedure public.capture_audit_log();
drop trigger if exists notify_pledge_changes on public.fundraising_pledges;
create trigger notify_pledge_changes after insert or update of status on public.fundraising_pledges
  for each row execute procedure public.notify_pledge_changes();
drop trigger if exists audit_project_applications on public.project_applications;
create trigger audit_project_applications after insert or update or delete on public.project_applications
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_campaign_ads on public.campaign_ads;
create trigger audit_campaign_ads after insert or update or delete on public.campaign_ads
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_messages on public.messages;
create trigger audit_messages after insert on public.messages
  for each row execute procedure public.capture_audit_log();
drop trigger if exists audit_profiles on public.profiles;
create trigger audit_profiles after update on public.profiles
  for each row execute procedure public.capture_audit_log();

drop trigger if exists touch_conversation_after_message on public.messages;
create trigger touch_conversation_after_message after insert on public.messages
  for each row execute procedure public.touch_conversation_after_message();
drop trigger if exists notify_conversation_message on public.messages;
create trigger notify_conversation_message after insert on public.messages
  for each row execute procedure public.notify_conversation_message();

create or replace function public.create_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role, is_active, must_change_password)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case
      when coalesce(new.raw_app_meta_data ->> 'comboni_bootstrap_admin', 'false') = 'true' then 'admin'
      else 'member'
    end,
    new.invited_at is not null
      or coalesce(new.raw_app_meta_data ->> 'comboni_bootstrap_admin', 'false') = 'true'
      or coalesce(new.raw_app_meta_data ->> 'comboni_admin_created_member', 'false') = 'true',
    coalesce(new.raw_app_meta_data ->> 'comboni_admin_created_member', 'false') = 'true'
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = case
          when public.profiles.full_name = '' then excluded.full_name
          else public.profiles.full_name
        end;
  return new;
end;
$$;

-- Earlier versions commonly used this generic trigger name. Leaving it in
-- place alongside this one means both functions run for every Auth user; a
-- failure in the stale function makes Auth return a generic 500.
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_created_profile on auth.users;
drop trigger if exists on_auth_user_created_comboni on auth.users;
create trigger on_auth_user_created_comboni
  after insert on auth.users
  for each row execute procedure public.create_user_profile();

alter table public.profiles enable row level security;
alter table public.records enable row level security;
alter table public.project_ideas enable row level security;
alter table public.project_donors enable row level security;
alter table public.favourites enable row level security;
alter table public.private_notes enable row level security;
alter table public.campaign_ads enable row level security;
alter table public.project_applications enable row level security;
alter table public.notifications enable row level security;
alter table public.project_milestones enable row level security;
alter table public.fundraising_pledges enable row level security;
alter table public.sponsor_opportunities enable row level security;
alter table public.sponsor_opportunity_applications enable row level security;
alter table public.sponsor_project_assignments enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;
alter table public.saved_searches enable row level security;
alter table public.audit_logs enable row level security;
alter table public.funding_database_references enable row level security;
alter table public.funding_database_sources enable row level security;
alter table public.schema_migrations enable row level security;

drop policy if exists "Active members upload their own profile avatars" on storage.objects;
create policy "Active members upload their own profile avatars"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.is_active_member()
  );
drop policy if exists "Active members delete their own profile avatars" on storage.objects;
create policy "Active members delete their own profile avatars"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.is_active_member()
  );

drop policy if exists "Active members can view profiles" on public.profiles;
create policy "Active members can view profiles"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_platform_admin());
drop policy if exists "Users can update their own basic profile" on public.profiles;
drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()) and public.is_active_member())
  with check (id = (select auth.uid()) and public.is_active_member());
drop policy if exists "Members can read funding records" on public.records;
create policy "Members can read funding records"
  on public.records for select to authenticated
  using (public.current_profile_role() = 'member');
drop policy if exists "Admins manage funding records" on public.records;
create policy "Admins manage funding records"
  on public.records for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());
drop policy if exists "Admins manage funding database references" on public.funding_database_references;
create policy "Admins manage funding database references"
  on public.funding_database_references for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());
drop policy if exists "Admins manage funding database sources" on public.funding_database_sources;
create policy "Admins manage funding database sources"
  on public.funding_database_sources for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Members see their projects and admins see all" on public.project_ideas;
drop policy if exists "Members and assigned sponsors view projects" on public.project_ideas;
drop policy if exists "Members and sponsors view published projects" on public.project_ideas;
create policy "Members and sponsors view published projects"
  on public.project_ideas for select to authenticated
  using (
    public.is_platform_admin()
    or (
      public.current_profile_role() = 'member'
      and (created_by = (select auth.uid()) or is_published)
    )
    or (
      public.is_active_sponsor()
      and (
        is_published
        or exists (
          select 1 from public.sponsor_project_assignments spa
          where spa.project_id = id and spa.sponsor_id = (select auth.uid())
        )
      )
    )
  );
drop policy if exists "Members create their own projects" on public.project_ideas;
drop policy if exists "Members and admins create project ideas" on public.project_ideas;
create policy "Members and admins create project ideas"
  on public.project_ideas for insert to authenticated
  with check (
    public.is_platform_admin()
    or (
      created_by = (select auth.uid())
      and public.current_profile_role() = 'member'
      and not is_published
    )
  );
drop policy if exists "Members edit their projects and admins edit all" on public.project_ideas;
create policy "Members edit their projects and admins edit all"
  on public.project_ideas for update to authenticated
  using (
    public.is_platform_admin()
    or (created_by = (select auth.uid()) and public.current_profile_role() = 'member')
  )
  with check (
    public.is_platform_admin()
    or (created_by = (select auth.uid()) and public.current_profile_role() = 'member')
  );
drop policy if exists "Members delete their projects and admins delete all" on public.project_ideas;
create policy "Members delete their projects and admins delete all"
  on public.project_ideas for delete to authenticated
  using (
    public.is_platform_admin()
    or (created_by = (select auth.uid()) and public.current_profile_role() = 'member')
  );

drop policy if exists "Project owners and admins manage project donors" on public.project_donors;
create policy "Project owners and admins manage project donors"
  on public.project_donors for all to authenticated
  using (
    public.is_platform_admin()
    or (
      public.is_active_member()
      and exists (
      select 1 from public.project_ideas p
      where p.id = project_id and p.created_by = (select auth.uid())
      )
    )
  )
  with check (
    public.is_platform_admin()
    or (
      public.is_active_member()
      and exists (
        select 1 from public.project_ideas p
        where p.id = project_id and p.created_by = (select auth.uid())
      )
    )
  );

drop policy if exists "Members manage their own favourites" on public.favourites;
create policy "Members manage their own favourites"
  on public.favourites for all to authenticated
  using (user_id = (select auth.uid()) and public.is_active_member())
  with check (user_id = (select auth.uid()) and public.is_active_member());
drop policy if exists "Members manage their own private notes" on public.private_notes;
create policy "Members manage their own private notes"
  on public.private_notes for all to authenticated
  using (user_id = (select auth.uid()) and public.is_active_member())
  with check (user_id = (select auth.uid()) and public.is_active_member());

drop policy if exists "Active members view live campaign ads" on public.campaign_ads;
create policy "Active members view live campaign ads"
  on public.campaign_ads for select to authenticated
  using (
    public.is_active_member()
    and is_published
    and starts_at <= now()
    and (ends_at is null or ends_at > now())
  );
drop policy if exists "Admins manage campaign ads" on public.campaign_ads;
create policy "Admins manage campaign ads"
  on public.campaign_ads for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Applicants and admins view project applications" on public.project_applications;
create policy "Applicants and admins view project applications"
  on public.project_applications for select to authenticated
  using (public.is_platform_admin() or (applicant_id = (select auth.uid()) and public.current_profile_role() = 'member'));
drop policy if exists "Members apply to published projects" on public.project_applications;
create policy "Members apply to published projects"
  on public.project_applications for insert to authenticated
  with check (
    applicant_id = (select auth.uid())
    and status = 'pending'
    and process_status = 'received'
    and public.current_profile_role() = 'member'
    and public.is_active_member()
    and exists (
      select 1 from public.project_ideas p
      where p.id = project_id
        and p.is_published
        and p.created_by <> (select auth.uid())
    )
  );
drop policy if exists "Admins update project applications" on public.project_applications;
create policy "Admins update project applications"
  on public.project_applications for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Users view their own notifications" on public.notifications;
create policy "Users view their own notifications"
  on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and public.is_active_member());
drop policy if exists "Users mark their own notifications read" on public.notifications;
create policy "Users mark their own notifications read"
  on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and public.is_active_member())
  with check (user_id = (select auth.uid()) and public.is_active_member());

drop policy if exists "Members and sponsors view published funding opportunities" on public.sponsor_opportunities;
create policy "Members and sponsors view published funding opportunities"
  on public.sponsor_opportunities for select to authenticated
  using (
    public.is_platform_admin()
    or (status = 'published' and public.current_profile_role() in ('member', 'sponsor'))
    or (sponsor_id = (select auth.uid()) and public.is_active_sponsor())
  );
drop policy if exists "Sponsors submit their own opportunities" on public.sponsor_opportunities;
create policy "Sponsors submit their own opportunities"
  on public.sponsor_opportunities for insert to authenticated
  with check (
    sponsor_id = (select auth.uid())
    and public.is_active_sponsor()
    and status = 'pending_review'
    and reviewed_by is null
    and reviewed_at is null
  );
drop policy if exists "Sponsors edit opportunities awaiting review" on public.sponsor_opportunities;
create policy "Sponsors edit opportunities awaiting review"
  on public.sponsor_opportunities for update to authenticated
  using (
    sponsor_id = (select auth.uid())
    and public.is_active_sponsor()
    and status in ('pending_review', 'rejected')
  )
  with check (
    sponsor_id = (select auth.uid())
    and public.is_active_sponsor()
    and status in ('pending_review', 'rejected')
  );
drop policy if exists "Admins manage sponsor opportunities" on public.sponsor_opportunities;
create policy "Admins manage sponsor opportunities"
  on public.sponsor_opportunities for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Applicants and opportunity sponsors view applications" on public.sponsor_opportunity_applications;
create policy "Applicants and opportunity sponsors view applications"
  on public.sponsor_opportunity_applications for select to authenticated
  using (
    public.is_platform_admin()
    or (applicant_id = (select auth.uid()) and public.current_profile_role() = 'member')
    or (
      public.is_active_sponsor()
      and exists (
        select 1 from public.sponsor_opportunities so
        where so.id = opportunity_id and so.sponsor_id = (select auth.uid())
      )
    )
  );
drop policy if exists "Members apply to published sponsor opportunities" on public.sponsor_opportunity_applications;
create policy "Members apply to published sponsor opportunities"
  on public.sponsor_opportunity_applications for insert to authenticated
  with check (
    applicant_id = (select auth.uid())
    and public.current_profile_role() = 'member'
    and status = 'received'
    and exists (
      select 1 from public.sponsor_opportunities so
      where so.id = opportunity_id and so.status = 'published'
    )
  );
drop policy if exists "Sponsors review their opportunity applications" on public.sponsor_opportunity_applications;
create policy "Sponsors review their opportunity applications"
  on public.sponsor_opportunity_applications for update to authenticated
  using (
    public.is_active_sponsor()
    and exists (
      select 1 from public.sponsor_opportunities so
      where so.id = opportunity_id and so.sponsor_id = (select auth.uid())
    )
  )
  with check (
    public.is_active_sponsor()
    and exists (
      select 1 from public.sponsor_opportunities so
      where so.id = opportunity_id and so.sponsor_id = (select auth.uid())
    )
  );
drop policy if exists "Admins manage sponsor opportunity applications" on public.sponsor_opportunity_applications;
create policy "Admins manage sponsor opportunity applications"
  on public.sponsor_opportunity_applications for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Sponsors view their assigned projects" on public.sponsor_project_assignments;
create policy "Sponsors view their assigned projects"
  on public.sponsor_project_assignments for select to authenticated
  using (sponsor_id = (select auth.uid()) and public.is_active_sponsor());
drop policy if exists "Admins manage sponsor project assignments" on public.sponsor_project_assignments;
create policy "Admins manage sponsor project assignments"
  on public.sponsor_project_assignments for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Members and admins view project milestones" on public.project_milestones;
drop policy if exists "Members and assigned sponsors view project milestones" on public.project_milestones;
drop policy if exists "Members and sponsors view published project milestones" on public.project_milestones;
create policy "Members and sponsors view published project milestones"
  on public.project_milestones for select to authenticated
  using (
    public.is_platform_admin()
    or (
      public.current_profile_role() = 'member'
      and exists (
        select 1 from public.project_ideas p
        where p.id = project_id
          and (p.is_published or p.created_by = (select auth.uid()))
      )
    )
    or (
      public.is_active_sponsor()
      and (
        exists (
          select 1 from public.project_ideas p
          where p.id = project_milestones.project_id and p.is_published
        )
        or exists (
          select 1 from public.sponsor_project_assignments spa
          where spa.project_id = project_milestones.project_id and spa.sponsor_id = (select auth.uid())
        )
      )
    )
  );
drop policy if exists "Project owners and admins manage milestones" on public.project_milestones;
create policy "Project owners and admins manage milestones"
  on public.project_milestones for all to authenticated
  using (
    public.is_platform_admin()
    or (
      public.is_active_member()
      and exists (
      select 1 from public.project_ideas p
      where p.id = project_id and p.created_by = (select auth.uid())
      )
    )
  )
  with check (
    public.is_platform_admin()
    or (
      public.is_active_member()
      and exists (
        select 1 from public.project_ideas p
        where p.id = project_id and p.created_by = (select auth.uid())
      )
    )
  );

drop policy if exists "Pledgers and admins view pledges" on public.fundraising_pledges;
create policy "Pledgers and admins view pledges"
  on public.fundraising_pledges for select to authenticated
  using (
    public.is_platform_admin()
    or (created_by = (select auth.uid()) and public.current_profile_role() = 'member')
    or (sponsor_id = (select auth.uid()) and public.is_active_sponsor())
  );
drop policy if exists "Members record their own project pledges" on public.fundraising_pledges;
create policy "Members record their own project pledges"
  on public.fundraising_pledges for insert to authenticated
  with check (
    public.is_active_member()
    and (
      public.is_platform_admin()
      or (
        created_by = (select auth.uid())
        and sponsor_id is null
        and public.current_profile_role() = 'member'
        and status = 'pledged'
        and donor_email = (select email from public.profiles where id = (select auth.uid()))
        and exists (
          select 1 from public.project_ideas p
          where p.id = project_id and p.is_published
        )
      )
    )
  );
drop policy if exists "Assigned sponsors record their project pledges" on public.fundraising_pledges;
drop policy if exists "Sponsors record pledges for published or assigned projects" on public.fundraising_pledges;
create policy "Sponsors record pledges for published or assigned projects"
  on public.fundraising_pledges for insert to authenticated
  with check (
    sponsor_id = (select auth.uid())
    and created_by = (select auth.uid())
    and public.is_active_sponsor()
    and status = 'pledged'
    and donor_email = (select email from public.profiles where id = (select auth.uid()))
    and (
      exists (
        select 1 from public.project_ideas p
        where p.id = fundraising_pledges.project_id and p.is_published
      )
      or exists (
        select 1 from public.sponsor_project_assignments spa
        where spa.project_id = fundraising_pledges.project_id and spa.sponsor_id = (select auth.uid())
      )
    )
  );
drop policy if exists "Admins manage fundraising pledges" on public.fundraising_pledges;
create policy "Admins manage fundraising pledges"
  on public.fundraising_pledges for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "Participants view conversations" on public.conversations;
create policy "Participants view conversations"
  on public.conversations for select to authenticated
  using (public.is_conversation_participant(id));
drop policy if exists "Participants view conversation participants" on public.conversation_participants;
create policy "Participants view conversation participants"
  on public.conversation_participants for select to authenticated
  using (public.is_conversation_participant(conversation_id));
drop policy if exists "Participants update their own read position" on public.conversation_participants;
create policy "Participants update their own read position"
  on public.conversation_participants for update to authenticated
  using (user_id = (select auth.uid()) and public.is_conversation_participant(conversation_id))
  with check (user_id = (select auth.uid()) and public.is_conversation_participant(conversation_id));
drop policy if exists "Participants read messages" on public.messages;
create policy "Participants read messages"
  on public.messages for select to authenticated
  using (public.is_conversation_participant(conversation_id));
drop policy if exists "Participants send messages as themselves" on public.messages;
create policy "Participants send messages as themselves"
  on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and public.is_active_member()
    and public.is_conversation_participant(conversation_id)
  );

drop policy if exists "Users manage their own saved searches" on public.saved_searches;
create policy "Users manage their own saved searches"
  on public.saved_searches for all to authenticated
  using (user_id = (select auth.uid()) and public.is_active_member())
  with check (user_id = (select auth.uid()) and public.is_active_member());
drop policy if exists "Admins view audit history" on public.audit_logs;
create policy "Admins view audit history"
  on public.audit_logs for select to authenticated
  using (public.is_platform_admin());

revoke all on public.profiles from public, anon, authenticated;
revoke update (id, email, full_name, organization, country, role, is_active, created_at)
  on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, organization, country, timezone, notification_preferences) on public.profiles to authenticated;
grant select, insert, update, delete on public.records to authenticated;
grant select, insert, update, delete on public.funding_database_references to authenticated;
grant select, insert, update, delete on public.funding_database_sources to authenticated;
grant select, insert, update, delete on public.project_ideas to authenticated;
grant select, insert, update, delete on public.project_donors to authenticated;
grant select, insert, update, delete on public.favourites to authenticated;
grant select, insert, update, delete on public.private_notes to authenticated;
grant select, insert, update, delete on public.campaign_ads to authenticated;
revoke all on public.project_applications from public, anon, authenticated;
grant select on public.project_applications to authenticated;
grant insert (project_id, applicant_id, message) on public.project_applications to authenticated;
grant update (status, process_status, updated_at) on public.project_applications to authenticated;
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;
revoke all on public.project_milestones, public.fundraising_pledges, public.conversations,
  public.conversation_participants, public.messages, public.saved_searches, public.audit_logs,
  public.schema_migrations from public, anon, authenticated;
grant select, insert, update, delete on public.project_milestones to authenticated;
grant select, insert, update, delete on public.fundraising_pledges to authenticated;
revoke all on public.sponsor_opportunities, public.sponsor_opportunity_applications,
  public.sponsor_project_assignments from public, anon, authenticated;
grant select on public.sponsor_opportunities to authenticated;
grant insert (sponsor_id, title, organization, country, category, opportunity_type, budget_range, deadline, description)
  on public.sponsor_opportunities to authenticated;
grant update (title, organization, country, category, opportunity_type, budget_range, deadline, description, status, updated_at)
  on public.sponsor_opportunities to authenticated;
grant select on public.sponsor_opportunity_applications to authenticated;
grant insert (opportunity_id, applicant_id, applicant_name, applicant_country, message)
  on public.sponsor_opportunity_applications to authenticated;
grant update (status, updated_at) on public.sponsor_opportunity_applications to authenticated;
grant select, insert, delete on public.sponsor_project_assignments to authenticated;
grant select on public.conversations to authenticated;
grant select, update (last_read_at) on public.conversation_participants to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert, update, delete on public.saved_searches to authenticated;
grant select on public.audit_logs to authenticated;

revoke all on function public.current_profile_role() from public, anon;
revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.is_active_member() from public, anon;
revoke all on function public.is_active_sponsor() from public, anon;
revoke all on function public.is_conversation_participant(uuid) from public, anon;
revoke all on function public.guard_project_publication() from public, anon, authenticated;
revoke all on function public.set_sponsor_opportunity_owner() from public, anon, authenticated;
revoke all on function public.set_sponsor_opportunity_applicant() from public, anon, authenticated;
revoke all on function public.notify_project_application_changes() from public, anon, authenticated;
revoke all on function public.capture_audit_log() from public, anon, authenticated;
revoke all on function public.notify_conversation_message() from public, anon, authenticated;
revoke all on function public.touch_conversation_after_message() from public, anon, authenticated;
revoke all on function public.notify_pledge_changes() from public, anon, authenticated;
grant execute on function public.current_profile_role() to authenticated;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.is_active_member() to authenticated;
grant execute on function public.is_active_sponsor() to authenticated;
grant execute on function public.is_conversation_participant(uuid) to authenticated;

do $$
begin
  if to_regclass('public.opportunities') is not null then
    execute 'drop policy if exists "Published opportunities are public" on public.opportunities';
    execute 'revoke select on public.opportunities from anon';
  end if;
end;
$$;
-- Bootstrap the initial administrator with `npm run create-admin` after applying this schema.
insert into public.schema_migrations (version)
values ('20261201_platform_features'), ('20261201_profile_avatars'), ('20261201_sponsor_portal')
on conflict (version) do nothing;
notify pgrst, 'reload schema';
