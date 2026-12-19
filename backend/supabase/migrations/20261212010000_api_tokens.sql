-- API token management for MCP / programmatic access.
-- Tokens are `rbk_<32 random bytes hex>`; only SHA-256 hash is stored.

create extension if not exists pgcrypto;

-- Generate a new token for the calling seller. Returns plaintext ONCE.
create or replace function public.create_api_token(
  p_name text,
  p_scopes text[] default '{read,write}',
  p_expires_in_days integer default null
)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v_token text;
  v_hash  text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  v_token := 'rbk_' || encode(gen_random_bytes(32), 'hex');
  v_hash  := encode(digest(v_token, 'sha256'), 'hex');

  insert into public.api_tokens (seller_id, name, token_hash, scopes, expires_at)
  values (
    auth.uid(),
    p_name,
    v_hash,
    p_scopes,
    case when p_expires_in_days is null then null
         else now() + make_interval(days => p_expires_in_days) end
  );

  return v_token;
end;
$$;

-- Revoke a token owned by the caller.
create or replace function public.revoke_api_token(p_token_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  update public.api_tokens
     set revoked_at = now()
   where id = p_token_id and seller_id = auth.uid() and revoked_at is null;
end;
$$;

-- Resolve a plaintext token to its owner. Called by the MCP server with the
-- service role key (bypasses RLS); never exposed to end users.
create or replace function public.resolve_api_token(p_token text)
returns table (seller_id uuid, scopes text[])
language plpgsql
security definer set search_path = public
as $$
begin
  return query
    update public.api_tokens t
       set last_used_at = now()
     where t.token_hash = encode(digest(p_token, 'sha256'), 'hex')
       and t.revoked_at is null
       and (t.expires_at is null or t.expires_at > now())
    returning t.seller_id, t.scopes;
end;
$$;

-- Convenience view for the seller dashboard (metadata only, never hashes).
create or replace view public.my_api_tokens
with (security_invoker = true) as
select id, name, scopes, last_used_at, expires_at, revoked_at, created_at
from public.api_tokens
where seller_id = auth.uid();
