/**
 * Writes the plan into a Google calendar as it changes, because Google only re-reads a subscribed
 * link every 8–24 hours. Server only: it holds the keys.
 *
 * There are two kinds of calendar: the one named in the environment, written with a service account
 * (pushCalendar), and the one each person can connect for themselves (0018, pushPerson), written
 * with the permission they gave in lib/gcal-connect.ts. Both are filled the same way, by reconcile().
 *
 * Each run compares everything the plan holds with everything the app has put in the calendar and
 * writes the difference, rather than being told what changed. A missed run is then repaired by the
 * next one. It is one-way: nothing is ever read back into the app.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSign } from "node:crypto";
import { APP_TAG, diffEvents, planEvents, type GEvent, type Held } from "./gcal";
import type { Booking, Trip } from "./types";

/** An error whose message is safe and useful to show in the app. */
export class CalendarError extends Error {}

type Config = { calendarId: string; email: string; key: string };
export type PushResult = { added: number; changed: number; removed: number; total: number };

export const calendarConfigured = () => !!(process.env.GOOGLE_CALENDAR_ID && process.env.GOOGLE_SERVICE_ACCOUNT_KEY);

function config(): Config {
  let parsed: { client_email?: string; private_key?: string };
  try {
    parsed = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY!);
  } catch {
    throw new CalendarError("GOOGLE_SERVICE_ACCOUNT_KEY isn't valid JSON. Paste the whole key file, from { to }.");
  }
  if (!parsed?.client_email || !parsed.private_key) throw new CalendarError("GOOGLE_SERVICE_ACCOUNT_KEY isn't a service account key file.");
  return { calendarId: process.env.GOOGLE_CALENDAR_ID!.trim(), email: parsed.client_email, key: parsed.private_key };
}

/**
 * The plans the calendar shows: the one it is set to, and any trip its owner shares with friends.
 * Like the Gmail sync, it never guesses between plans. Null means there is nothing to say yes to.
 */
export async function calendarPlans(sb: SupabaseClient): Promise<{ ids: string[]; owners: string[] }> {
  let planId = process.env.GOOGLE_CALENDAR_PLAN_ID || process.env.SYNC_PLAN_ID;
  if (!planId) {
    const { data, error } = await sb.from("plans").select("id").limit(2);
    if (error) throw new CalendarError("Couldn't read the trip.");
    if (data?.length !== 1) throw new CalendarError("There is more than one trip, so set GOOGLE_CALENDAR_PLAN_ID to say which one the calendar shows.");
    planId = data[0].id as string;
  }
  // Any failed read stops the run. Carrying on with fewer plans would delete their events.
  const owners = await sb.from("plan_members").select("email").eq("plan_id", planId).eq("role", "owner");
  if (owners.error) throw new CalendarError("Couldn't read the trip.");
  const emails = owners.data.map((o) => o.email as string);
  if (!emails.length) return { ids: [planId], owners: [] };
  const memberships = await sb.from("plan_members").select("plan_id").in("email", emails);
  if (memberships.error) throw new CalendarError("Couldn't read the trip.");
  const groups = await groupPlans(sb, memberships.data.map((m) => m.plan_id as string));
  return { ids: [...new Set([planId, ...groups])], owners: emails.map((e) => e.toLowerCase()) };
}

/** Which of these plans are trips shared with friends. */
async function groupPlans(sb: SupabaseClient, ids: string[]): Promise<string[]> {
  const { data, error } = await sb.from("plans").select("*").in("id", [...new Set(ids)]);
  if (error) throw new CalendarError("Couldn't read the trip.");
  return data.filter((p) => p.kind === "group").map((p) => p.id as string);
}

async function readPlans(sb: SupabaseClient, ids: string[]) {
  const [trips, bookings] = await Promise.all([sb.from("trips").select("*").in("plan_id", ids), sb.from("bookings").select("*").in("plan_id", ids)]);
  if (trips.error || bookings.error) throw new CalendarError("Couldn't read the trip.");
  // Supabase hands back at most 1,000 rows. A cut-off list would read as deletions.
  if (trips.data.length >= 1000 || bookings.data.length >= 1000) throw new CalendarError("There are too many trips or bookings to send to Google Calendar.");
  return { trips: trips.data as Trip[], bookings: bookings.data as Booking[] };
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");

async function accessToken({ email, key }: Config): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claim = { iss: email, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify(claim))}`;
  let assertion: string;
  try {
    assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key).toString("base64url")}`;
  } catch {
    throw new CalendarError("The private key in GOOGLE_SERVICE_ACCOUNT_KEY can't be read. Paste the key file again.");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new CalendarError(`Google didn't accept the service account key (${body.error ?? res.status}).`);
  return body.access_token as string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What to do about a refusal, in words, since the likely ones are all a missed step in the setup. */
function explain(status: number, reason: string, email: string) {
  if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED") return "The Google Calendar API is turned off in the Google Cloud project.";
  if (status === 404) return `Google can't find the calendar. Check GOOGLE_CALENDAR_ID, and that the calendar is shared with ${email}.`;
  if (status === 403) return `The app can't change the calendar. Share it with ${email} and choose "Make changes to events".`;
  return `Google Calendar refused a change (${status}${reason ? `, ${reason}` : ""}).`;
}

type Call = (method: string, path: string, body?: unknown, allow?: number[]) => Promise<Record<string, unknown> | null>;

/** Requests to Google, paths starting after /calendars. `explain` turns a refusal into words. */
export function google(token: string, explain: (status: number, reason: string) => string): Call {
  /** Returns null for a status in `allow`, so a caller can handle an expected refusal. */
  return async function call(method, path, body, allow = []) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.ok) return res.status === 204 ? {} : await res.json();
      if (allow.includes(res.status)) return null;
      const err = (await res.json().catch(() => ({})))?.error;
      const reason: string = err?.errors?.[0]?.reason ?? "";
      const busy = res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
      if (!busy || attempt >= 4) throw new CalendarError(explain(res.status, reason));
      await sleep(400 * 2 ** attempt + Math.random() * 200);
    }
  };
}

/** A few at a time: Google turns away bursts at one calendar. */
async function each<T>(items: T[], fn: (item: T) => Promise<unknown>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await fn(next);
  }));
}

/** Everything the app has put in a calendar, and the calendar's own zone. */
async function heldIn(call: Call, events: string) {
  const held: Held[] = [];
  let zone = "UTC";
  let pageToken = "";
  do {
    const q = new URLSearchParams({ privateExtendedProperty: `app=${APP_TAG}`, maxResults: "2500", ...(pageToken ? { pageToken } : {}) });
    const page = (await call("GET", `${events}?${q}`))!;
    held.push(...((page.items as Held[]) ?? []));
    zone = (page.timeZone as string) || zone;
    pageToken = (page.nextPageToken as string) ?? "";
  } while (pageToken);
  return { held, zone };
}

const eventsOf = (calendarId: string) => `/${encodeURIComponent(calendarId)}/events`;

/** Make one calendar match the plans `plansOf` names. */
async function reconcile(sb: SupabaseClient, call: Call, calendarId: string, plansOf: () => Promise<string[]>): Promise<PushResult> {
  const events = eventsOf(calendarId);
  const result: PushResult = { added: 0, changed: 0, removed: 0, total: 0 };

  // Someone may save again while this runs, and that save's own run could finish first. So look
  // again after writing, until a pass finds nothing to do.
  for (let pass = 0; pass < 4; pass++) {
    const { trips, bookings } = await readPlans(sb, await plansOf());
    const { held, zone } = await heldIn(call, events);
    const want = planEvents(trips, bookings, zone);
    const { add, change, remove } = diffEvents(want, held);
    result.total = want.length;
    if (!add.length && !change.length && !remove.length) break;

    const put = (e: GEvent) => call("PUT", `${events}/${e.id}`, e);
    // 409: the id was used before, by an event since deleted or by a run alongside this one. PUT brings it back.
    await each(add, async (e) => (await call("POST", events, e, [409])) ?? put(e));
    await each(change, put);
    await each(remove, (id) => call("DELETE", `${events}/${id}`, undefined, [404, 410]));
    result.added += add.length;
    result.changed += change.length;
    result.removed += remove.length;
  }
  return result;
}

/** Make the calendar in the environment match its plan. Null when none is set up. */
export async function pushCalendar(sb: SupabaseClient): Promise<PushResult | null> {
  if (!calendarConfigured()) return null;
  const cfg = config();
  const call = google(await accessToken(cfg), (status, reason) => explain(status, reason, cfg.email));
  return reconcile(sb, call, cfg.calendarId, async () => (await calendarPlans(sb)).ids);
}

// ---------- Calendars people connect themselves (0018) ----------

export type Connection = { email: string; refresh_token: string; calendar_id: string; plan_ids: string[]; last_error: string };

/**
 * The plans someone's own calendar shows: those they asked for and are still on, and every trip
 * shared with them. Whatever the environment's calendar already shows its owner is left out, or
 * they would see it twice.
 */
export async function personPlans(sb: SupabaseClient, c: Pick<Connection, "email" | "plan_ids">): Promise<string[]> {
  const { data, error } = await sb.from("plan_members").select("plan_id").eq("email", c.email);
  if (error) throw new CalendarError("Couldn't read your trips.");
  const on = data.map((m) => m.plan_id as string);
  const groups = await groupPlans(sb, on);
  const ids = on.filter((id) => c.plan_ids.includes(id) || groups.includes(id));
  if (!calendarConfigured()) return ids;
  const env = await calendarPlans(sb);
  return env.owners.includes(c.email) ? ids.filter((id) => !env.ids.includes(id)) : ids;
}

const RECONNECT = "Google no longer lets the app update your calendar. Connect it again.";

/** Requests as the person who connected the calendar. */
async function asPerson(c: Connection): Promise<Call> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: c.refresh_token,
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new CalendarError(body.error === "invalid_grant" ? RECONNECT : `Google didn't answer as expected (${body.error ?? res.status}).`);
  return google(body.access_token, (status, reason) => {
    if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED") return "The Google Calendar API is turned off in the Google Cloud project.";
    // Not made again by itself: they may have deleted it to be rid of it.
    if (status === 404 || status === 410) return "The Travel Simply calendar was deleted in Google. Connect again to make a new one.";
    if (status === 401 || status === 403) return RECONNECT;
    return `Google Calendar refused a change (${status}${reason ? `, ${reason}` : ""}).`;
  });
}

/** Bring one person's calendar up to date, and keep what went wrong for them to see. */
export async function pushPerson(sb: SupabaseClient, c: Connection): Promise<PushResult> {
  const note = async (last_error: string) => {
    if (last_error !== c.last_error) await sb.from("google_calendars").update({ last_error }).eq("email", c.email).eq("calendar_id", c.calendar_id);
  };
  try {
    const result = await reconcile(sb, await asPerson(c), c.calendar_id, () => personPlans(sb, c));
    await note("");
    return result;
  } catch (e) {
    await note(e instanceof CalendarError ? e.message : "Couldn't reach Google Calendar.");
    throw e;
  }
}

/** Every connected calendar showing `planId`, or every one there is. One failing never stops the rest. */
export async function pushPeople(sb: SupabaseClient, planId?: string, except?: string): Promise<void> {
  let q = sb.from("google_calendars").select("*");
  if (planId) {
    const members = await sb.from("plan_members").select("email").eq("plan_id", planId);
    if (members.error) return;
    q = q.in("email", members.data.map((m) => (m.email as string).toLowerCase()));
  }
  const { data, error } = await q;
  if (error) return; // 0018 hasn't run.
  await each((data as Connection[]).filter((c) => c.email !== except), async (c) => {
    try {
      if (!planId || (await personPlans(sb, c)).includes(planId)) await pushPerson(sb, c);
    } catch (e) {
      if (!(e instanceof CalendarError)) console.error("gcal", e);
    }
  });
}

/** Take the app's events out, and the calendar too unless they have put something of their own in it. */
export async function emptyPerson(c: Connection): Promise<void> {
  const call = await asPerson(c);
  const events = eventsOf(c.calendar_id);
  const { held } = await heldIn(call, events);
  const { remove } = diffEvents([], held);
  await each(remove, (id) => call("DELETE", `${events}/${id}`, undefined, [404, 410]));
  let pageToken = "";
  do {
    const page = (await call("GET", `${events}?${new URLSearchParams({ maxResults: "250", ...(pageToken ? { pageToken } : {}) })}`))!;
    if ((page.items as unknown[] | undefined)?.length) return;
    pageToken = (page.nextPageToken as string) ?? "";
  } while (pageToken);
  await call("DELETE", `/${encodeURIComponent(c.calendar_id)}`, undefined, [404, 410]);
}
