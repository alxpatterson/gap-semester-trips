/**
 * Where Google sends someone back after they say yes (or no) to connecting their calendar. Makes the
 * calendar, keeps the permission, and returns to the app, which then fills it (TripApp).
 */
import { admin, connectConfigured, COOKIE, openState, redirectUri, SCOPE } from "@/lib/gcal-connect";
import { google } from "@/lib/gcal-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const back = (outcome: "connected" | "cancelled" | "unticked" | "failed") =>
    new Response(null, {
      status: 303,
      headers: { location: `/?gcal=${outcome}`, "cache-control": "no-store", "set-cookie": `${COOKIE}=; Path=/api/gcal; Max-Age=0; HttpOnly; SameSite=Lax` },
    });
  const sb = admin();
  if (!sb || !connectConfigured()) return back("failed");
  const q = new URL(req.url).searchParams;
  if (q.get("error")) return back(q.get("error") === "access_denied" ? "cancelled" : "failed");

  try {
    const nonce = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
    const state = openState(q.get("state") ?? "", nonce);
    if (!state) return back("failed");

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: q.get("code") ?? "",
        redirect_uri: redirectUri(req),
        client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
        client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      }),
    });
    const token = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error?: string };
    if (!res.ok || !token.access_token) throw new Error(`token: ${token.error ?? res.status}`);
    // Google's page can let someone continue without agreeing to the calendar.
    if (!(token.scope ?? "").split(" ").includes(SCOPE)) return back("unticked");
    if (!token.refresh_token) throw new Error("no refresh token");

    const call = google(token.access_token, (status, reason) => `calendar: ${status} ${reason}`);
    const old = await sb.from("google_calendars").select("calendar_id,plan_ids").eq("email", state.email).maybeSingle();
    if (old.error) throw old.error;
    // Connecting again keeps the calendar they have, unless it's gone or in another Google account.
    const kept = old.data && (await call("GET", `/${encodeURIComponent(old.data.calendar_id)}`, undefined, [403, 404, 410]));
    let id = kept ? (old.data!.calendar_id as string) : "";
    if (!id) {
      const make = (timeZone?: string) => call("POST", "", { summary: "Travel Simply", description: "Trips and bookings from Travel Simply. Edit them in the app.", ...(timeZone ? { timeZone } : {}) }, timeZone ? [400] : []);
      // A zone Google doesn't know isn't worth failing over.
      id = String(((state.zone && (await make(state.zone))) || (await make()))!.id);
    }
    const { error } = await sb.from("google_calendars").upsert(
      { email: state.email, refresh_token: token.refresh_token, calendar_id: id, plan_ids: [...new Set([...((old.data?.plan_ids as string[]) ?? []), state.plan])], last_error: "" },
      { onConflict: "email" },
    );
    if (error) {
      if (!kept) await call("DELETE", `/${encodeURIComponent(id)}`).catch(() => {});
      throw error;
    }
    return back("connected");
  } catch (e) {
    console.error("gcal connect", e);
    return back("failed");
  }
}
