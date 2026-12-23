/**
 * Connecting someone's own Google Calendar: the trip to Google's consent page and back. Server only.
 *
 * It asks for calendar.app.created alone, which covers calendars the app makes and no others, so
 * nobody's existing calendar can be read or changed.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "node:crypto";

export const SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
export const COOKIE = "gcal_connect";
export const STATE_MINUTES = 15;

export const connectConfigured = () => !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
export const redirectUri = (req: Request) => `${new URL(req.url).origin}/api/gcal/callback`;
export const isPlanId = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);

export type State = { email: string; plan: string; zone: string; nonce: string; exp: number };

const sign = (s: string) => createHmac("sha256", process.env.GOOGLE_OAUTH_CLIENT_SECRET!).update(`gcal-connect:${s}`).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function packState(s: State): string {
  const body = Buffer.from(JSON.stringify(s)).toString("base64url");
  return `${body}.${sign(body)}`;
}

/**
 * Who is connecting, once Google sends them back. The nonce must match the cookie set when this
 * browser started, or someone could send a friend a link that ties the friend's calendar to
 * their own account.
 */
export function openState(packed: string, nonce: string, now = Date.now()): State | null {
  const [body, mac] = packed.split(".");
  if (!body || !mac || !nonce || !same(Buffer.from(mac).toString("hex"), Buffer.from(sign(body)).toString("hex"))) return null;
  const s = JSON.parse(Buffer.from(body, "base64url").toString()) as State;
  return s.exp > now && same(Buffer.from(s.nonce).toString("hex"), Buffer.from(nonce).toString("hex")) ? s : null;
}

export function consentUrl(state: string, redirect: string, email: string): string {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
    redirect_uri: redirect,
    response_type: "code",
    scope: SCOPE,
    // Offline with consent is what makes Google hand over a refresh token, every time.
    access_type: "offline",
    prompt: "consent",
    login_hint: email,
    state,
  })}`;
}

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export function admin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}

/** The caller, from their Supabase session. */
export async function caller(sb: SupabaseClient, req: Request): Promise<string | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = token ? await sb.auth.getUser(token) : { data: { user: null } };
  return data.user?.email?.toLowerCase() ?? null;
}
