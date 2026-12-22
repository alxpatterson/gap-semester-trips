/**
 * Brings the Google calendar up to date. The app calls it after saving a trip or booking, and from
 * the button under Trip settings; the Gmail sync does the same work directly.
 *
 * The caller proves who they are with their Supabase session and must be a member of a plan the
 * calendar shows. They choose nothing about what is written: every run makes the calendar match
 * the plan. For everyone else's plans the answer is just { on: false }.
 */
import { createClient } from "@supabase/supabase-js";
import { calendarConfigured, CalendarError, calendarPlans, pushCalendar } from "@/lib/gcal-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function handle(req: Request, push: boolean) {
  if (!calendarConfigured()) return json({ on: false });
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, 500);
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = token ? await sb.auth.getUser(token) : { data: { user: null } };
  const email = who.user?.email?.toLowerCase();
  if (!email) return json({ error: "Sign in first" }, 401);

  const planId = new URL(req.url).searchParams.get("plan") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(planId)) return json({ error: "Which trip?" }, 400);
  // The caller's place on the plan comes first, so a stranger learns nothing about the setup.
  const { data: member } = await sb.from("plan_members").select("email").eq("plan_id", planId).eq("email", email).maybeSingle();
  if (!member) return json({ on: false });

  try {
    if (!(await calendarPlans(sb)).includes(planId)) return json({ on: false });
    return json({ on: true, ...(push ? { result: await pushCalendar(sb) } : {}) });
  } catch (e) {
    if (!(e instanceof CalendarError)) console.error("gcal", e);
    return json({ on: true, error: e instanceof CalendarError ? e.message : "Couldn't reach Google Calendar." }, 502);
  }
}

export const GET = (req: Request) => handle(req, false);
export const POST = (req: Request) => handle(req, true);
