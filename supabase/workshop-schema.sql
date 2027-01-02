-- Unschool AI workshop backend (run once in Supabase SQL Editor)
-- Tables are private: RLS is on with no public policies.
-- Only the Vercel server API (service-role key) can read/write them.

create table if not exists public.workshop_sessions (
  id text primary key,
  workshop text not null,
  level text,
  title text,
  starts_at timestamptz,
  time_zone text default 'Asia/Kolkata',
  duration_minutes integer default 120,
  state text not null default 'draft' check (state in ('draft', 'published', 'closed')),
  revision text not null default '1',
  created_at timestamptz not null default now()
);

create table if not exists public.workshop_registrations (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  workshop text not null,
  level text,
  country text,
  time_zone text,
  session_id text references public.workshop_sessions(id) on delete set null,
  consent boolean not null default false,
  status text not null default 'requested'
    check (status in ('requested', 'waitlisted', 'confirmed', 'cancelled', 'contacted')),
  source text not null default 'workshop_enroll',
  created_at timestamptz not null default now()
);

create index if not exists workshop_registrations_created_idx
  on public.workshop_registrations (created_at desc);
create index if not exists workshop_registrations_workshop_idx
  on public.workshop_registrations (workshop, status);

alter table public.workshop_sessions enable row level security;
alter table public.workshop_registrations enable row level security;
-- No policies on purpose: anon/authenticated get no access.
-- The service-role key used by the Vercel API bypasses RLS.
