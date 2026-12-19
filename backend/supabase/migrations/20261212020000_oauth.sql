-- OAuth 2.1 (PKCE) support for MCP client connectors.
-- Flow: client registers via /oauth/register -> user consents at /oauth/authorize
-- -> code exchanged at /oauth/token -> receives a normal rbk_ API token.

-- ---------- oauth_clients (dynamic client registration, RFC 7591) ----------
create table if not exists public.oauth_clients (
  client_id     text primary key,
  client_name   text not null,
  redirect_uris text[] not null,
  created_at    timestamptz not null default now()
);

-- Unauthenticated registration endpoint backing store. Validates redirect URIs
-- (https, or http://localhost / 127.0.0.1 for native/dev clients).
create or replace function public.register_oauth_client(
  p_name text,
  p_redirect_uris text[]
)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v_id text;
  v_uri text;
begin
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'client_name required';
  end if;
  if p_redirect_uris is null or array_length(p_redirect_uris, 1) is null then
    raise exception 'redirect_uris required';
  end if;
  foreach v_uri in array p_redirect_uris loop
    if v_uri !~ '^(https://|http://(localhost|127\.0\.0\.1)(:[0-9]+)?/)' then
      raise exception 'invalid redirect_uri: %', v_uri;
    end if;
  end loop;

  v_id := 'mcp_client_' || encode(gen_random_bytes(16), 'hex');
  insert into public.oauth_clients (client_id, client_name, redirect_uris)
  values (v_id, left(trim(p_name), 120), p_redirect_uris);
  return v_id;
end;
$$;

-- Public lookup needed by the authorize endpoint (no sensitive data).
create or replace function public.get_oauth_client(p_client_id text)
returns table (client_id text, client_name text, redirect_uris text[])
language sql
security definer set search_path = public
stable
as $$
  select client_id, client_name, redirect_uris
  from public.oauth_clients
  where client_id = p_client_id;
$$;

-- ---------- oauth_codes (authorization codes, single-use, short-lived) ----------
create table if not exists public.oauth_codes (
  code_hash      text primary key,          -- sha256 hex of the plaintext code
  client_id      text not null references public.oauth_clients (client_id) on delete cascade,
  seller_id      uuid not null references public.profiles (id) on delete cascade,
  redirect_uri   text not null,
  code_challenge text not null,             -- PKCE S256
  scopes         text[] not null default '{read,write}',
  expires_at     timestamptz not null,
  used_at        timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists oauth_codes_seller_idx on public.oauth_codes (seller_id);

-- Called from the consent page with the seller's Supabase session.
create or replace function public.create_oauth_code(
  p_code_hash      text,
  p_client_id      text,
  p_redirect_uri   text,
  p_code_challenge text,
  p_scopes         text[] default '{read,write}'
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_redirects text[];
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  select redirect_uris into v_redirects
  from public.oauth_clients where client_id = p_client_id;
  if v_redirects is null then
    raise exception 'unknown client_id';
  end if;
  if not (p_redirect_uri = any(v_redirects)) then
    raise exception 'redirect_uri not registered for client';
  end if;

  insert into public.oauth_codes
    (code_hash, client_id, seller_id, redirect_uri, code_challenge, scopes, expires_at)
  values
    (p_code_hash, p_client_id, auth.uid(), p_redirect_uri, p_code_challenge,
     p_scopes, now() + interval '5 minutes');
end;
$$;

-- Called by /oauth/token with the service role. Verifies PKCE and consumes
-- the code atomically (single-use).
create or replace function public.consume_oauth_code(
  p_code          text,
  p_code_verifier text
)
returns table (seller_id uuid, client_id text, scopes text[])
language plpgsql
security definer set search_path = public
as $$
declare
  v_hash text;
  v_row  public.oauth_codes%rowtype;
begin
  v_hash := encode(digest(p_code, 'sha256'), 'hex');

  select * into v_row
  from public.oauth_codes
  where code_hash = v_hash
  for update;

  if v_row.code_hash is null then
    raise exception 'invalid_grant: unknown code';
  end if;
  if v_row.used_at is not null then
    raise exception 'invalid_grant: code already used';
  end if;
  if v_row.expires_at < now() then
    raise exception 'invalid_grant: code expired';
  end if;

  -- PKCE S256 verification
  if v_row.code_challenge <> translate(rtrim(encode(digest(p_code_verifier, 'sha256'), 'base64'), '='), '+/', '-_') then
    raise exception 'invalid_grant: PKCE verification failed';
  end if;

  update public.oauth_codes set used_at = now() where code_hash = v_hash;

  return query select v_row.seller_id, v_row.client_id, v_row.scopes;
end;
$$;

-- ---------- RLS ----------
alter table public.oauth_clients enable row level security;
alter table public.oauth_codes    enable row level security;

-- oauth_clients: no direct table access; all access via security-definer RPCs.
-- oauth_codes: no policies at all -> only service role / security definer can touch.
