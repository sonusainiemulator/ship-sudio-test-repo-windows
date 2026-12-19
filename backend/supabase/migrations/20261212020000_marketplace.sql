-- Rakebig Marketplace — public gig browsing, buyer orders, packages, reviews
-- Builds on 20261212000000_init.sql (seller platform schema).

-- ---------- gigs: Fiverr-style package tiers ----------
-- packages jsonb shape:
-- [{ "tier": "basic"|"standard"|"premium", "name": "Basic", "title": "...",
--    "description": "...", "price_cents": 4900, "currency": "USD",
--    "delivery_days": 3, "features": ["..."] }]
alter table public.gigs
  add column if not exists packages jsonb not null default '[]'::jsonb;

-- ---------- public read access ----------
-- Anyone (including anonymous visitors) can browse active gigs and public seller profiles.
create policy "gigs_public_read_active" on public.gigs
  for select using (status = 'active');

create policy "profiles_public_read" on public.profiles
  for select using (true);

-- ---------- orders: buyer side ----------
alter table public.orders
  add column if not exists buyer_id       uuid references auth.users (id) on delete set null,
  add column if not exists package_tier   text,
  add column if not exists brief          text,
  add column if not exists payment_provider text,
  add column if not exists payment_order_id text,
  add column if not exists payment_id     text;

create index if not exists orders_buyer_idx on public.orders (buyer_id);
create index if not exists orders_payment_idx on public.orders (payment_order_id);

-- Buyers read their own orders. Order rows are only written by the
-- create-order / verify-payment edge functions (service role) so amounts
-- and status transitions can't be forged client-side.
create policy "orders_select_buyer" on public.orders
  for select using (buyer_id = auth.uid());

-- ---------- reviews ----------
create table if not exists public.reviews (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null unique references public.orders (id) on delete cascade,
  gig_id     uuid not null references public.gigs (id) on delete cascade,
  buyer_id   uuid not null references auth.users (id) on delete cascade,
  seller_id  uuid not null references public.profiles (id) on delete cascade,
  rating     integer not null check (rating between 1 and 5),
  comment    text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists reviews_gig_idx on public.reviews (gig_id);
create index if not exists reviews_seller_idx on public.reviews (seller_id);

alter table public.reviews enable row level security;

create policy "reviews_public_read" on public.reviews
  for select using (true);
create policy "reviews_insert_buyer" on public.reviews
  for insert with check (
    buyer_id = auth.uid()
    and exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.buyer_id = auth.uid()
        and o.status = 'completed'
    )
  );
create policy "reviews_select_own" on public.reviews
  for select using (buyer_id = auth.uid() or seller_id = auth.uid());

-- updated_at trigger for reviews isn't needed (append-only).
