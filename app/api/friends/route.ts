/**
 * Your friends, and for those who accepted, the country they're in and how many they've been to.
 *
 * It reads with the service key because friends can't read each other's trips, and it has to stay
 * that way: only the finished country and count leave here, never a trip, a date or a place. The
 * caller proves who they are with their Supabase session, and sees only their own friendships.
 *
 * POST, though it only reads: the service worker answers GETs from its cache first.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { travelsOn, whereabouts, type FriendsReply } from "@/lib/friends";
import { dayNum } from "@/lib/logic";
import type { CountryMark, MemberRole, PlanKind, Profile, Trip } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

const PAGE = 1000;
/** Every row whose `column` is in `values`. Supabase hands back 1,000 at most, and a cut-off list would miscount. */
async function allIn<T>(sb: SupabaseClient, table: string, columns: string, column: string, values: string[], order: string[]): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < values.length; i += 100) {
    for (let from = 0; ; from += PAGE) {
      let q = sb.from(table).select(columns).in(column, values.slice(i, i + 100));
      for (const o of order) q = q.order(o);
      const { data, error } = await q.range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...(data as T[]));
      if (data.length < PAGE) break;
    }
  }
  return rows;
}

type Row = { id: string; requester: string; addressee: string; by_username: boolean; accepted_at: string | null };

export async function POST(req: Request) {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, 500);
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = token ? await sb.auth.getUser(token) : { data: { user: null } };
  const me = who.user?.email?.toLowerCase();
  if (!me) return json({ error: "Sign in first" }, 401);

  // The caller's own date, since the server's may differ. Any other day would be asking where
  // someone was or will be, so it must be a day it is somewhere in the world right now.
  const utc = new Date().toISOString().slice(0, 10);
  const body = (await req.json().catch(() => null)) as { today?: unknown } | null;
  const asked = typeof body?.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : utc;
  const today = Math.abs(dayNum(asked) - dayNum(utc)) <= 1 ? asked : utc;

  try {
    const columns = "id,requester,addressee,by_username,accepted_at";
    const [asker, askedOf] = await Promise.all([
      allIn<Row>(sb, "friendships", columns, "requester", [me], ["id"]),
      allIn<Row>(sb, "friendships", columns, "addressee", [me], ["id"]),
    ]);
    const rows = [...asker, ...askedOf];
    const other = (r: Row) => (r.requester === me ? r.addressee : r.requester);
    const friends = rows.filter((r) => r.accepted_at);
    const emails = friends.map(other);

    const [profiles, members] = await Promise.all([
      allIn<Profile>(sb, "profiles", "email,display_name,photo,username", "email", [me, ...rows.map(other)], ["email"]),
      allIn<{ plan_id: string; email: string; role: MemberRole; plans: { kind?: PlanKind } | null }>(
        sb, "plan_members", "plan_id,email,role,plans(kind)", "email", emails, ["plan_id", "email"],
      ),
    ]);
    const theirs = members.filter((m) => travelsOn(m.role, m.plans?.kind));
    const planIds = [...new Set(theirs.map((m) => m.plan_id))];
    const [trips, marks] = await Promise.all([
      allIn<Trip>(sb, "trips", "plan_id,id,title,place,kind,status,start_date,end_date", "plan_id", planIds, ["plan_id", "id"]),
      allIn<CountryMark>(sb, "country_marks", "plan_id,code,mark", "plan_id", planIds, ["plan_id", "code"]),
    ]);

    const person = (r: Row) => {
      const email = other(r);
      const p = profiles.find((x) => x.email === email);
      return { id: r.id, name: p?.display_name || email.split("@")[0], username: p?.username ?? null, email: p?.username ? null : email, photo: p?.photo ?? null };
    };
    const reply: FriendsReply = {
      on: true,
      username: profiles.find((p) => p.email === me)?.username ?? null,
      friends: friends
        .map((r) => {
          const plans = new Set(theirs.filter((m) => m.email === other(r)).map((m) => m.plan_id));
          return { ...person(r), ...whereabouts(trips.filter((t) => plans.has(t.plan_id)), marks.filter((m) => plans.has(m.plan_id)), today) };
        })
        .sort((a, b) => Number(b.travelling) - Number(a.travelling) || a.name.localeCompare(b.name)),
      incoming: askedOf.filter((r) => !r.accepted_at).map(person),
      // They haven't said yes, so no name, photo, or email the caller didn't type themselves.
      outgoing: asker
        .filter((r) => !r.accepted_at)
        .map((r) => {
          const username = r.by_username ? person(r).username : null;
          return { id: r.id, label: r.by_username ? (username ? `@${username}` : "Someone who has since dropped their username") : r.addressee };
        }),
    };
    return json(reply);
  } catch (e) {
    // The table isn't there: 0016 hasn't run, so the app shows no Friends tab.
    const code = (e as { code?: string })?.code;
    if (code === "42P01" || code === "PGRST205") return json({ on: false });
    console.error("friends", e);
    return json({ error: "Couldn't load your friends." }, 502);
  }
}
