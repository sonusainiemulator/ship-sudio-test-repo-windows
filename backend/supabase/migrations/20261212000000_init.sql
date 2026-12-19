-- Rakebig Seller Platform — initial schema
-- Freelancers manage their own gigs, services, listings and orders.
-- All seller-owned tables enforce RLS: a seller only sees/edits their own rows.

-- ---------- profiles (extends auth.users) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text unique,
  display_name text,
  avatar_url  text,
  bio         text,
  role        text not null default 'seller' check (role in ('seller', 'admin')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Auto-create a profile when a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- gigs (fixed-price offers) ----------
create table if not exists public.gigs (
  id            uuid primary key default gen_random_uuid(),
  seller_id     uuid not null references public.profiles (id) on delete cascade,
  title         text not null,
  slug          text not null,
  description   text not null default '',
  category      text,
  price_cents   integer not null check (price_cents >= 0),
  currency      text not null default 'USD',
  delivery_days integer check (delivery_days is null or delivery_days > 0),
  status        text not null default 'draft'
                check (status in ('draft', 'active', 'paused', 'archived')),
  images        jsonb not null default '[]'::jsonb,
  tags          text[] not null default '{}',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (seller_id, slug)
);

create index if not exists gigs_seller_idx on public.gigs (seller_id);
create index if not exists gigs_status_idx on public.gigs (seller_id, status);

-- ---------- services (ongoing / hourly offerings) ----------
create table if not exists public.services (
  id             uuid primary key default gen_random_uuid(),
  seller_id      uuid not null references public.profiles (id) on delete cascade,
  title          text not null,
  description    text not null default '',
  pricing_model  text not null default 'hourly' check (pricing_model in ('hourly', 'fixed', 'retainer')),
  rate_cents     integer not null check (rate_cents >= 0),
  currency       text not null default 'USD',
  status         text not null default 'draft'
                 check (status in ('draft', 'active', 'paused', 'archived')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists services_seller_idx on public.services (seller_id);

-- ---------- listings (classified / productized posts) ----------
create table if not exists public.listings (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.profiles (id) on delete cascade,
  title       text not null,
  description text not null default '',
  category    text,
  price_cents integer check (price_cents is null or price_cents >= 0),
  currency    text not null default 'USD',
  status      text not null default 'draft'
              check (status in ('draft', 'active', 'paused', 'sold', 'archived')),
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists listings_seller_idx on public.listings (seller_id);

-- ---------- orders ----------
create table if not exists public.orders (
  id           uuid primary key default gen_random_uuid(),
  seller_id    uuid not null references public.profiles (id) on delete cascade,
  gig_id       uuid references public.gigs (id) on delete set null,
  service_id   uuid references public.services (id) on delete set null,
  listing_id   uuid references public.listings (id) on delete set null,
  buyer_name   text,
  buyer_email  text,
  amount_cents integer not null check (amount_cents >= 0),
  currency     text not null default 'USD',
  status       text not null default 'pending'
               check (status in ('pending', 'paid', 'in_progress', 'delivered', 'completed', 'cancelled', 'refunded')),
  notes        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists orders_seller_idx on public.orders (seller_id);
create index if not exists orders_status_idx on public.orders (seller_id, status);
create index if not exists orders_created_idx on public.orders (seller_id, created_at desc);

-- ---------- api tokens (for MCP / programmatic access) ----------
-- Token itself is never stored; only its SHA-256 hash. Plaintext shown once at creation.
create table if not exists public.api_tokens (
  id           uuid primary key default gen_random_uuid(),
  seller_id    uuid not null references public.profiles (id) on delete cascade,
  name         text not null,
  token_hash   text not null unique,
  scopes       text[] not null default '{read,write}',
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists api_tokens_seller_idx on public.api_tokens (seller_id);

-- ---------- updated_at trigger ----------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['profiles','gigs','services','listings','orders'] loop
    execute format('drop trigger if exists touch_%1$s on public.%1$s', t);
    execute format('create trigger touch_%1$s before update on public.%1$s for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------- Row Level Security ----------
alter table public.profiles  enable row level security;
alter table public.gigs      enable row level security;
alter table public.services  enable row level security;
alter table public.listings  enable row level security;
alter table public.orders    enable row level security;
alter table public.api_tokens enable row level security;

-- profiles: sellers manage their own profile; public read of basic fields is fine via policies below
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

-- seller-owned tables: full CRUD on own rows
do $$
declare t text;
begin
  foreach t in array array['gigs','services','listings','orders','api_tokens'] loop
    execute format('create policy "%1$s_select_own" on public.%1$s for select using (auth.uid() = seller_id)', t);
    execute format('create policy "%1$s_insert_own" on public.%1$s for insert with check (auth.uid() = seller_id)', t);
    execute format('create policy "%1$s_update_own" on public.%1$s for update using (auth.uid() = seller_id)', t);
    execute format('create policy "%1$s_delete_own" on public.%1$s for delete using (auth.uid() = seller_id)', t);
  end loop;
end $$;
