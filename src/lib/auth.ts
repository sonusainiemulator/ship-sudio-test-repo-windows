import { requireSupabase } from "./supabase";
import type { User } from "@supabase/supabase-js";

export async function getSessionUser(): Promise<User | null> {
  const supabase = requireSupabase();
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}
