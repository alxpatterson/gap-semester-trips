/**
 * Writes the plan into a Google calendar as it changes, because Google only re-reads a subscribed
 * link every 8–24 hours. Server only: it holds the service account's key.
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
export async function calendarPlans(sb: SupabaseClient): Promise<string[]> {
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
  if (!emails.length) return [planId];
  const memberships = await sb.from("plan_members").select("plan_id").in("email", emails);
  if (memberships.error) throw new CalendarError("Couldn't read the trip.");
  const ids = [...new Set(memberships.data.map((m) => m.plan_id as string))];
  const plans = await sb.from("plans").select("*").in("id", ids);
  if (plans.error) throw new CalendarError("Couldn't read the trip.");
  return [...new Set([planId, ...plans.data.filter((p) => p.kind === "group").map((p) => p.id as string)])];
}

async function readPlans(sb: SupabaseClient) {
  const ids = await calendarPlans(sb);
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

function client(cfg: Config, token: string) {
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cfg.calendarId)}/events`;
  /** Returns null for a status in `allow`, so a caller can handle an expected refusal. */
  return async function call(method: string, path: string, body?: unknown, allow: number[] = []): Promise<Record<string, unknown> | null> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.ok) return res.status === 204 ? {} : await res.json();
      if (allow.includes(res.status)) return null;
      const err = (await res.json().catch(() => ({})))?.error;
      const reason: string = err?.errors?.[0]?.reason ?? "";
      const busy = res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
      if (!busy || attempt >= 4) throw new CalendarError(explain(res.status, reason, cfg.email));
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

/** Make the calendar match the plan. Null when no calendar is set up. */
export async function pushCalendar(sb: SupabaseClient): Promise<PushResult | null> {
  if (!calendarConfigured()) return null;
  const cfg = config();
  const call = client(cfg, await accessToken(cfg));
  const result: PushResult = { added: 0, changed: 0, removed: 0, total: 0 };

  // Someone may save again while this runs, and that save's own run could finish first. So look
  // again after writing, until a pass finds nothing to do.
  for (let pass = 0; pass < 4; pass++) {
    const { trips, bookings } = await readPlans(sb);
    const held: Held[] = [];
    let zone = "UTC";
    let pageToken = "";
    do {
      const q = new URLSearchParams({ privateExtendedProperty: `app=${APP_TAG}`, maxResults: "2500", ...(pageToken ? { pageToken } : {}) });
      const page = (await call("GET", `?${q}`))!;
      held.push(...((page.items as Held[]) ?? []));
      zone = (page.timeZone as string) || zone;
      pageToken = (page.nextPageToken as string) ?? "";
    } while (pageToken);

    const want = planEvents(trips, bookings, zone);
    const { add, change, remove } = diffEvents(want, held);
    result.total = want.length;
    if (!add.length && !change.length && !remove.length) break;

    const put = (e: GEvent) => call("PUT", `/${e.id}`, e);
    // 409: the id was used before, by an event since deleted or by a run alongside this one. PUT brings it back.
    await each(add, async (e) => (await call("POST", "", e, [409])) ?? put(e));
    await each(change, put);
    await each(remove, (id) => call("DELETE", `/${id}`, undefined, [404, 410]));
    result.added += add.length;
    result.changed += change.length;
    result.removed += remove.length;
  }
  return result;
}
