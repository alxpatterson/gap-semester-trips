import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** Browser-only Supabase client. Returns null when the env vars are missing so the app can explain what to set. */
export function getSupabase(): SupabaseClient | null {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  client = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
  });
  return client;
}

/**
 * Whoever is signed in on this device, read straight from where the client keeps them. The client
 * itself says nobody is once its hour-long token has run out and there's no signal to renew it,
 * which would put the sign-in page over the offline copy. Only for deciding what to show: every
 * request still goes with a token the client has renewed, and signing out, or a renewal the server
 * refuses, clears this.
 */
export function savedSession(): Session | null {
  try {
    const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0]; // the client's own naming
    const s = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) ?? "null") as Session | null;
    return s?.refresh_token && s.user ? s : null;
  } catch {
    return null;
  }
}
