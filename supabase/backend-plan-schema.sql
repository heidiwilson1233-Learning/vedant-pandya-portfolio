-- Unschool AI Admin & Backend plan (2027-01-02) — idempotent extension.
-- Run ONCE in Supabase SQL Editor for project zymfihrlmhdunoynqkmr.
-- Safe to re-run: creates only if missing, seeds with ON CONFLICT DO NOTHING,
-- never deletes existing registrations/sessions. All tables: RLS on, no
-- public policies; only the Vercel server API (secret key) can access them.
-- Migration: every legacy workshop_sessions row becomes a one-meeting batch;
-- unscheduled waitlists stay unassigned; test@example.com marked test=true.

create extension if not exists pgcrypto;

-- ---------- catalogue ----------
create table if not exists public.workshop_offerings (
  id text primary key, slug text not null, kind text not null default 'course',
  title text not null, level text, topic text, hours numeric,
  fee_minor integer, currency text, fee_state text not null default 'announced_later'
    check (fee_state in ('free','fixed','announced_later')),
  enrolment_mode text not null default 'waitlist'
    check (enrolment_mode in ('request','waitlist','enquiry','closed')),
  visibility text not null default 'draft'
    check (visibility in ('public','unlisted','draft')),
  description text, display_order integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.workshop_offering_aliases (
  alias text primary key, offering_id text not null references public.workshop_offerings(id),
  created_at timestamptz not null default now()
);
create table if not exists public.workshop_offering_revisions (
  id uuid primary key default gen_random_uuid(),
  offering_id text not null, snapshot jsonb not null, state text not null default 'draft',
  created_by text, created_at timestamptz not null default now()
);
create table if not exists public.workshop_instructors (
  id text primary key, name text not null, bio text, email text,
  active boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.workshop_modules (
  id uuid primary key default gen_random_uuid(),
  offering_id text not null references public.workshop_offerings(id),
  title text not null, position integer not null default 0, objectives text,
  created_at timestamptz not null default now()
);

-- ---------- batches & sessions (capacity once, on the batch) ----------
create table if not exists public.workshop_batches (
  id text primary key,
  offering_id text not null references public.workshop_offerings(id),
  name text not null, capacity integer check (capacity is null or capacity >= 1),
  booking_deadline timestamptz, instructor_id text,
  join_url text, delivery_method text,
  fee_override_minor integer, currency text default 'INR',
  time_zone text not null default 'Asia/Kolkata',
  state text not null default 'draft' check (state in ('draft','published','closed','cancelled')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.workshop_sessions add column if not exists batch_id text references public.workshop_batches(id);
alter table public.workshop_sessions add column if not exists offering_id text;
alter table public.workshop_sessions add column if not exists join_url text;
alter table public.workshop_sessions add column if not exists host text;
alter table public.workshop_sessions drop constraint if exists workshop_sessions_state_check;
alter table public.workshop_sessions add constraint workshop_sessions_state_check
  check (state in ('draft','published','closed','cancelled','rescheduled'));

-- ---------- learners & registrations ----------
create table if not exists public.workshop_learners (
  id uuid primary key default gen_random_uuid(),
  email text not null unique, full_name text, country text, time_zone text,
  created_at timestamptz not null default now()
);
alter table public.workshop_registrations add column if not exists offering_id text;
alter table public.workshop_registrations add column if not exists batch_id text references public.workshop_batches(id);
alter table public.workshop_registrations add column if not exists learner_id uuid references public.workshop_learners(id);
alter table public.workshop_registrations add column if not exists reference text;
alter table public.workshop_registrations add column if not exists retry_key text;
alter table public.workshop_registrations add column if not exists fee_minor integer;
alter table public.workshop_registrations add column if not exists currency text;
alter table public.workshop_registrations add column if not exists fee_state text;
alter table public.workshop_registrations add column if not exists consent_version text default 'v1';
alter table public.workshop_registrations add column if not exists test boolean not null default false;
alter table public.workshop_registrations add column if not exists archived boolean not null default false;
alter table public.workshop_registrations add column if not exists owner text;
alter table public.workshop_registrations add column if not exists notes text;
alter table public.workshop_registrations add column if not exists last_contact_at timestamptz;
alter table public.workshop_registrations add column if not exists version integer not null default 1;
alter table public.workshop_registrations add column if not exists updated_at timestamptz not null default now();

create table if not exists public.workshop_status_events (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.workshop_registrations(id),
  from_status text, to_status text not null, actor text, reason text,
  created_at timestamptz not null default now()
);
create table if not exists public.workshop_invitations (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.workshop_registrations(id),
  batch_id text not null references public.workshop_batches(id),
  token_hash text not null unique, expires_at timestamptz not null,
  decision text check (decision in ('accepted','declined')),
  responded_at timestamptz, sent_by text,
  created_at timestamptz not null default now()
);
create table if not exists public.workshop_attendance (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.workshop_registrations(id),
  session_id text not null references public.workshop_sessions(id),
  mark text not null check (mark in ('present','absent','excused')),
  reason text, marked_by text, created_at timestamptz not null default now(),
  unique (registration_id, session_id)
);
create table if not exists public.workshop_feedback (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid references public.workshop_registrations(id),
  session_id text, rating integer check (rating between 1 and 5),
  comments text, testimonial_permission boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------- library ----------
create table if not exists public.workshop_books (
  slug text primary key, title text not null, author text, topic text, level text,
  description text, pages integer,
  availability text not null default 'coming_soon' check (availability in ('coming_soon','available','unavailable')),
  buy_url text, visibility text not null default 'public',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.workshop_book_samples (
  id uuid primary key default gen_random_uuid(),
  book_slug text not null references public.workshop_books(slug),
  position integer not null default 0, title text, body text,
  published boolean not null default false, created_at timestamptz not null default now()
);
create table if not exists public.workshop_book_subscriptions (
  id uuid primary key default gen_random_uuid(),
  book_slug text not null, email text not null,
  consent_version text default 'v1', source text, withdrawn_at timestamptz,
  created_at timestamptz not null default now(), unique (book_slug, email)
);

-- ---------- website content / exercises / media ----------
create table if not exists public.workshop_content (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('page','exercise','faq','book')),
  slug text not null, title text, body text, meta jsonb,
  state text not null default 'draft' check (state in ('draft','published')),
  revision integer not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (type, slug)
);
create table if not exists public.workshop_content_revisions (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.workshop_content(id),
  snapshot jsonb not null, state text not null default 'draft',
  created_by text, created_at timestamptz not null default now()
);
create table if not exists public.workshop_media (
  id uuid primary key default gen_random_uuid(),
  name text not null, url text not null, alt_text text, restricted boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------- staff, audit, email outbox, templates, certificates ----------
create table if not exists public.workshop_staff_roles (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  role text not null check (role in ('owner','operations','instructor','editor','analyst')),
  password_hash text, active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.workshop_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor text, action text not null, entity text, entity_id text, detail jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.workshop_templates (
  key text primary key, subject text not null, body_text text not null,
  active boolean not null default true, updated_at timestamptz not null default now()
);
create table if not exists public.workshop_outbox (
  id uuid primary key default gen_random_uuid(),
  unique_key text not null unique, template_key text,
  to_email text not null, subject text not null, body_text text not null,
  registration_id uuid references public.workshop_registrations(id),
  status text not null default 'queued'
    check (status in ('queued','no_sender','sending','sent','delivered','bounced','failed','suppressed')),
  provider text, provider_message_id text, attempts integer not null default 0,
  last_error text, sent_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.workshop_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null, provider_event_id text not null, event_type text, payload jsonb,
  created_at timestamptz not null default now(), unique (provider, provider_event_id)
);
create table if not exists public.workshop_certificates (
  id uuid primary key default gen_random_uuid(),
  certificate_number text not null unique, verification_code text not null unique,
  registration_id uuid references public.workshop_registrations(id),
  learner_name text not null, learner_email text,
  offering_id text, offering_title text not null, level text, hours numeric,
  status text not null default 'issued' check (status in ('issued','revoked')),
  issued_by text, issued_at timestamptz not null default now(),
  revoked_at timestamptz, revoke_reason text
);
create table if not exists public.workshop_privacy_cases (
  id uuid primary key default gen_random_uuid(),
  email text not null, request_type text not null, detail text,
  outcome text, created_at timestamptz not null default now(), resolved_at timestamptz
);

-- ---------- seed: 38 offerings from workshop/audit/catalog.json ----------
insert into public.workshop_offerings
  (id, slug, kind, title, level, hours, fee_minor, currency, fee_state, enrolment_mode, visibility, display_order)
values
('advanced-excel-office-automation','advanced-excel-office-automation','course','Advanced Excel & Office Automation',null,18,299900,'INR','fixed','waitlist','public',0),
('ai-agents-workflow-automation','ai-agents-workflow-automation','course','AI Agents & Workflow Automation',null,24,799900,'INR','fixed','waitlist','public',1),
('ai-business-automation-program','ai-business-automation-program','premium','AI & Business Automation Program',null,40,1199900,'INR','fixed','waitlist','public',2),
('build-and-deploy','build-and-deploy','course','Build and deploy an app with me',null,null,null,null,'announced_later','waitlist','public',3),
('business-analysis-process-improvement','business-analysis-process-improvement','course','Business Analysis & Process Improvement',null,15,599900,'INR','fixed','waitlist','public',4),
('business-analyst-consultant-program','business-analyst-consultant-program','premium','Business Analyst & Consultant Program',null,50,1299900,'INR','fixed','waitlist','public',5),
('business-research-market-intelligence','business-research-market-intelligence','course','Business Research & Market Intelligence',null,15,499900,'INR','fixed','waitlist','public',6),
('corporate-communication-presentations','corporate-communication-presentations','course','Corporate Communication & Presentations',null,12,299900,'INR','fixed','waitlist','public',7),
('corporate-excellence-program','corporate-excellence-program','premium','Corporate Excellence Program',null,30,699900,'INR','fixed','waitlist','public',8),
('crm-erp-business-operations-specialist-program','crm-erp-business-operations-specialist-program','premium','CRM, ERP & Business Operations Specialist Program',null,75,1699900,'INR','fixed','waitlist','public',9),
('customer-insights','customer-insights','course','Customer insights and VOC',null,null,null,null,'announced_later','waitlist','public',10),
('data-analyst-program','data-analyst-program','premium','Data Analyst Program',null,60,1299900,'INR','fixed','waitlist','public',11),
('data-analytics-business-intelligence','data-analytics-business-intelligence','course','Data Analytics & Business Intelligence',null,32,799900,'INR','fixed','waitlist','public',12),
('digital-business-entrepreneurship-program','digital-business-entrepreneurship-program','premium','Digital Business & Entrepreneurship Program',null,60,1499900,'INR','fixed','waitlist','public',13),
('digital-marketing-growth-analytics','digital-marketing-growth-analytics','course','Digital Marketing & Growth Analytics',null,21,699900,'INR','fixed','waitlist','public',14),
('enterprise-automation-specialist-program','enterprise-automation-specialist-program','premium','Enterprise Automation Specialist Program',null,90,1999900,'INR','fixed','waitlist','public',15),
('erp-business-management-fundamentals','erp-business-management-fundamentals','course','ERP & Business Management Fundamentals',null,30,799900,'INR','fixed','waitlist','public',16),
('excel-reporting','excel-reporting','course','Excel from scratch to automation',null,null,null,null,'announced_later','waitlist','public',17),
('financial-analysis-business-accounting','financial-analysis-business-accounting','course','Financial Analysis & Business Accounting',null,18,599900,'INR','fixed','waitlist','public',18),
('jira-for-cx','jira-for-cx','course','Jira for customer experience teams',null,null,null,null,'announced_later','waitlist','public',19),
('microsoft-power-platform-business-automation','microsoft-power-platform-business-automation','course','Microsoft Power Platform & Business Automation',null,30,799900,'INR','fixed','waitlist','public',20),
('no-code-website-app-development','no-code-website-app-development','course','No-Code Website & App Development',null,21,799900,'INR','fixed','waitlist','public',21),
('power-automate','power-automate','course','Power Automate for office workflows',null,null,null,null,'announced_later','waitlist','public',22),
('power-bi-analyst','power-bi-analyst','course','Power BI for business reporting',null,null,null,null,'announced_later','waitlist','public',23),
('practical-ai','practical-ai','course','AI for everyday work',null,null,null,null,'announced_later','waitlist','public',24),
('project-management-business-operations','project-management-business-operations','course','Project Management & Business Operations',null,15,499900,'INR','fixed','waitlist','public',25),
('python-for-data','python-for-data','course','Python for data analysis',null,null,null,null,'announced_later','waitlist','public',26),
('ui-ux-design-figma-masterclass','ui-ux-design-figma-masterclass','course','UI/UX Design & Figma Masterclass',null,30,699900,'INR','fixed','waitlist','public',27),
('uipath-robotic-process-automation','uipath-robotic-process-automation','course','UiPath & Robotic Process Automation (RPA)',null,30,899900,'INR','fixed','waitlist','public',28),
('zoho-analytics','zoho-analytics','course','Zoho Analytics for teams',null,null,null,null,'announced_later','waitlist','public',29),
('zoho-crm-sales-customer-management','zoho-crm-sales-customer-management','course','Zoho CRM, Sales & Customer Management',null,24,599900,'INR','fixed','waitlist','public',30),
('ai-for-beginners-beginner','ai-for-beginners','workshop','AI for Beginners','Beginner',null,null,null,'announced_later','waitlist','public',31),
('power-bi-beginner','power-bi','workshop','Power BI · Beginner','Beginner',null,null,null,'announced_later','waitlist','public',32),
('power-bi-intermediate','power-bi','workshop','Power BI · Intermediate','Intermediate',null,null,null,'announced_later','waitlist','public',33),
('power-bi-advanced','power-bi','workshop','Power BI · Advanced','Advanced',null,null,null,'announced_later','waitlist','public',34),
('excel-beginner','excel','workshop','Excel · Beginner','Beginner',null,null,null,'announced_later','waitlist','public',35),
('excel-intermediate','excel','workshop','Excel · Intermediate','Intermediate',null,null,null,'announced_later','waitlist','public',36),
('excel-advanced','excel','workshop','Excel · Advanced','Advanced',null,null,null,'announced_later','waitlist','public',37)on conflict (id) do nothing;

insert into public.workshop_offering_aliases (alias, offering_id) values
  ('ai-for-beginners|beginner','ai-for-beginners-beginner'),
  ('power-bi|beginner','power-bi-beginner'),
  ('power-bi|intermediate','power-bi-intermediate'),
  ('power-bi|advanced','power-bi-advanced'),
  ('excel|beginner','excel-beginner'),
  ('excel|intermediate','excel-intermediate'),
  ('excel|advanced','excel-advanced'),
  ('excel-reporting|beginner','excel-beginner'),
  ('excel-reporting|intermediate','excel-intermediate'),
  ('excel-reporting|advanced','excel-advanced')
on conflict (alias) do nothing;

-- Only book remaining on the site (14 deleted at owner order 2027-01-02).
insert into public.workshop_books (slug, title, author, topic, level, availability, visibility)
values ('economics-of-digital-labor','The Economics of Digital Labor','Eliza Hartmere','Business','Beginner','coming_soon','public')
on conflict (slug) do nothing;

insert into public.workshop_templates (key, subject, body_text) values
  ('registration_receipt','Unschool AI — registration received','Hello {{name}}, your request for {{offering}} is received. Reference: {{reference}}.'),
  ('waitlist_receipt','Unschool AI — you are on the waitlist','Hello {{name}}, you are on the waitlist for {{offering}}. No seat is reserved. Reference: {{reference}}.'),
  ('waitlist_invitation','Unschool AI — a place may be available','Hello {{name}}, a batch for {{offering}} is published. Respond to the invitation link before it expires.'),
  ('invitation_accepted','Unschool AI — request received','Hello {{name}}, your place request is received. Reference: {{reference}}.'),
  ('seat_confirmed','Unschool AI — seat confirmed','Hello {{name}}, your seat for {{offering}} is confirmed. Joining details are in this email.'),
  ('registration_cancelled','Unschool AI — registration cancelled','Hello {{name}}, your registration {{reference}} is cancelled.'),
  ('book_notify_confirmation','Unschool AI — book launch list','Hello, we will email you once when the book is available.'),
  ('certificate_issued','Unschool AI — your certificate','Hello {{name}}, your certificate {{certificate_number}} is issued. Verify: {{verify_url}}')
on conflict (key) do nothing;

-- ---------- migration of existing data (idempotent) ----------
update public.workshop_registrations set test = true where email = 'test@example.com';
update public.workshop_registrations r set offering_id = o.id
  from public.workshop_offerings o
  where r.offering_id is null and (o.slug = r.workshop or o.id = r.workshop);
update public.workshop_registrations set reference =
  'UA-LEGACY-' || upper(substr(replace(id::text,'-',''),1,8)) where reference is null;
insert into public.workshop_learners (email, full_name, country, time_zone)
  select distinct on (email) email, full_name, country, time_zone
  from public.workshop_registrations order by email, created_at
on conflict (email) do nothing;
update public.workshop_registrations r set learner_id = l.id
  from public.workshop_learners l where r.learner_id is null and l.email = r.email;
-- Legacy sessions -> one-meeting batches.
insert into public.workshop_batches (id, offering_id, name, capacity, time_zone, state)
  select 'batch-' || s.id, coalesce(s.offering_id, o.id), coalesce(s.title, s.workshop),
         null, coalesce(s.time_zone,'Asia/Kolkata'),
         case when s.state = 'published' then 'published' else 'draft' end
  from public.workshop_sessions s
  left join public.workshop_offerings o on o.slug = s.workshop or o.id = s.workshop
  where s.batch_id is null and coalesce(s.offering_id, o.id) is not null
on conflict (id) do nothing;
update public.workshop_sessions set batch_id = 'batch-' || id
  where batch_id is null
    and exists (select 1 from public.workshop_batches b where b.id = 'batch-' || workshop_sessions.id);
-- Archive exact duplicate active waitlist rows (keep earliest) before unique indexes.
update public.workshop_registrations r set archived = true
  where r.archived = false and r.status = 'waitlisted' and r.batch_id is null
    and exists (select 1 from public.workshop_registrations e
      where e.email = r.email and e.offering_id = r.offering_id
        and e.status = 'waitlisted' and e.batch_id is null and e.archived = false
        and e.created_at < r.created_at);

create unique index if not exists workshop_registrations_retry_key_idx
  on public.workshop_registrations (retry_key) where retry_key is not null;
create unique index if not exists workshop_registrations_reference_idx
  on public.workshop_registrations (reference) where reference is not null;
create unique index if not exists workshop_registrations_one_waitlist_idx
  on public.workshop_registrations (email, offering_id)
  where status = 'waitlisted' and batch_id is null and archived = false and offering_id is not null;
create unique index if not exists workshop_registrations_one_active_batch_idx
  on public.workshop_registrations (email, batch_id)
  where status in ('requested','confirmed') and batch_id is not null and archived = false;
create index if not exists workshop_registrations_offering_status_idx
  on public.workshop_registrations (offering_id, status);
create index if not exists workshop_outbox_status_idx on public.workshop_outbox (status, created_at);
create index if not exists workshop_sessions_batch_idx on public.workshop_sessions (batch_id, starts_at);

-- Transactional confirm: lock batch, recheck capacity + version, one winner.
create or replace function public.confirm_registration(
  p_registration_id uuid, p_expected_version integer, p_actor text)
returns jsonb language plpgsql as $$
declare r public.workshop_registrations; b public.workshop_batches; conf integer;
begin
  select * into r from public.workshop_registrations where id = p_registration_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if r.version <> p_expected_version then
    return jsonb_build_object('ok', false, 'code', 'version_conflict'); end if;
  if r.batch_id is not null then
    select * into b from public.workshop_batches where id = r.batch_id for update;
    if found and b.capacity is not null then
      select count(*) into conf from public.workshop_registrations
        where batch_id = r.batch_id and status = 'confirmed' and archived = false;
      if conf >= b.capacity and r.status <> 'confirmed' then
        return jsonb_build_object('ok', false, 'code', 'batch_full'); end if;
    end if;
  end if;
  update public.workshop_registrations
    set status = 'confirmed', version = version + 1, updated_at = now()
    where id = p_registration_id;
  insert into public.workshop_status_events (registration_id, from_status, to_status, actor)
    values (p_registration_id, r.status, 'confirmed', p_actor);
  return jsonb_build_object('ok', true, 'status', 'confirmed');
end $$;

-- ---------- RLS: private by default, server key only ----------
do $$
declare t text;
begin
  foreach t in array array[
    'workshop_offerings','workshop_offering_aliases','workshop_offering_revisions',
    'workshop_instructors','workshop_modules','workshop_batches','workshop_learners',
    'workshop_status_events','workshop_invitations','workshop_attendance','workshop_feedback',
    'workshop_books','workshop_book_samples','workshop_book_subscriptions',
    'workshop_content','workshop_content_revisions','workshop_media',
    'workshop_staff_roles','workshop_audit_log','workshop_templates','workshop_outbox',
    'workshop_webhook_events','workshop_certificates','workshop_privacy_cases',
    'workshop_sessions','workshop_registrations']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
-- No policies on purpose: anon/authenticated get no access.
