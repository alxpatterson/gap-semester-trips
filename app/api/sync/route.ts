/**
 * The daily Gmail syncs write here.
 *
 * A scheduled Claude session reads Gmail, then GETs this route for what the plan already holds and
 * POSTs what it found. It authenticates with a key its owner made in the app (0019), or, for the one
 * that came first, SYNC_SECRET. Writes use the Supabase service key, so that and the secret live only
 * in server environment variables, never in NEXT_PUBLIC_*.
 *
 * The route, not the prompt, decides what the sync may touch: it can only insert rows whose id
 * starts with "gm-", and on a row that already exists it may only change the fields in
 * SYNC_UPDATABLE, and only when that row came from the sync in the first place. Anything typed
 * by hand is therefore safe from it.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { MAX_PROCESSED_IDS, normalizeBooking, normalizeTrip, processedIds, rowsOf, sharedTripFor, SYNC_SOURCE, SyncError, syncReach, updatableFields, type SharedTrip } from "@/lib/sync";
import { calendarConfigured, calendarPlans, pushCalendar, pushPeople } from "@/lib/gcal-push";
import type { TripKind } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status = 200) => Response.json(body, { status });

function admin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

type SyncPlan = { id: string; name: string; budget_usd: number; currency: string; start_date: string | null; end_date: string | null };
/** Whose sync this is. `email` is null for the one that uses SYNC_SECRET, which acts for the plan's owners. */
type Caller = { plan: SyncPlan; email: string | null };

const PLAN = "id,name,budget_usd,currency,start_date,end_date";
const bearer = (req: Request) => (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();

function hasSecret(given: string) {
  const secret = Buffer.from(process.env.SYNC_SECRET ?? "");
  const mine = Buffer.from(given);
  return secret.length >= 16 && mine.length === secret.length && timingSafeEqual(mine, secret);
}

/**
 * Who is calling: SYNC_SECRET, or a key somebody made for themselves in the app (0019). A key names
 * its plan and its person, and stops working once they can't edit that plan. Null means neither.
 */
async function callerOf(sb: SupabaseClient, req: Request): Promise<Caller | null> {
  const given = bearer(req);
  if (hasSecret(given)) return { plan: await syncPlan(sb), email: null };
  if (!/^gst_[0-9a-f]{64}$/.test(given)) return null;
  const hash = createHash("sha256").update(given).digest("hex");
  const { data: key } = await sb.from("sync_keys").select("plan_id,email").eq("key_hash", hash).maybeSingle();
  if (!key) return null;
  const { data: member } = await sb.from("plan_members").select("role").eq("plan_id", key.plan_id).eq("email", key.email).maybeSingle();
  if (!member || member.role === "viewer") return null;
  const { data: plan } = await sb.from("plans").select(PLAN).eq("id", key.plan_id).maybeSingle();
  return plan ? { plan: plan as SyncPlan, email: key.email as string } : null;
}

/**
 * Which plan the sync that uses SYNC_SECRET writes to. Other people have their own plans now, so
 * this must never guess: SYNC_PLAN_ID names it, and the only case left where guessing is safe is a
 * database with exactly one plan in it.
 */
async function syncPlan(sb: SupabaseClient): Promise<SyncPlan> {
  const pinned = process.env.SYNC_PLAN_ID;
  if (pinned) {
    const { data, error } = await sb.from("plans").select(PLAN).eq("id", pinned).maybeSingle();
    if (error) throw new SyncError(`Couldn't read the plan: ${error.message}`);
    if (!data) throw new SyncError("SYNC_PLAN_ID doesn't match any plan");
    return data as SyncPlan;
  }
  const { data, error } = await sb.from("plans").select(PLAN).limit(2);
  if (error) throw new SyncError(`Couldn't read the plan: ${error.message}`);
  if (!data || data.length !== 1) {
    throw new SyncError(`There are ${data?.length ?? 0} plans — set SYNC_PLAN_ID to say which one the sync writes to`);
  }
  return data[0] as SyncPlan;
}

/**
 * The plans a sync-made row may live in (`syncReach` decides), and the dated trips shared with
 * friends where a new booking may be filed. Looking only there means nobody else's rows can be
 * mistaken for this sync's own. A failed read stops the run: with plans missing, bookings already in
 * them would be added twice, and with shared trips missing, a new one would be filed in the wrong plan.
 */
async function reachOf(sb: SupabaseClient, { plan, email }: Caller) {
  let people = email ? [email] : [];
  if (!email) {
    const { data, error } = await sb.from("plan_members").select("email").eq("plan_id", plan.id).eq("role", "owner");
    if (error) throw new SyncError(`Couldn't read who is on the plan: ${error.message}`);
    people = data.map((o) => (o.email as string).toLowerCase());
  }
  if (!people.length) return { mine: [plan.id], people, shared: [] as SharedTrip[], isGroup: false };
  const { data: memberships, error } = await sb.from("plan_members").select("plan_id,role").in("email", people);
  if (error) throw new SyncError(`Couldn't read the plans: ${error.message}`);
  // plans is read with * so this works before 0010 added `kind` (there are simply no group plans then).
  const ids = [...new Set([plan.id, ...memberships.map((m) => m.plan_id as string)])];
  const { data: plans, error: plansError } = await sb.from("plans").select("*").in("id", ids);
  if (plansError) throw new SyncError(`Couldn't read the plans: ${plansError.message}`);
  const groupIds = new Set(plans.filter((p) => p.kind === "group").map((p) => p.id as string));
  const { mine, groups } = syncReach(plan.id, memberships as { plan_id: string; role: string }[], groupIds);

  let shared: SharedTrip[] = [];
  const others = groups.filter((id) => id !== plan.id);
  if (others.length) {
    const { data: trips, error: tripsError } = await sb.from("trips").select("plan_id,id,title,start_date,end_date,place").in("plan_id", others);
    if (tripsError) throw new SyncError(`Couldn't read the shared trips: ${tripsError.message}`);
    shared = trips as SharedTrip[];
  }
  return { mine, people, shared, isGroup: groupIds.has(plan.id) };
}

/** Google Calendar shows one person's plans, so somebody else's sync only touches it if it reaches one of them. */
async function pushFor(sb: SupabaseClient, caller: Caller, mine: string[]) {
  if (caller.email) {
    if (!calendarConfigured()) return null;
    const { ids } = await calendarPlans(sb);
    if (!mine.some((id) => ids.includes(id))) return null;
  }
  const result = await pushCalendar(sb);
  return caller.email ? null : result;
}

/** What the sync needs in order to dedupe: which emails it has seen, and what the plan already holds. */
export async function GET(req: Request) {
  const sb = admin();
  if (!sb) return json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, 500);
  try {
    const caller = await callerOf(sb, req);
    if (!caller) return json({ error: "Unauthorized" }, 401);
    const { plan } = caller;
    const { shared } = await reachOf(sb, caller);
    const [trips, bookings, status] = await Promise.all([
      sb.from("trips").select("id,title,kind,status,start_date,end_date,place,schengen").eq("plan_id", plan.id),
      sb.from("bookings").select("id,title,type,status,date,end_date,trip_id,source").eq("plan_id", plan.id),
      sb.from("sync_status").select("last_run,added,updated,review,last_error,processed_ids").eq("plan_id", plan.id).maybeSingle(),
    ]);
    if (trips.error || bookings.error) return json({ error: trips.error?.message ?? bookings.error?.message }, 500);
    return json({
      plan,
      trips: trips.data ?? [],
      bookings: bookings.data ?? [],
      sync: status.data ?? null,
      // Trips shared with friends. A new booking dated during one is filed there automatically,
      // so the sync needn't do anything with these; they're here so it knows they exist.
      sharedTrips: shared,
    });
  } catch (e) {
    return json({ error: e instanceof SyncError ? e.message : "Unexpected error" }, 400);
  }
}

/** Takes { trips, bookings, processedIds, lastError } and reports what it actually did. */
export async function POST(req: Request) {
  const sb = admin();
  if (!sb) return json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, 500);

  let caller: Caller | null;
  try {
    caller = await callerOf(sb, req);
  } catch (e) {
    return json({ error: e instanceof SyncError ? e.message : "Unexpected error" }, 400);
  }
  if (!caller) return json({ error: "Unauthorized" }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }

  try {
    const { plan } = caller;
    const trips = rowsOf(body.trips, "trips").map((t) => normalizeTrip(t, plan.id));
    const { mine, people, shared, isGroup } = await reachOf(sb, caller);
    const bookings = rowsOf(body.bookings, "bookings").map((b) => normalizeBooking(b, plan.id));

    // Trips: only ever created, never changed — dates and names are for people to edit.
    let tripsAdded = 0;
    if (trips.length) {
      // Looked up across the owner's plans: a trip shared with friends (0010) now lives in its
      // group plan, and must not be recreated here.
      const { data: have, error: haveError } = await sb.from("trips").select("id").in("plan_id", mine).in("id", trips.map((t) => t.id));
      if (haveError) return json({ error: `Couldn't read trips: ${haveError.message}` }, 500);
      const known = new Set(have.map((r) => r.id as string));
      const fresh = trips.filter((t) => !known.has(t.id));
      if (fresh.length) {
        const { error } = await sb.from("trips").insert(fresh);
        if (error) return json({ error: `Couldn't add trips: ${error.message}` }, 500);
        tripsAdded = fresh.length;
      }
    }

    // A booking may be filed under any trip that exists, including ones made by hand; an id that
    // matches nothing is dropped rather than failing the batch, so the booking still lands.
    const { data: allTrips, error: kindsError } = await sb.from("trips").select("id,kind").eq("plan_id", plan.id);
    if (kindsError) return json({ error: `Couldn't read trips: ${kindsError.message}` }, 500);
    const tripKinds = new Map(allTrips.map((t) => [t.id as string, t.kind as TripKind]));
    let unfiled = 0;
    const touched = new Set([plan.id]);
    // A booking that happens during a trip shared with friends goes into that trip's plan, so the
    // others see it too. Only the plan and trip change; whether it is new is decided below exactly
    // as before, and one already in the database stays where it is.
    const toShared = new Set<string>();
    for (const b of bookings) {
      const target = sharedTripFor(b, shared, tripKinds);
      if (target) {
        b.plan_id = target.plan_id;
        b.trip_id = target.id;
        toShared.add(b.id);
      } else if (b.trip_id && !tripKinds.has(b.trip_id)) {
        b.trip_id = null;
        unfiled++;
      }
    }

    let added = 0;
    let sharedAdded = 0;
    let updated = 0;
    let skipped = 0;
    if (bookings.length) {
      // Across the owner's plans, like trips above: a booking moved into a shared trip is still
      // updated where it now lives, rather than being added again to this plan.
      const { data: have, error } = await sb
        .from("bookings")
        .select("id,source,plan_id")
        .in("plan_id", mine)
        .in("id", bookings.map((b) => b.id));
      if (error) return json({ error: `Couldn't read bookings: ${error.message}` }, 500);
      // The same id in two of their plans: the one in this plan, set last, wins.
      have?.sort((x, y) => Number(x.plan_id === plan.id) - Number(y.plan_id === plan.id));
      const known = new Map((have ?? []).map((r) => [r.id as string, r.source as string]));
      const home = new Map((have ?? []).map((r) => [r.id as string, r.plan_id as string]));

      for (const b of bookings) touched.add(home.get(b.id) ?? b.plan_id);

      const fresh = bookings.filter((b) => !known.has(b.id));
      if (fresh.length) {
        const { error: insertError } = await sb.from("bookings").insert(fresh);
        if (insertError) return json({ error: `Couldn't add bookings: ${insertError.message}` }, 500);
        added = fresh.length;
        // Mark whose sync it is as on each booking in a shared trip, so friends can see whose it is.
        // Best effort: a failure here mustn't undo bookings that were saved.
        const onIt = fresh
          .filter((b) => isGroup || toShared.has(b.id))
          .flatMap((b) => people.map((email) => ({ plan_id: b.plan_id, booking_id: b.id, email })));
        if (onIt.length) await sb.from("booking_people").upsert(onIt, { onConflict: "plan_id,booking_id,email", ignoreDuplicates: true });
        sharedAdded = fresh.filter((b) => toShared.has(b.id)).length;
      }

      for (const b of bookings.filter((x) => known.has(x.id))) {
        // Someone took this booking over by hand: leave it exactly as they left it.
        if (known.get(b.id) !== SYNC_SOURCE) {
          skipped++;
          continue;
        }
        const { error: updateError } = await sb
          .from("bookings")
          .update(updatableFields(b))
          .eq("plan_id", home.get(b.id) ?? plan.id)
          .eq("id", b.id)
          .eq("source", SYNC_SOURCE);
        if (updateError) return json({ error: `Couldn't update ${b.id}: ${updateError.message}` }, 500);
        updated++;
      }
    }

    // Unread, the ids already seen would be overwritten below. Running again is safe: what was added is found.
    const { data: previous, error: previousError } = await sb.from("sync_status").select("processed_ids").eq("plan_id", plan.id).maybeSingle();
    if (previousError) return json({ error: `Couldn't read the last run: ${previousError.message}` }, 500);
    const seen = processedIds(previous?.processed_ids, body.processedIds);
    const { error: statusError } = await sb.from("sync_status").upsert(
      {
        plan_id: plan.id,
        last_run: new Date().toISOString(),
        added: added + tripsAdded,
        updated,
        review: bookings.filter((b) => b.status === "review").length,
        last_error: typeof body.lastError === "string" ? body.lastError.slice(0, 500) : "",
        processed_ids: seen,
      },
      { onConflict: "plan_id" },
    );
    if (statusError) return json({ error: `Couldn't record the run: ${statusError.message}` }, 500);

    // So the app can say when this person's own sync last ran; sync_status is the plan's.
    if (caller.email) await sb.from("sync_keys").update({ last_used: new Date().toISOString() }).eq("plan_id", plan.id).eq("email", caller.email);

    // Google Calendar too, when one is set up. Its trouble is reported, never the sync's failure:
    // the bookings are saved by now. Running it daily also catches anything a save missed.
    const calendar = await pushFor(sb, caller, mine).catch((e) => (caller.email ? null : { error: e instanceof Error ? e.message : "Google Calendar failed" }));
    // People's own calendars too, once the sync has its answer: all of them after the daily sync, or
    // after somebody else's, the ones showing a plan it touched.
    after(async () => {
      if (!caller.email) return pushPeople(sb);
      for (const id of touched) await pushPeople(sb, id);
    });

    return json({ ...(calendar ? { calendar } : {}), added, sharedAdded, updated, skipped, tripsAdded, unfiled, review: bookings.filter((b) => b.status === "review").length, remembered: seen.length, limit: MAX_PROCESSED_IDS });
  } catch (e) {
    return json({ error: e instanceof SyncError ? e.message : "Unexpected error" }, 400);
  }
}
