import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from './config.js';

// Service-role client: bypasses RLS, so every query MUST filter by seller_id
// resolved from the caller's API token. Never expose this key to clients.
export const supabase: SupabaseClient = createClient(
  config.supabaseUrl,
  config.supabaseServiceRoleKey,
  { auth: { persistSession: false, autoRefreshToken: false } }
);
