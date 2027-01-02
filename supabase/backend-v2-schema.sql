-- Unschool AI backend v2 (2027-01-02) — payments, learner portal, staff MFA,
-- reminders, private storage. Idempotent: safe to re-run. Run AFTER
-- backend-plan-schema.sql in the Supabase SQL Editor (project
-- zymfihrlmhdunoynqkmr). RLS on, NO public policies on every new table:
-- only the Vercel server API (secret key) can access them.

create extension if not exists pgcrypto;

-- ---------- payments (Razorpay) ----------
create table if not exists public.workshop_orders (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.workshop_registrations(id),
  razorpay_order_id text not null unique,
  razorpay_payment_id text,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'INR',
  status text not null default 'created'
    check (status in ('created','paid','failed','refunded','partially_refunded')),
  receipt text,
  refund_id text,
  paid_at timestamptz, refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists workshop_orders_registration_idx
  on public.workshop_orders (registration_id, created_at desc);
create index if not exists workshop_orders_status_idx
  on public.workshop_orders (status, created_at desc);
create index if not exists workshop_orders_payment_idx
  on public.workshop_orders (razorpay_payment_id) where razorpay_payment_id is not null;

-- ---------- learner portal magic links + sessions (hashes only) ----------
create table if not exists public.workshop_learner_tokens (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists workshop_learner_tokens_email_idx
  on public.workshop_learner_tokens (email, created_at desc);
create table if not exists public.workshop_learner_sessions (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists workshop_learner_sessions_email_idx
  on public.workshop_learner_sessions (email, created_at desc);

-- ---------- staff MFA (TOTP) on the existing staff table ----------
-- totp_secret_enc: AES-256-GCM ciphertext (api/_v2.js), never plaintext.
-- recovery_code_hashes: jsonb array of SHA-256 hex hashes, single-use.
alter table public.workshop_staff_roles add column if not exists totp_secret_enc text;
alter table public.workshop_staff_roles add column if not exists totp_enabled boolean not null default false;
alter table public.workshop_staff_roles add column if not exists recovery_code_hashes jsonb not null default '[]'::jsonb;
alter table public.workshop_staff_roles add column if not exists mfa_enrolled_at timestamptz;

-- ---------- reminders (outbox.unique_key already dedupes sends; this table
-- records which reminder kinds were queued per meeting+registration) ----------
create table if not exists public.workshop_reminders (
  id uuid primary key default gen_random_uuid(),
  unique_key text not null unique,
  kind text not null check (kind in ('24h','1h')),
  session_id text not null references public.workshop_sessions(id),
  registration_id uuid not null references public.workshop_registrations(id),
  scheduled_for timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists workshop_reminders_session_idx
  on public.workshop_reminders (session_id, kind);

-- ---------- private file storage (server-only) ----------
-- Bucket is private (public=false) and gets NO storage policies: learners
-- never access it directly. The Vercel API (secret key) uploads and issues
-- short-lived signed URLs after checking the learner session / staff role.
insert into storage.buckets (id, name, public)
values ('workshop-files', 'workshop-files', false)
on conflict (id) do nothing;

-- ---------- templates for v2 emails ----------
insert into public.workshop_templates (key, subject, body_text) values
  ('payment_receipt','Unschool AI — payment received','Hello {{name}}, payment received for {{offering}}. Reference: {{reference}}.'),
  ('portal_magic_link','Unschool AI — your learner portal sign-in link','Open your learner portal: {{portal_url}} (works once, expires in 30 minutes).'),
  ('session_reminder_24h','Unschool AI — session tomorrow','Hello {{name}}, {{session}} starts {{when}}. Joining link: {{join_url}}'),
  ('session_reminder_1h','Unschool AI — starting in about an hour','Hello {{name}}, {{session}} starts {{when}}. Joining link: {{join_url}}')
on conflict (key) do nothing;

-- ---------- test-flag migration (backend test entries, not real learners) ----------
update public.workshop_registrations set test = true
  where source = 'backend-test'
     or email = 'test@example.com'
     or reference in ('UA-20270102-C63BD6','UA-20270102-4317E3','UA-20270102-EC80A1');

-- ---------- RLS: private by default, server key only ----------
do $$
declare t text;
begin
  foreach t in array array[
    'workshop_orders','workshop_learner_tokens','workshop_learner_sessions',
    'workshop_reminders']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
-- No policies on purpose: anon/authenticated get no access.
-- (workshop_staff_roles RLS was already enabled by backend-plan-schema.sql.)
