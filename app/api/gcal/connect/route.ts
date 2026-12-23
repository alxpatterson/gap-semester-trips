/** Starts connecting the caller's own Google Calendar (POST gives the address to go to), or ends it (DELETE). */
import { randomBytes } from "node:crypto";
import { admin, caller, connectConfigured, consentUrl, COOKIE, isPlanId, json, packState, redirectUri, STATE_MINUTES } from "@/lib/gcal-connect";
import { emptyPerson, type Connection } from "@/lib/gcal-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const sb = admin();
  if (!sb || !connectConfigured()) return json({ error: "Google Calendar isn't set up on the server." }, 500);
  const email = await caller(sb, req);
  if (!email) return json({ error: "Sign in first" }, 401);
  const body = (await req.json().catch(() => null)) as { plan?: unknown; zone?: unknown } | null;
  if (!isPlanId(body?.plan)) return json({ error: "Which trip?" }, 400);

  const nonce = randomBytes(24).toString("base64url");
  const zone = typeof body.zone === "string" ? body.zone.slice(0, 60) : "";
  const state = packState({ email, plan: body.plan, zone, nonce, exp: Date.now() + STATE_MINUTES * 60_000 });
  const res = json({ url: consentUrl(state, redirectUri(req), email) });
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  res.headers.set("set-cookie", `${COOKIE}=${nonce}; Path=/api/gcal; Max-Age=${STATE_MINUTES * 60}; HttpOnly; SameSite=Lax${secure}`);
  return res;
}

export async function DELETE(req: Request) {
  const sb = admin();
  if (!sb) return json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, 500);
  const email = await caller(sb, req);
  if (!email) return json({ error: "Sign in first" }, 401);
  const { data, error } = await sb.from("google_calendars").select("*").eq("email", email).maybeSingle();
  if (error) return json({ error: "Couldn't read your calendar." }, 500);
  if (!data) return json({ cleared: true });
  const c = data as Connection;

  // The row goes first, so a save elsewhere can't fill the calendar again while it is emptied.
  const gone = await sb.from("google_calendars").delete().eq("email", email);
  if (gone.error) return json({ error: "Couldn't disconnect. Try again." }, 500);
  // Disconnecting has to work even when Google won't: access may already have been taken away there.
  const cleared = await emptyPerson(c).then(() => true, () => false);
  await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: c.refresh_token }) }).catch(() => {});
  return json({ cleared });
}
