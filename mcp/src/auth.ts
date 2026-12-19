import { supabase } from './supabase.js';

export interface SellerContext {
  sellerId: string;
  scopes: string[];
}

interface CachedToken {
  sellerId: string;
  scopes: string[];
  expiresAt: number;
}

// Short-lived cache so a chatty MCP session doesn't hit the DB per tool call.
const cache = new Map<string, CachedToken>();
const CACHE_TTL_MS = 60_000;

export async function resolveToken(token: string): Promise<SellerContext | null> {
  const hit = cache.get(token);
  if (hit && hit.expiresAt > Date.now()) {
    return { sellerId: hit.sellerId, scopes: hit.scopes };
  }

  const { data, error } = await supabase.rpc('resolve_api_token', { p_token: token });
  if (error || !data || data.length === 0) return null;

  const row = data[0] as { seller_id: string; scopes: string[] };
  const ctx: SellerContext = { sellerId: row.seller_id, scopes: row.scopes ?? [] };
  cache.set(token, { ...ctx, expiresAt: Date.now() + CACHE_TTL_MS });
  return ctx;
}

export function hasScope(ctx: SellerContext, scope: 'read' | 'write'): boolean {
  return ctx.scopes.includes('*') || ctx.scopes.includes(scope) || ctx.scopes.includes('admin');
}
