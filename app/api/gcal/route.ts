/**
 * Brings Google calendars up to date. The app calls it after saving a trip or booking, when it
 * opens (?mine=1, the caller's own calendar only), and from the buttons under Trip settings; the
 * Gmail sync does the same work directly.
 *
 * Two kinds of calendar can show a plan: the one in the environment, which belongs to its plan's
 * owner, and the one each member can connect for themselves (0018). A save updates them all, but
 * the reply only ever describes the caller's own.
 *
 * The caller proves who they are with their Supabase session and must be a member of the plan.
 * They choose nothing about what is written: every run makes a calendar match its plans.
 *
 * POST updates, or with ?status=1 only says how things stand (not a GET, because the service worker
 * answers those from its cache first). PUT and DELETE put the plan on the caller's own calendar or
 * take it off.
 */
import { after } from "next/server";
import { admin, caller, connectConfigured, isPlanId, json } from "@/lib/gcal-connect";
import { calendarConfigured, CalendarError, calendarPlans, personPlans, pushCalendar, pushPeople, pushPerson, type Connection } from "@/lib/gcal-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const words = (e: unknown) => {
  if (e instanceof CalendarError) return e.message;
  console.error("gcal", e);
  return "Couldn't reach Google Calendar.";
};

async function handle(req: Request) {
  if (!calendarConfigured() && !connectConfigured()) return json({ on: false, push: false });
  const sb = admin();
  if (!sb) return json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, 500);
  const email = await caller(sb, req);
  if (!email) return json({ error: "Sign in first" }, 401);

  const q = new URL(req.url).searchParams;
  const planId = q.get("plan") ?? "";
  const mine = q.get("mine") === "1";
  if (!isPlanId(planId)) return json({ error: "Which trip?" }, 400);
  // The caller's place on the plan comes first, so a stranger learns nothing about the setup.
  const { data: member } = await sb.from("plan_members").select("role").eq("plan_id", planId).eq("email", email).maybeSingle();
  if (!member) return json({ on: false, push: false });
  const status = q.get("status") === "1";
  const push = req.method === "POST" && !status;
  // Everyone else's, after the reply. The caller's own is done below, where they can be told how it went.
  if (push && !mine) after(() => pushPeople(sb, planId, email));

  // The calendar in the environment. Only its owner is told about it.
  if (calendarConfigured() && !mine) {
    let owner = false;
    try {
      const env = await calendarPlans(sb);
      if (env.ids.includes(planId)) {
        owner = env.owners.includes(email);
        if (owner) return json({ on: true, push: true, ...(push ? { result: await pushCalendar(sb) } : {}) });
        if (push) await pushCalendar(sb);
      }
    } catch (e) {
      const error = words(e);
      if (owner) return json({ on: true, push: true, error }, 502);
    }
  }

  // Their own. A failed read means 0018 hasn't run, so there is nothing to offer yet.
  const own = connectConfigured() ? await sb.from("google_calendars").select("*").eq("email", email).maybeSingle() : null;
  if (!own || own.error) return json({ on: false, push: calendarConfigured() });
  const c = own.data as Connection | null;
  if (!c) return json({ on: false, push: true, connect: true });

  if (req.method === "PUT" || req.method === "DELETE") {
    const plan_ids = [...c.plan_ids.filter((id) => id !== planId), ...(req.method === "PUT" ? [planId] : [])];
    const { error } = await sb.from("google_calendars").update({ plan_ids }).eq("email", email);
    if (error) return json({ error: "Couldn't save that. Try again." }, 500);
    c.plan_ids = plan_ids;
  }

  try {
    const { data: plan } = await sb.from("plans").select("*").eq("id", planId).maybeSingle();
    const reply = { on: false, push: true, connect: true, mine: { shown: (await personPlans(sb, c)).includes(planId), shared: plan?.kind === "group" } };
    if (status) return json({ ...reply, ...(c.last_error ? { error: c.last_error } : {}) });
    return await pushPerson(sb, c).then(
      (result) => json({ ...reply, result }),
      (e) => json({ ...reply, error: words(e) }, 502),
    );
  } catch (e) {
    return json({ on: false, push: true, connect: true, error: words(e) }, 502);
  }
}

export { handle as POST, handle as PUT, handle as DELETE };
