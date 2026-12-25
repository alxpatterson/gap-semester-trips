"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { getSupabase } from "@/lib/supabase";
import { planCurrencies } from "@/lib/fx";
import { canEditPlan, fmtRange, guessBookingType, initialAnchor, localToday, money, MONTHS, planRange, type CalView } from "@/lib/logic";
import { countryVisits, schengenOf } from "@/lib/places";
import type { Booking, BookingPerson, Category, CountryMark, Expense, MarkKind, Member, MemberRole, Plan, PlanKind, Profile, SyncStatus, Task, Trip, TripNote } from "@/lib/types";
import { nameOf } from "@/lib/split";
import BudgetPanel, { BudgetChip } from "./BudgetPanel";
import CalendarFeed from "./CalendarFeed";
import GmailSync, { useSyncKey } from "./GmailSync";
import { catchUpMyCalendar, CONNECT_OUTCOME, syncGoogleCalendar } from "./gcalClient";
import GoogleCalendar from "./GoogleCalendar";
import Bookings, { type CategoryFilter, type StatusFilter } from "./Bookings";
import Tasks from "./Tasks";
import { CalendarPanel, HomeWeek, TripRail } from "./Calendar";
import { BookingDetail, BookingRows, TripDetail } from "./Details";
import { BookingForm, PlanForm, TripForm, type BookingInput, type PlanInput, type TripInput } from "./Forms";
import Friends, { FriendsSettings, useFriends } from "./Friends";
import ImportPlan from "./ImportPlan";
import InstallHint from "./InstallHint";
import { widenedRange, type Imported } from "@/lib/import";
import MapTab from "./MapTab";
import { squarePhoto } from "./photo";
import PickUsername from "./PickUsername";
import { PlanSheet, type SheetChanges } from "./PlanSheet";
import { Onboarding, SetupNeeded, SignIn } from "./SignIn";
import { Balances, BookingPeople, ExpenseDetail, ExpenseForm, ProfileForm, TripSocial, type ExpenseInput } from "./Social";
import { addTicket } from "./ticketFiles";
import { dropTickets, forgetTickets, keepTicket } from "./ticketStore";
import { loadTickets, NO_TICKETS, TicketList, TicketView, useTicketCopies, type Tickets } from "./Tickets";
import { Face, Sheet, Skeleton, useToast } from "./ui";

/** Several bookings opened together, from one cell of the Home plan table. */
type BookingList = { title: string; ids: string[] };

type View =
  // `mid` draws the sheet as a dialog in the middle of the screen: what the Home plan table opens.
  | { kind: "trip"; id: string; mid?: boolean }
  // `back` is the trip a booking was opened from, so its sheet can offer a way back to it.
  // `list` is the same for a booking opened from the plan table's list of several.
  | { kind: "booking"; id: string; back?: string; list?: BookingList; mid?: boolean }
  // `from` is the booking's own view, to go back to as it was.
  | { kind: "ticket"; id: string; from: Extract<View, { kind: "booking" }> }
  | ({ kind: "bookings" } & BookingList)
  | { kind: "trip-form"; trip?: Partial<Trip> }
  | { kind: "booking-form"; booking?: Partial<Booking>; back?: string }
  | { kind: "people" }
  | { kind: "friends-settings" }
  | { kind: "day-pick"; start: string; end: string }
  | { kind: "country"; code: string }
  | { kind: "new-plan" }
  | { kind: "import" }
  | { kind: "gmail-sync" }
  | { kind: "expense"; id: string }
  | { kind: "expense-form"; expense?: Partial<Expense> }
  | null;

/** Everything for doing a trip with friends (0010). Absent from caches saved before it existed. */
type Social = {
  on: boolean; // false until the 0010 tables exist, which hides every control that would write to them
  members: Member[];
  profiles: Profile[];
  photos?: boolean; // false until profiles.photo exists (0015), which hides the photo buttons
  expenses: Expense[];
  people: BookingPerson[];
  notes: TripNote[];
  sharedTrips: Trip[]; // trips from group plans you're on, shown on your own calendar
};
const NO_SOCIAL: Social = { on: false, members: [], profiles: [], expenses: [], people: [], notes: [], sharedTrips: [] };

/** Countries marked by hand (0012). Like the social tables, off until the migration has run. */
type Marks = { on: boolean; rows: CountryMark[] };
const NO_MARKS: Marks = { on: false, rows: [] };

/** Which trips the map counts: just this one, or every trip this person is on. */
export type MapScope = "plan" | "all";

/** Trips and marks from every trip you're on, which is what the map's All view counts. */
type Everywhere = { trips: Trip[]; marks: CountryMark[] };
const NOWHERE: Everywhere = { trips: [], marks: [] };

type Cache = {
  plan: Plan;
  trips: Trip[];
  bookings: Booking[];
  tasks: Task[];
  sync: SyncStatus | null;
  social?: Social;
  marks?: Marks;
  everywhere?: Everywhere;
  tickets?: Tickets; // the list; the files are in ticketStore.ts
  savedAt: string;
};
type Membership = { plan_id: string; role: MemberRole; name: string; kind: PlanKind };

const cacheKey = (planId: string) => `gst:cache:${planId}`;
const readCache = (planId: string): Cache | null => {
  try {
    const raw = localStorage.getItem(cacheKey(planId));
    return raw ? (JSON.parse(raw) as Cache) : null;
  } catch {
    return null;
  }
};
const writeCache = (c: Cache) => {
  try {
    localStorage.setItem(cacheKey(c.plan.id), JSON.stringify(c));
  } catch {}
};

export default function TripApp() {
  const [sb, setSb] = useState<SupabaseClient | null | undefined>(undefined);
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    const client = getSupabase();
    setSb(client);
    if (!client) return;
    client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (sb === undefined || session === undefined) return null;
  if (sb === null) return <SetupNeeded />;
  if (!session) return <SignIn sb={sb} />;
  return (
    // Keyed by account, so signing in as someone else on this device asks them too.
    <PickUsername key={session.user.id} sb={sb} session={session}>
      <PlanLoader sb={sb} email={session.user.email ?? ""} />
    </PickUsername>
  );
}

function PlanLoader({ sb, email }: { sb: SupabaseClient; email: string }) {
  const [planId, setPlanId] = useState<string | null | undefined>(() => {
    try {
      return localStorage.getItem("gst:plan") || undefined;
    } catch {
      return undefined;
    }
  });
  const [role, setRole] = useState<MemberRole | null>(() => {
    try {
      return (localStorage.getItem("gst:role") as MemberRole | null) ?? null;
    } catch {
      return null;
    }
  });
  // Someone can own one trip and be a guest on a friend's, so keep the whole list for the picker.
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    sb.from("plan_members")
      // plans(*) rather than naming columns, so this works before and after 0010 added `kind`.
      .select("plan_id,role,plans(*)")
      .ilike("email", email)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) return; // Offline: keep the cached plan id and role, if any.
        const rows: Membership[] = (data ?? []).map((r) => {
          const p = r.plans as { name?: string; kind?: PlanKind } | null;
          return { plan_id: r.plan_id as string, role: r.role as MemberRole, name: p?.name ?? "Trip", kind: p?.kind ?? "personal" };
        });
        // Your own trip first, so that's what opens; then other people's; shared trips last.
        const rank = (m: Membership) => (m.kind === "group" ? 2 : m.role === "owner" ? 0 : 1);
        rows.sort((a, b) => rank(a) - rank(b));
        setMemberships(rows);
        let chosen = rows.find((r) => r.plan_id === localStorage.getItem("gst:plan")) ?? rows[0];
        setPlanId(chosen?.plan_id ?? null);
        setRole(chosen?.role ?? null);
        try {
          if (chosen) {
            localStorage.setItem("gst:plan", chosen.plan_id);
            localStorage.setItem("gst:role", chosen.role);
          } else {
            localStorage.removeItem("gst:plan");
            localStorage.removeItem("gst:role");
          }
        } catch {}
      });
    return () => {
      cancelled = true;
    };
  }, [sb, email, reload]);

  const pick = (id: string) => {
    const m = memberships.find((x) => x.plan_id === id);
    if (!m) return;
    setPlanId(m.plan_id);
    setRole(m.role);
    try {
      localStorage.setItem("gst:plan", m.plan_id);
      localStorage.setItem("gst:role", m.role);
    } catch {}
  };

  if (planId === undefined) return null;
  if (planId === null) return <Onboarding sb={sb} email={email} onCreated={() => setReload((n) => n + 1)} />;
  // After a trip is shared: remember the new plan as the one to open, then reload the list.
  const plansChanged = (openId: string) => {
    try {
      localStorage.setItem("gst:plan", openId);
    } catch {}
    setReload((n) => n + 1);
  };
  return <PlanView sb={sb} planId={planId} email={email} role={role} memberships={memberships} onPickPlan={pick} onPlansChanged={plansChanged} />;
}

function PlanView({
  sb,
  planId,
  email,
  role,
  memberships,
  onPickPlan,
  onPlansChanged,
}: {
  sb: SupabaseClient;
  planId: string;
  email: string;
  role: MemberRole | null;
  memberships: Membership[];
  onPickPlan: (id: string) => void;
  onPlansChanged: (openId: string) => void;
}) {
  const cached = useMemo(() => readCache(planId), [planId]);
  const [plan, setPlan] = useState<Plan | null>(cached?.plan ?? null);
  const [trips, setTrips] = useState<Trip[]>(cached?.trips ?? []);
  const [bookings, setBookings] = useState<Booking[]>(cached?.bookings ?? []);
  const [tasks, setTasks] = useState<Task[]>(cached?.tasks ?? []);
  const [sync, setSync] = useState<SyncStatus | null>(cached?.sync ?? null);
  const [social, setSocial] = useState<Social>(cached?.social ?? NO_SOCIAL);
  const [marks, setMarks] = useState<Marks>(cached?.marks ?? NO_MARKS);
  const [everywhere, setEverywhere] = useState<Everywhere>(cached?.everywhere ?? NOWHERE);
  const [tickets, setTickets] = useState<Tickets>(cached?.tickets ?? NO_TICKETS);
  const [loaded, setLoaded] = useState(!!cached);
  const [stale, setStale] = useState<string | null>(null); // savedAt of the offline copy being shown
  const [online, setOnline] = useState(true);

  // Another trip was opened: show its own saved copy, or nothing, until it loads, never the last
  // one's data under the new one's id. Where you are in the app (tab, open sheet) stays as it was.
  const [shownPlan, setShownPlan] = useState(planId);
  if (shownPlan !== planId) {
    setShownPlan(planId);
    setPlan(cached?.plan ?? null);
    setTrips(cached?.trips ?? []);
    setBookings(cached?.bookings ?? []);
    setTasks(cached?.tasks ?? []);
    setSync(cached?.sync ?? null);
    setSocial(cached?.social ?? NO_SOCIAL);
    setMarks(cached?.marks ?? NO_MARKS);
    setTickets(cached?.tickets ?? NO_TICKETS);
    setLoaded(!!cached);
    setStale(null);
  }
  const openPlan = useRef(planId);
  useLayoutEffect(() => {
    openPlan.current = planId;
  }, [planId]);

  const today = localToday();
  const [tab, setTab] = useState<"home" | "cal" | "map" | "book" | "friends">("home");
  const [calView, setCalView] = useState<CalView>("month");
  const [anchor, setAnchor] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [view, setView] = useState<View>(null);
  const [saving, setSaving] = useState(false);
  const { toast, node: toastNode } = useToast();
  const syncKey = useSyncKey(sb, planId, email);
  const { data: friends, load: loadFriends } = useFriends(sb, email.toLowerCase());

  // Group plans to pull trips from — only onto a personal plan, never from a group plan into another.
  const groupIds = useMemo(
    () => memberships.filter((m) => m.kind === "group" && m.plan_id !== planId).map((m) => m.plan_id),
    [memberships, planId],
  );
  const groupKey = groupIds.join(",");
  // Every trip this person is on, their own and other people's — the map can count across them all.
  const everyKey = useMemo(() => memberships.map((m) => m.plan_id).sort().join(","), [memberships]);

  const memberOf = useMemo(() => (everyKey ? everyKey.split(",") : []), [everyKey]);
  const copies = useTicketCopies(sb, tickets, memberOf, online);

  const load = useCallback(async () => {
    const [p, t, b, k, s, social, cm, every, tk] = await Promise.all([
      // Every column, rather than a list: the calendar token arrived in 0008, and naming a column
      // the database doesn't have yet would fail the whole load on a deploy that got there first.
      sb.from("plans").select("*").eq("id", planId).single(),
      sb.from("trips").select("*").eq("plan_id", planId),
      sb.from("bookings").select("*").eq("plan_id", planId),
      sb.from("tasks").select("*").eq("plan_id", planId),
      sb.from("sync_status").select("plan_id,last_run,added,updated,review,last_error").eq("plan_id", planId).maybeSingle(),
      loadSocial(sb, planId, groupKey ? groupKey.split(",") : []),
      // Tolerated missing, like the social tables: no table, no marking buttons, same map as before.
      sb.from("country_marks").select("*").eq("plan_id", planId),
      loadEverywhere(sb, everyKey ? everyKey.split(",") : [planId]),
      loadTickets(sb, [planId, ...(groupKey ? groupKey.split(",") : [])], readCache(planId)?.tickets),
    ]);
    // A slow answer for the trip that was open before mustn't land on this one.
    if (openPlan.current !== planId) return;
    if (p.error || t.error || b.error) {
      setStale(readCache(planId)?.savedAt ?? null);
      setLoaded(true);
      return;
    }
    const next: Cache = {
      plan: p.data as Plan,
      trips: (t.data ?? []) as Trip[],
      bookings: ((b.data ?? []) as Booking[]).map((x) => ({ ...x, cost: Number(x.cost) || 0 })),
      tasks: (k.data ?? []) as Task[],
      sync: (s.data as SyncStatus | null) ?? null,
      social,
      marks: { on: !cm.error, rows: (cm.data ?? []) as CountryMark[] },
      everywhere: every,
      tickets: { ...tk, read: [] },
      savedAt: new Date().toISOString(),
    };
    setPlan(next.plan);
    setTrips(next.trips);
    setBookings(next.bookings);
    setTasks(next.tasks);
    setSync(next.sync);
    setSocial(social);
    setMarks(next.marks!);
    setEverywhere(every);
    setTickets(tk);
    setStale(null);
    setLoaded(true);
    writeCache(next);
  }, [sb, planId, groupKey, everyKey]);

  // Initial load, live updates from Supabase (your edits, your girlfriend's, and the Gmail sync), and refresh on reconnect.
  useEffect(() => {
    load();
    const channel = sb
      .channel(`plan-${planId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "trips", filter: `plan_id=eq.${planId}` }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `plan_id=eq.${planId}` }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks", filter: `plan_id=eq.${planId}` }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "sync_status", filter: `plan_id=eq.${planId}` }, () => load())
      .subscribe();
    const goOnline = () => {
      setOnline(true);
      load();
    };
    const goOffline = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      sb.removeChannel(channel);
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sb, planId, load]);

  // The 0010 tables get their own channel, opened only once they're known to exist, so a database
  // without them can't break live updates for everything else.
  useEffect(() => {
    if (!social.on) return;
    const channel = sb.channel(`plan-${planId}-social`);
    for (const table of ["expenses", "booking_people", "trip_notes"])
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `plan_id=eq.${planId}` }, () => load());
    channel.subscribe();
    return () => {
      sb.removeChannel(channel);
    };
  }, [sb, planId, load, social.on]);

  // Marks get their own channel, opened only once the table is known to exist, so that a
  // database without it can't break live updates for everything else.
  useEffect(() => {
    if (!marks.on) return;
    const channel = sb
      .channel(`plan-${planId}-marks`)
      .on("postgres_changes", { event: "*", schema: "public", table: "country_marks", filter: `plan_id=eq.${planId}` }, () => load())
      .subscribe();
    return () => {
      sb.removeChannel(channel);
    };
  }, [sb, planId, load, marks.on]);

  // The same for tickets (0023).
  useEffect(() => {
    if (!tickets.on) return;
    const channel = sb
      .channel(`plan-${planId}-tickets`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tickets", filter: `plan_id=eq.${planId}` }, () => load())
      .subscribe();
    return () => {
      sb.removeChannel(channel);
    };
  }, [sb, planId, load, tickets.on]);

  const range = useMemo(() => planRange(plan, today), [plan, today]);
  // The window isn't known until the plan loads, so settle the opening day once it is.
  const day = anchor ?? initialAnchor(today, range);
  // With no plan on screen there is nothing to edit: it is still loading, or it couldn't be read.
  const canEdit = !!plan && canEditPlan(role, online, !!stale);
  const isGroup = plan?.kind === "group";
  const me = email.toLowerCase();
  // Your calendar, the trip list and the Schengen count include trips you're on in shared plans.
  const allTrips = useMemo(() => [...trips, ...social.sharedTrips], [trips, social.sharedTrips]);
  const sharedIn = useMemo<Record<string, string>>(
    () => ({
      ...Object.fromEntries(social.sharedTrips.map((t) => [t.id, memberships.find((m) => m.plan_id === t.plan_id)?.name ?? "a shared trip"])),
      ...(isGroup ? Object.fromEntries(trips.map((t) => [t.id, plan?.name ?? "this shared trip"])) : {}),
    }),
    [social.sharedTrips, memberships, isGroup, trips, plan?.name],
  );
  // What the Map tab draws. The open country is held in the View union like every other
  // selection, but its card is drawn on the map itself rather than in the sheet.
  // The map counts either this trip (plus anything shared into it) or every trip you're on.
  const [mapScope, setMapScope] = useState<MapScope>("plan");
  const map = useMemo(() => {
    const trips = mapScope === "all" ? everywhere.trips : allTrips;
    const seen = mapScope === "all" ? everywhere.marks : marks.rows;
    return countryVisits(trips, today, seen);
  }, [mapScope, everywhere, allTrips, marks.rows, today]);
  const goal = social.profiles.find((x) => x.email === me)?.countries_goal ?? null;
  const withFriends = social.on && social.members.length > 1;
  const people = withFriends ? social.members.map((m) => ({ email: m.email.toLowerCase(), label: m.email.toLowerCase() === me ? "Me" : nameOf(m.email, social.profiles) })) : [];
  // A group plan is created with no budget; showing "$0 left" there would only confuse.
  const showBudget = !!plan && !(isGroup && !(Number(plan.budget_usd) > 0));

  // ---------- Writes ----------
  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setSaving(true);
    const { error } = await fn();
    setSaving(false);
    if (error) {
      toast(online ? `Couldn't save: ${error.message}` : "You're offline, so changes can't be saved");
      return false;
    }
    toast(ok);
    await load();
    return true;
  };

  /**
   * Bring Google Calendar up to date after a trip or booking changes (lib/gcal-push.ts). Not
   * waited for: the save is already done, and anything missed is caught by the next one. Problems
   * show under Trip settings, where the calendar is.
   */
  const pushCalendar = () => void syncGoogleCalendar(sb, planId).catch(() => {});

  // Back from connecting a calendar at Google: say how it went, and tidy the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("gcal");
    if (outcome) {
      url.searchParams.delete("gcal");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      if (CONNECT_OUTCOME[outcome]) toast(CONNECT_OUTCOME[outcome]);
    }
    catchUpMyCalendar(sb, planId).catch(() => {});
  }, [sb, planId, toast]);

  const saveTrip = async (data: TripInput, id?: string) => {
    const done = await run(
      () => (id ? sb.from("trips").update(data).eq("plan_id", planId).eq("id", id) : sb.from("trips").insert({ ...data, plan_id: planId, id: crypto.randomUUID() })),
      id ? "Trip saved" : "Trip added",
    );
    if (!done) return;
    pushCalendar();
    if (data.start_date) setAnchor(data.start_date);
    setView(id ? { kind: "trip", id } : null);
  };

  // ---------- The Home sheet: changes confirmed together, written in one go ----------
  // A new Where also sets Schengen when a country can be read from it, so a trip typed in there
  // never counts the wrong way toward the 90 days; with none, the flag is left as it was. A new
  // trip whose place can't be read counts as Schengen: overcounting warns early, undercounting
  // doesn't warn at all. A booking typed into a row is to book, dated with the trip as it will be.
  const applySheet = async ({ patches, bookings: newBookings, trips: newTrips }: SheetChanges) => {
    setSaving(true);
    const failed: string[] = [];
    const write = async (what: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
      const { error } = await fn();
      if (error) failed.push(`${what}: ${error.message}`);
    };
    const after = new Map(trips.map((t) => [t.id, t]));
    for (const { id, patch } of patches) {
      const t = trips.find((x) => x.id === id);
      if (!t) continue;
      const schengen = patch.place !== undefined ? schengenOf({ place: patch.place, title: patch.title ?? t.title }) : null;
      const data = schengen === null ? patch : { ...patch, schengen };
      await write(t.title, () => sb.from("trips").update(data).eq("plan_id", planId).eq("id", id));
      after.set(id, { ...t, ...patch });
    }
    for (const b of newBookings) {
      const t = after.get(b.tripId);
      if (!t) continue;
      const type = guessBookingType(b.column, b.text);
      const data: BookingInput = {
        title: b.text,
        type,
        status: "todo",
        trip_id: t.id,
        date: t.start_date,
        end_date: type === "stay" ? t.end_date : null,
        time: "",
        arrive_time: "",
        provider: "",
        cost: 0,
        confirmation: "",
        link: "",
        notes: "",
        counts_in_budget: true,
      };
      await write(b.text, () => sb.from("bookings").insert({ ...data, plan_id: planId, id: crypto.randomUUID() }));
    }
    for (const t of newTrips) {
      await write(t.title, () =>
        sb.from("trips").insert({
          plan_id: planId,
          id: crypto.randomUUID(),
          title: t.title,
          kind: "weekend",
          status: "idea",
          start_date: t.start_date ?? null,
          end_date: t.end_date ?? null,
          place: t.place ?? "",
          schengen: schengenOf({ place: t.place ?? "", title: t.title }) ?? true,
          notes: "",
        }),
      );
    }
    setSaving(false);
    pushCalendar();
    await load();
    if (failed.length) {
      toast(online ? `Couldn't save ${failed.length === 1 ? failed[0] : `${failed.length} changes (first: ${failed[0]})`}` : "You're offline, so changes can't be saved");
      return false;
    }
    toast("Changes saved");
    return true;
  };

  /** `ret` is the way back of a round trip: a second booking, added in the same insert so it's both or neither. */
  const saveBooking = async (data: BookingInput, id?: string, back?: string, ret?: BookingInput) => {
    const done = await run(
      () =>
        id
          ? sb.from("bookings").update(data).eq("plan_id", planId).eq("id", id)
          : sb.from("bookings").insert((ret ? [data, ret] : [data]).map((b) => ({ ...b, plan_id: planId, id: crypto.randomUUID() }))),
      id ? "Booking saved" : ret ? "Both ways added" : "Booking added",
    );
    if (done) pushCalendar();
    if (done) setView(id ? { kind: "booking", id, back } : back ? { kind: "trip", id: back } : null);
  };

  // assignee is only sent when one is picked, so adding a to-do keeps working before 0010 has run.
  const addTask = (title: string, due: string | null, assignee: string | null) =>
    run(() => sb.from("tasks").insert({ plan_id: planId, id: crypto.randomUUID(), title, due, ...(assignee ? { assignee } : {}) }), "Added");

  const toggleTask = (t: Task) =>
    run(
      () => sb.from("tasks").update({ done: !t.done, done_at: t.done ? null : new Date().toISOString() }).eq("plan_id", planId).eq("id", t.id),
      t.done ? "Back on the list" : "Ticked off",
    );

  const deleteTask = (t: Task) => run(() => sb.from("tasks").delete().eq("plan_id", planId).eq("id", t.id), "Deleted");

  /** Mark a country been, planned or wished for — or clear it. Nothing to do with trips. */
  const setMark = (code: string, mark: MarkKind | null) =>
    run(
      () =>
        mark
          ? sb.from("country_marks").upsert({ plan_id: planId, code, mark }, { onConflict: "plan_id,code" })
          : sb.from("country_marks").delete().eq("plan_id", planId).eq("code", code),
      mark ? "Marked on the map" : "Taken off the map",
    );

  /**
   * A plan from somewhere else (lib/import.ts), after its preview was confirmed. Trips go first,
   * since bookings point at them. If the bookings then fail, the trips stay: importing the same file
   * again finds them and adds only what's missing.
   */
  const importPlan = async (data: Imported) => {
    const oops = (m: string) => {
      setSaving(false);
      toast(online ? `Couldn't import: ${m}` : "You're offline, so changes can't be saved");
      return false;
    };
    setSaving(true);
    const ids = new Map(data.trips.map((t) => [t.key, t.existing ?? crypto.randomUUID()]));
    const fresh = data.trips.filter((t) => !t.existing).map(({ key, existing: _existing, ...t }) => ({ ...t, plan_id: planId, id: ids.get(key)! }));
    const rows = data.bookings.map(({ trip, ...b }) => ({ ...b, plan_id: planId, id: crypto.randomUUID(), trip_id: trip ? ids.get(trip) ?? null : null }));
    // The calendar shows nothing outside the plan's dates, so those move first.
    const wider = widenedRange(range, data);
    if (wider) {
      const { error } = await sb.from("plans").update({ start_date: wider.start, end_date: wider.end }).eq("id", planId);
      if (error) return oops(error.message);
    }
    if (fresh.length) {
      const { error } = await sb.from("trips").insert(fresh);
      if (error) return oops(error.message);
    }
    if (rows.length) {
      const { error } = await sb.from("bookings").insert(rows);
      if (error) {
        await load();
        return oops(error.message);
      }
    }
    pushCalendar();
    await load();
    setSaving(false);
    // Open on the first trip, not on a flight the month before it.
    const earliest = (days: (string | null)[]) => days.filter((d) => d !== null).sort()[0];
    const first = earliest(data.trips.map((t) => t.start_date)) ?? earliest(data.bookings.map((b) => b.date));
    if (first) setAnchor(first);
    setCalView("month");
    setTab("cal");
    setView(null);
    toast("Imported");
    return true;
  };

  /** A whole new trip of your own. No invite code: that is only the gate on a new account. */
  const createPlan = async (data: PlanInput) => {
    setSaving(true);
    const { data: id, error } = await sb.rpc("create_plan", data);
    setSaving(false);
    if (error) return toast(`Couldn't create it: ${error.message}`);
    toast(`${data.plan_name} is ready`);
    setView(null);
    onPlansChanged(id as string);
  };

  /** How many countries you're aiming for. Kept on you, not the trip, so it spans all of them. */
  const saveGoal = (n: number | null) =>
    run(() => sb.from("profiles").upsert({ email: me, countries_goal: n }, { onConflict: "email" }), n ? `Aiming for ${n}` : "Goal cleared");

  const remove = async (table: "trips" | "bookings", id: string) => {
    if (!(await run(() => sb.from(table).delete().eq("plan_id", planId).eq("id", id), "Deleted"))) return;
    pushCalendar();
    setView(null);
  };

  // ---------- Tickets (0023) ----------
  const addTickets = async (bookingId: string, files: File[]) => {
    const failed: string[] = [];
    for (const file of files) {
      const done = await addTicket(sb, planId, bookingId, file);
      if ("error" in done) failed.push(done.error);
      // Kept straight away, so it isn't downloaded again. If that fails, the usual download tries.
      else await keepTicket(done.copy, !!done.copy.pages).catch(() => {});
    }
    if (failed.length < files.length) await load();
    toast(failed[0] ?? (files.length > 1 ? "Tickets added" : "Ticket added"));
  };

  const removeTicket = async (id: string, back: View) => {
    if (!(await run(() => sb.from("tickets").delete().eq("plan_id", planId).eq("id", id), "Ticket removed"))) return;
    dropTickets([id]).catch(() => {});
    setView(back);
  };

  // ---------- Doing it with friends (0010) ----------
  const saveExpense = async (data: ExpenseInput, id?: string) => {
    const done = await run(
      () =>
        id
          ? sb.from("expenses").update(data).eq("plan_id", planId).eq("id", id)
          : sb.from("expenses").insert({ ...data, plan_id: planId, id: crypto.randomUUID() }),
      data.kind === "settlement" ? "Payment recorded" : id ? "Expense saved" : "Expense added",
    );
    if (done) setView(id ? { kind: "expense", id } : null);
  };

  const deleteExpense = async (id: string) => {
    if (await run(() => sb.from("expenses").delete().eq("plan_id", planId).eq("id", id), "Deleted")) setView(null);
  };

  const toggleOnBooking = (bookingId: string, who: string, on: boolean) =>
    run(
      () =>
        on
          ? sb.from("booking_people").insert({ plan_id: planId, booking_id: bookingId, email: who })
          : sb.from("booking_people").delete().eq("plan_id", planId).eq("booking_id", bookingId).eq("email", who),
      on ? "Added to the booking" : "Taken off the booking",
    );

  const addNote = (tripId: string, body: string) =>
    run(() => sb.from("trip_notes").insert({ plan_id: planId, id: crypto.randomUUID(), trip_id: tripId, author: me, body }), "Posted");

  const deleteNote = (id: string) => run(() => sb.from("trip_notes").delete().eq("plan_id", planId).eq("id", id), "Deleted");

  const shareTrip = async (trip: Trip, invitees: string[]) => {
    setSaving(true);
    const { data, error } = await sb.rpc("share_trip", { from_plan: planId, trip: trip.id, invitees });
    setSaving(false);
    if (error) return toast(`Couldn't share: ${error.message}`);
    toast(`${trip.title} is shared`);
    pushCalendar();
    setView(null);
    onPlansChanged(data as string);
  };

  const saveProfile = async (p: { display_name: string; pay_handle: string }) =>
    run(() => sb.from("profiles").upsert({ email: me, ...p }, { onConflict: "email" }), "Saved");

  const savePhoto = (photo: string | null) =>
    run(() => sb.from("profiles").upsert({ email: me, photo }, { onConflict: "email" }), photo ? "Photo saved" : "Photo removed");

  const pickCategory = (c: Category) => {
    setCategory(c);
    setTab("book");
  };

  // ---------- Gmail sync status (shown in the profile sheet) ----------
  let syncLine: React.ReactNode = null;
  // Anyone who can edit can run their own from their own Claude account (0019).
  const syncSetup = canEdit && syncKey.on && (
    <button className="btn small" onClick={() => setView({ kind: "gmail-sync" })}>
      {syncKey.key ? "Your sync settings" : sync?.last_run ? "Sync your Gmail too" : "Set up Gmail sync"}
    </button>
  );
  if (!sync?.last_run) {
    if (syncSetup)
      syncLine = (
        <>
          <div className="section-t">Gmail sync</div>
          <p className="empty" style={{ padding: 0 }}>
            {syncKey.key
              ? "You have a key, but no sync has run yet."
              : "Have Claude check your Gmail every day and add your bookings here."}
          </p>
          <div className="row-actions">{syncSetup}</div>
        </>
      );
  } else {
    const t = new Date(sync.last_run);
    const isStale = Date.now() - t.getTime() > 3 * 864e5;
    const cls = sync.last_error ? "bad" : isStale || sync.review > 0 ? "warn" : "";
    const title = sync.last_error
      ? `Last sync had a problem: ${sync.last_error}`
      : `Last sync added ${sync.added}, updated ${sync.updated}${sync.review ? `, ${sync.review} to check` : ""}. Runs daily.`;
    syncLine = (
      <>
        <div className="section-t">Gmail sync</div>
        <div className="row-actions">
          {cls ? (
            <span className={`chip ${cls}`}>
              <span className="dot" />
              Synced {MONTHS[t.getMonth()]} {t.getDate()}
            </span>
          ) : (
            <span>Synced {MONTHS[t.getMonth()]} {t.getDate()}.</span>
          )}
          <span className="empty" style={{ padding: 0 }}>{title}</span>
        </div>
        {syncSetup && <div className="row-actions">{syncSetup}</div>}
      </>
    );
  }

  // ---------- Sheet contents ----------
  let sheet: React.ReactNode = null;
  if (view?.kind === "new-plan") {
    sheet = (
      <Sheet title="New trip" onClose={() => setView(null)}>
        <PlanForm saving={saving} onSave={createPlan} onCancel={() => setView(null)} />
      </Sheet>
    );
  } else if (view?.kind === "import") {
    sheet = (
      <Sheet title="Import a plan" onClose={() => setView(null)}>
        <ImportPlan plan={plan} range={range} today={today} trips={trips} bookings={bookings} saving={saving} canEdit={canEdit} onImport={importPlan} toast={toast} />
      </Sheet>
    );
  } else if (view?.kind === "trip") {
    const trip = trips.find((t) => t.id === view.id);
    const elsewhere = trip ? undefined : social.sharedTrips.find((t) => t.id === view.id);
    if (trip)
      sheet = (
        <Sheet title={trip.title} onClose={() => setView(null)} centered={view.mid}>
          <TripDetail
            trip={trip}
            bookings={bookings}
            canEdit={canEdit}
            onOpenBooking={(id) => setView({ kind: "booking", id, back: trip.id, mid: view.mid })}
            who={
              social.on && social.members.length > 1
                ? (id) =>
                    social.people
                      .filter((p) => p.booking_id === id)
                      .map((p) => (p.email.toLowerCase() === me ? "You" : nameOf(p.email, social.profiles)))
                : undefined
            }
            onAddBooking={() => setView({ kind: "booking-form", booking: { trip_id: trip.id, date: trip.start_date }, back: trip.id })}
            onEdit={() => setView({ kind: "trip-form", trip })}
            onDelete={() => remove("trips", trip.id)}
          />
          {social.on && (
            <TripSocial
              trip={trip}
              bookings={bookings}
              people={social.people}
              notes={social.notes}
              expenses={social.expenses}
              members={social.members}
              profiles={social.profiles}
              me={me}
              currency={plan?.currency ?? "USD"}
              canEdit={canEdit}
              canShare={canEdit && !isGroup}
              saving={saving}
              onOpenBooking={(id) => setView({ kind: "booking", id })}
              onAddExpense={() => setView({ kind: "expense-form", expense: { kind: "expense", trip_id: trip.id } })}
              onAddNote={(body) => addNote(trip.id, body)}
              onDeleteNote={deleteNote}
              onShare={(emails) => shareTrip(trip, emails)}
            />
          )}
        </Sheet>
      );
    else if (elsewhere)
      sheet = (
        <Sheet title={elsewhere.title} onClose={() => setView(null)}>
          <TripDetail
            trip={elsewhere}
            bookings={[]}
            canEdit={false}
            onOpenBooking={() => {}}
            onAddBooking={() => {}}
            onEdit={() => {}}
            onDelete={() => {}}
            external={{ name: sharedIn[elsewhere.id], onOpen: () => onPickPlan(elsewhere.plan_id) }}
          />
        </Sheet>
      );
  } else if (view?.kind === "bookings") {
    const list: BookingList = { title: view.title, ids: view.ids };
    sheet = (
      <Sheet title={list.title} onClose={() => setView(null)} centered>
        <BookingRows
          items={list.ids.flatMap((id) => bookings.find((b) => b.id === id) ?? [])}
          onOpen={(id) => setView({ kind: "booking", id, list, mid: true })}
        />
      </Sheet>
    );
  } else if (view?.kind === "booking") {
    const { list } = view;
    const booking = bookings.find((b) => b.id === view.id);
    const from = view.back ? allTrips.find((t) => t.id === view.back) : undefined;
    if (booking)
      sheet = (
        <Sheet
          title={booking.title}
          onClose={() => setView(null)}
          centered={view.mid}
          back={
            list
              ? { label: list.title, go: () => setView({ kind: "bookings", ...list }) }
              : from
                ? { label: from.title, go: () => setView({ kind: "trip", id: from.id, mid: view.mid }) }
                : undefined
          }
        >
          <BookingDetail
            booking={booking}
            trip={trips.find((t) => t.id === booking.trip_id)}
            currency={plan?.currency ?? "USD"}
            canEdit={canEdit}
            toast={toast}
            onEdit={() => setView({ kind: "booking-form", booking, back: view.back })}
            onDelete={() => remove("bookings", booking.id)}
          />
          {tickets.on && (
            <TicketList
              tickets={tickets.rows.filter((t) => t.plan_id === booking.plan_id && t.booking_id === booking.id)}
              copies={copies}
              onOpen={(id) => setView({ kind: "ticket", id, from: view })}
              onAdd={canEdit ? (files) => addTickets(booking.id, files) : undefined}
            />
          )}
          {social.on && (
            <BookingPeople
              booking={booking}
              people={social.people}
              members={social.members}
              profiles={social.profiles}
              me={me}
              canEdit={canEdit}
              onToggle={(who, on) => toggleOnBooking(booking.id, who, on)}
            />
          )}
          {withFriends && canEdit && Number(booking.cost) > 0 && (
            <div className="row-actions">
              <button
                className="btn small"
                onClick={() =>
                  setView({
                    kind: "expense-form",
                    expense: { kind: "expense", title: booking.title, trip_id: booking.trip_id, booking_id: booking.id, date: booking.date ?? undefined },
                  })
                }
              >
                Split this cost
              </button>
            </div>
          )}
        </Sheet>
      );
  } else if (view?.kind === "ticket") {
    const { from } = view;
    const ticket = tickets.rows.find((t) => t.id === view.id);
    const booking = bookings.find((b) => b.id === from.id);
    if (ticket && booking)
      sheet = (
        <Sheet title={ticket.name} onClose={() => setView(null)} centered={from.mid} back={{ label: booking.title, go: () => setView(from) }}>
          <TicketView
            key={ticket.id}
            sb={sb}
            ticket={ticket}
            state={copies[ticket.id]}
            onRemove={canEdit ? () => removeTicket(ticket.id, from) : undefined}
            toast={toast}
          />
        </Sheet>
      );
  } else if (view?.kind === "day-pick") {
    const { start, end } = view;
    const ends = end === start ? null : end;
    sheet = (
      <Sheet title={fmtRange(start, end)} onClose={() => setView(null)}>
        <p className="empty" style={{ padding: 0 }}>What are you adding?</p>
        <div className="row-actions">
          <button className="btn primary" onClick={() => setView({ kind: "trip-form", trip: { start_date: start, end_date: ends } })}>
            A trip
          </button>
          <button className="btn" onClick={() => setView({ kind: "booking-form", booking: { date: start, end_date: ends, type: "activity" } })}>
            A booking or event
          </button>
        </div>
      </Sheet>
    );
  } else if (view?.kind === "trip-form") {
    sheet = (
      <Sheet title={view.trip?.id ? "Edit trip" : "New trip"} onClose={() => setView(null)}>
        <TripForm trip={view.trip} saving={saving} onSave={(d) => saveTrip(d, view.trip?.id)} onCancel={() => setView(view.trip?.id ? { kind: "trip", id: view.trip.id } : null)} />
      </Sheet>
    );
  } else if (view?.kind === "booking-form") {
    sheet = (
      <Sheet title={view.booking?.id ? "Edit booking" : "New booking"} onClose={() => setView(null)}>
        <BookingForm
          booking={view.booking}
          trips={trips}
          saving={saving}
          onSave={(d, ret) => saveBooking(d, view.booking?.id, view.back, ret)}
          onCancel={() => setView(view.booking?.id ? { kind: "booking", id: view.booking.id, back: view.back } : view.back ? { kind: "trip", id: view.back } : null)}
        />
      </Sheet>
    );
  } else if (view?.kind === "people") {
    sheet = (
      <Sheet title="Profile" onClose={() => setView(null)}>
        <Account sb={sb} email={email} profile={social.profiles.find((p) => p.email === me)} social={social.on} onSaveProfile={saveProfile} onSavePhoto={social.photos && online ? savePhoto : undefined} toast={toast} />
        {syncLine}
        <div className="section-t">Trip to show</div>
        <ul className="my-trips">
          {memberships.map((m) => (
            <li key={m.plan_id}>
              <button
                className={m.plan_id === planId ? "on" : ""}
                onClick={() => {
                  setView(null);
                  if (m.plan_id !== planId) onPickPlan(m.plan_id);
                }}
              >
                <span className="tick" aria-hidden="true">{m.plan_id === planId ? "✓" : ""}</span>
                <span className="nm">{m.name}</span>
                {m.kind === "group" ? <span className="sub">Shared</span> : m.role !== "owner" ? <span className="sub">Guest</span> : null}
              </button>
            </li>
          ))}
        </ul>
        <div className="row-actions">
          <button className="btn small" onClick={() => setView({ kind: "new-plan" })}>
            + New trip
          </button>
          {canEdit && (
            <button className="btn small" onClick={() => setView({ kind: "import" })}>
              Import a plan
            </button>
          )}
        </div>
        <div className="section-t">Trip settings{plan ? ` · ${plan.name}` : ""}</div>
        <PlanSettings sb={sb} plan={plan} canEdit={canEdit} onSaved={load} toast={toast} />
        {plan && <GoogleCalendar key={planId} sb={sb} planId={planId} online={online} toast={toast} />}
        {plan && <CalendarFeed sb={sb} plan={plan} canEdit={canEdit} onRotated={load} toast={toast} />}
        <People sb={sb} planId={planId} email={email} role={role} profiles={social.profiles} toast={toast} />
      </Sheet>
    );
  } else if (view?.kind === "friends-settings") {
    if (friends)
      sheet = (
        <Sheet title="Friends settings" onClose={() => setView(null)}>
          <FriendsSettings sb={sb} me={me} data={friends} online={online} reload={loadFriends} toast={toast} />
        </Sheet>
      );
  } else if (view?.kind === "gmail-sync") {
    sheet = (
      <Sheet title="Gmail sync" onClose={() => setView({ kind: "people" })}>
        <GmailSync sb={sb} planId={planId} planName={plan?.name ?? "this trip"} current={syncKey.key} reload={syncKey.load} toast={toast} />
      </Sheet>
    );
  } else if (view?.kind === "expense") {
    const expense = social.expenses.find((x) => x.id === view.id);
    if (expense)
      sheet = (
        <Sheet title={expense.kind === "settlement" ? "Payment" : expense.title || "Expense"} onClose={() => setView(null)}>
          <ExpenseDetail
            expense={expense}
            profiles={social.profiles}
            me={me}
            currency={plan?.currency ?? "USD"}
            trips={trips}
            canEdit={canEdit}
            onEdit={() => setView({ kind: "expense-form", expense })}
            onDelete={() => deleteExpense(expense.id)}
          />
        </Sheet>
      );
  } else if (view?.kind === "expense-form") {
    const x = view.expense;
    sheet = (
      <Sheet title={x?.kind === "settlement" ? "Record a payment" : x?.id ? "Edit expense" : "New expense"} onClose={() => setView(null)}>
        <ExpenseForm
          expense={x}
          members={social.members}
          profiles={social.profiles}
          me={me}
          currency={plan?.currency ?? "USD"}
          trips={trips}
          saving={saving}
          onSave={(d) => saveExpense(d, x?.id)}
          onCancel={() => setView(x?.id ? { kind: "expense", id: x.id } : null)}
        />
      </Sheet>
    );
  }

  return (
    <div className={`wrap ${tab === "cal" && calView !== "all" ? "fit" : ""}`}>
      <header className="top">
        <div className="brand">
          <button className="logo" aria-label="Home" title="Home" onClick={() => setTab("home")}>
            <img src="/icons/icon.svg" alt="" width={40} height={40} />
            <span className="nm">{plan?.name || "Trip planner"}</span>
          </button>
        </div>
        <div className="chips">
          {/* Not on Bookings, where the whole budget is right below. */}
          {showBudget && plan && tab !== "book" && <BudgetChip plan={plan} bookings={bookings} loaded={loaded} onOpen={() => setTab("book")} />}
        </div>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "cal"} onClick={() => setTab("cal")}>
            Calendar
          </button>
          <button role="tab" aria-selected={tab === "map"} onClick={() => setTab("map")}>
            Map
          </button>
          <button role="tab" aria-selected={tab === "book"} onClick={() => setTab("book")}>
            Bookings
          </button>
          {friends && (
            <button role="tab" aria-selected={tab === "friends"} onClick={() => setTab("friends")}>
              Friends
              {friends.incoming.length > 0 && (
                <span className="count" aria-label={`, ${friends.incoming.length} waiting`}>
                  {friends.incoming.length}
                </span>
              )}
            </button>
          )}
        </div>
        <div className="actions">
          {canEdit && (
            <button className="btn primary" onClick={() => setView({ kind: "trip-form" })}>
              + Trip
            </button>
          )}
          <button className="avatar" aria-label="Your profile and trip settings" title="Profile" onClick={() => setView({ kind: "people" })}>
            <Face profile={social.profiles.find((x) => x.email === me)} email={me} />
          </button>
        </div>
      </header>

      <InstallHint />
      {loaded && !plan ? (
        <div className="banner">This trip couldn&apos;t be loaded, and there&apos;s no saved copy on this device. It will try again when you reconnect or come back to the app.</div>
      ) : (stale || !online) && (
        <div className="banner">
          You&apos;re offline. Showing the copy saved {stale ? new Date(stale).toLocaleString() : "earlier"}; editing comes back when you reconnect.
        </div>
      )}

      {tab === "friends" && friends ? (
        <Friends sb={sb} data={friends} online={online} reload={loadFriends} onSettings={() => setView({ kind: "friends-settings" })} toast={toast} />
      ) : tab === "map" ? (
        <MapTab
          visits={map.visits}
          unplaced={map.unplaced}
          bookings={bookings}
          loaded={loaded}
          today={today}
          currency={plan?.currency ?? "USD"}
          canEdit={canEdit}
          sharedIn={sharedIn}
          canMark={marks.on}
          scope={mapScope}
          planName={plan?.name ?? "this trip"}
          tripCount={memberships.length}
          goal={goal}
          selected={view?.kind === "country" ? view.code : null}
          onCountry={(code) => setView(code ? { kind: "country", code } : null)}
          onScope={setMapScope}
          onMark={setMark}
          onGoal={saveGoal}
          onTrip={(id) => setView({ kind: "trip", id })}
          onBooking={(id) => setView({ kind: "booking", id })}
          onAddTrip={(place) => setView({ kind: "trip-form", trip: { place } })}
        />
      ) : tab === "cal" ? (
        <CalendarPanel
          view={calView}
          anchor={day}
          range={range}
          currency={plan?.currency ?? "USD"}
          trips={allTrips}
          bookings={bookings}
          loaded={loaded}
          today={today}
          onView={setCalView}
          onAnchor={setAnchor}
          onTrip={(id) => setView({ kind: "trip", id })}
          onBooking={(id) => setView({ kind: "booking", id })}
          onPickDays={canEdit ? (start, end) => setView({ kind: "day-pick", start, end }) : undefined}
          onAdd={
            canEdit
              ? (what, date, time) =>
                  setView(
                    what === "trip"
                      ? { kind: "trip-form", trip: { start_date: date } }
                      : { kind: "booking-form", booking: { date, time: time ?? "", type: "activity" } },
                  )
              : undefined
          }
        />
      ) : tab === "home" ? (
        <div className="home">
        {loaded && canEdit && !trips.length && !bookings.length && (
          <div className="banner install">
            <span>Already planned this in a spreadsheet or a doc? Bring it in.</span>
            <button className="btn small primary" onClick={() => setView({ kind: "import" })}>
              Import a plan
            </button>
          </div>
        )}
        <HomeWeek
          anchor={day}
          range={range}
          trips={allTrips}
          bookings={bookings}
          today={today}
          onAnchor={setAnchor}
          onOpenDay={(d) => {
            setAnchor(d);
            setCalView("day");
            setTab("cal");
          }}
          onOpenWeek={() => {
            setCalView("week");
            setTab("cal");
          }}
          onTrip={(id) => setView({ kind: "trip", id })}
          onBooking={(id) => setView({ kind: "booking", id })}
          onPickDays={canEdit ? (start, end) => setView({ kind: "day-pick", start, end }) : undefined}
        />
        <PlanSheet
          trips={allTrips}
          bookings={bookings}
          loaded={loaded}
          today={today}
          range={range}
          canEdit={canEdit}
          saving={saving}
          readOnly={(id) => !!sharedIn[id]}
          onApply={applySheet}
          onTrip={(id) => setView({ kind: "trip", id, mid: true })}
          onBooking={(id) => setView({ kind: "booking", id, mid: true })}
          onBookings={(title, ids) => setView({ kind: "bookings", title, ids })}
        />
        <section className="home-grid">
          <div className="side">
            <Tasks
              tasks={tasks}
              loaded={loaded}
              today={today}
              canEdit={canEdit}
              saving={saving}
              onAdd={addTask}
              onToggle={toggleTask}
              onDelete={deleteTask}
              people={people}
              me={me}
            />
            {social.on && (
              <Balances
                expenses={social.expenses}
                members={social.members}
                profiles={social.profiles}
                me={me}
                currency={plan?.currency ?? "USD"}
                canEdit={canEdit}
                onAdd={() => setView({ kind: "expense-form", expense: { kind: "expense" } })}
                onOpen={(id) => setView({ kind: "expense", id })}
                onSettle={(t) =>
                  setView({
                    kind: "expense-form",
                    expense: { kind: "settlement", paid_by: t.from, amount: t.amount, currency: t.currency, shares: [{ email: t.to, amount: t.amount }] },
                  })
                }
              />
            )}
            <TripRail
              trips={allTrips}
              bookings={bookings}
              loaded={loaded}
              today={today}
              sharedIn={sharedIn}
              onTrip={(id) => setView({ kind: "trip", id })}
            />
          </div>
        </section>
        </div>
      ) : (
        <>
          {showBudget && plan && <BudgetPanel plan={plan} bookings={bookings} loaded={loaded} onPickCategory={pickCategory} />}
          <Bookings
            bookings={bookings}
            trips={trips}
            loaded={loaded}
            currency={plan?.currency ?? "USD"}
            category={category}
            status={status}
            canEdit={canEdit}
            onCategory={setCategory}
            onStatus={setStatus}
            onAdd={() => setView({ kind: "booking-form" })}
            onOpen={(id) => setView({ kind: "booking", id })}
            toast={toast}
          />
        </>
      )}

      {sheet}
      {toastNode}
    </div>
  );
}


/** The things that used to be hardcoded: what the trip is called, when it runs, the budget. */
function PlanSettings({
  sb,
  plan,
  canEdit,
  onSaved,
  toast,
}: {
  sb: SupabaseClient;
  plan: Plan | null;
  canEdit: boolean;
  onSaved: () => void;
  toast: (m: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!plan) return null;
  if (!open)
    return (
      <div className="row-actions">
        <span className="empty" style={{ padding: 0 }}>
          {plan.start_date && plan.end_date ? `${fmtRange(plan.start_date, plan.end_date)}` : "No dates set"} ·{" "}
          {money(Number(plan.budget_usd) || 0, plan.currency)}
        </span>
        {canEdit && (
          <button className="btn small" onClick={() => setOpen(true)}>
            Edit trip
          </button>
        )}
      </div>
    );

  return (
    <form
      className="f"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget as HTMLFormElement);
        setBusy(true);
        const { error } = await sb
          .from("plans")
          .update({
            name: String(f.get("name") ?? "").trim() || plan.name,
            start_date: String(f.get("start_date") ?? "") || null,
            end_date: String(f.get("end_date") ?? "") || null,
            budget_usd: Number(f.get("budget")) || 0,
            currency: String(f.get("currency") ?? "USD"),
            budget_note: String(f.get("budget_note") ?? "").trim(),
          })
          .eq("id", plan.id);
        setBusy(false);
        if (error) return toast(`Couldn't save: ${error.message}`);
        toast("Trip saved");
        setOpen(false);
        onSaved();
      }}
    >
      <label>
        Trip name
        <input name="name" required maxLength={60} defaultValue={plan.name} />
      </label>
      <div className="two">
        <label>
          Starts
          <input name="start_date" type="date" defaultValue={plan.start_date ?? ""} />
        </label>
        <label>
          Ends
          <input name="end_date" type="date" defaultValue={plan.end_date ?? ""} />
        </label>
      </div>
      <div className="two">
        <label>
          Budget
          <input name="budget" type="number" min={0} step={100} defaultValue={Number(plan.budget_usd) || 0} />
        </label>
        <label>
          Currency
          <select name="currency" defaultValue={plan.currency || "USD"}>
            {planCurrencies(plan.currency).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Budget note
        <input name="budget_note" maxLength={60} defaultValue={plan.budget_note} placeholder="excludes rent" />
      </label>
      <div className="row-actions">
        <button className="btn primary" disabled={busy}>
          {busy ? "Saving…" : "Save trip"}
        </button>
        <button className="btn" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Add, change or remove your own photo. */
function PhotoButtons({ has, onSave, toast }: { has: boolean; onSave: (photo: string | null) => Promise<boolean>; toast: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await onSave(await squarePhoto(file));
    } catch {
      toast("Couldn't read that picture. Try a JPEG or PNG.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row-actions">
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label="Profile photo"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = ""; // so picking the same picture again still counts as a change
        }}
      />
      <button className="btn small" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Saving…" : has ? "Change photo" : "Add photo"}
      </button>
      {has && (
        <button className="btn small" disabled={busy} onClick={() => onSave(null)}>
          Remove photo
        </button>
      )}
    </div>
  );
}

/** The top of the profile sheet: who you are, then the account actions. */
function Account({
  sb,
  email,
  profile,
  social,
  onSaveProfile,
  onSavePhoto,
  toast,
}: {
  sb: SupabaseClient;
  email: string;
  profile: Profile | undefined;
  social: boolean;
  onSaveProfile: (p: { display_name: string; pay_handle: string }) => Promise<boolean>;
  /** Absent when a photo can't be saved: offline, or before 0015 has run. */
  onSavePhoto?: (photo: string | null) => Promise<boolean>;
  toast: (m: string) => void;
}) {
  const me = email.toLowerCase();
  return (
    <>
      <div className="account">
        <span className="avatar big" aria-hidden="true"><Face profile={profile} email={me} /></span>
        <div className="who">
          <b>{profile?.display_name || me.split("@")[0]}</b>
          <span>{email}</span>
        </div>
      </div>
      {onSavePhoto && <PhotoButtons has={!!profile?.photo} onSave={onSavePhoto} toast={toast} />}
      {social && <ProfileForm profile={profile} me={me} onSave={onSaveProfile} />}
      <div className="row-actions">
        <button className="btn small" onClick={() => forgetTickets().then(() => sb.auth.signOut())}>
          Sign out
        </button>
      </div>
    </>
  );
}

function People({
  sb,
  planId,
  email,
  role,
  profiles,
  toast,
}: {
  sb: SupabaseClient;
  planId: string;
  email: string;
  role: MemberRole | null;
  profiles: Profile[];
  toast: (m: string) => void;
}) {
  const [members, setMembers] = useState<{ email: string; role: string }[] | null>(null);
  const [invite, setInvite] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<MemberRole, "owner">>("viewer");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data } = await sb.from("plan_members").select("email,role").eq("plan_id", planId).order("added_at");
    setMembers(data ?? []);
  }, [sb, planId]);
  useEffect(() => {
    load();
  }, [load]);

  const isOwner = role === "owner";

  const setRole = async (memberEmail: string, next: Exclude<MemberRole, "owner">) => {
    setBusy(true);
    const { error } = await sb.rpc("set_plan_member_role", { p: planId, member_email: memberEmail, member_role: next });
    setBusy(false);
    if (error) return toast(`Couldn't change: ${error.message}`);
    toast(`${memberEmail} is now ${next === "viewer" ? "view only" : "an editor"}`);
    load();
  };

  return (
    <>
      <p className="empty" style={{ padding: 0 }}>
        Editors can change trips, bookings and the budget. Viewers see everything but can&apos;t change anything. They get in by
        signing in with Google, so add the email of their Google account.
      </p>
      {role === "viewer" && <p className="empty" style={{ padding: 0 }}>You have view-only access to this plan.</p>}
      {members === null && <Skeleton rows={2} />}
      <ul className="people">
        {members?.map((m) => {
          const self = m.email.toLowerCase() === email.toLowerCase();
          return (
            <li key={m.email}>
              <span className="person">
                <span className="avatar small" aria-hidden="true">
                  <Face profile={profiles.find((p) => p.email === m.email.toLowerCase())} email={m.email} />
                </span>
                <span>
                  {m.email}
                  {self && " (you)"}
                </span>
              </span>
              {isOwner && m.role !== "owner" ? (
                <select
                  aria-label={`Access for ${m.email}`}
                  className="role"
                  value={m.role}
                  disabled={busy}
                  onChange={(e) => setRole(m.email, e.target.value as Exclude<MemberRole, "owner">)}
                >
                  <option value="viewer">View only</option>
                  <option value="editor">Can edit</option>
                </select>
              ) : (
                <span className="state">{m.role === "viewer" ? "view only" : m.role}</span>
              )}
            </li>
          );
        })}
      </ul>
      {isOwner && (
        <form
          className="f"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const { error } = await sb.rpc("add_plan_member", { p: planId, member_email: invite, member_role: inviteRole });
            setBusy(false);
            if (error) return toast(`Couldn't add: ${error.message}`);
            toast(`Added ${invite} as ${inviteRole === "viewer" ? "view only" : "an editor"}`);
            setInvite("");
            load();
          }}
        >
          <label>
            Add someone by email
            <input id="invite-email" type="email" required value={invite} onChange={(e) => setInvite(e.target.value)} />
          </label>
          <label>
            Access
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Exclude<MemberRole, "owner">)}>
              <option value="viewer">View only</option>
              <option value="editor">Can edit</option>
            </select>
          </label>
          <button className="btn primary" disabled={busy}>
            {busy ? "Adding…" : "Add to plan"}
          </button>
        </form>
      )}
    </>
  );
}

/**
 * Every trip this person is on, across all of their plans, for the map's All view. Row-level
 * security already limits this to plans they belong to, so the id list is a narrowing and not a
 * guard. Marks are tolerated missing exactly as they are for the open plan.
 */
async function loadEverywhere(sb: SupabaseClient, planIds: string[]): Promise<Everywhere> {
  if (!planIds.length) return NOWHERE;
  const [trips, marks] = await Promise.all([
    sb.from("trips").select("*").in("plan_id", planIds),
    sb.from("country_marks").select("*").in("plan_id", planIds),
  ]);
  return { trips: (trips.data ?? []) as Trip[], marks: (marks.data ?? []) as CountryMark[] };
}

/**
 * The 0010 tables, loaded alongside the rest. Every query tolerates the table not existing yet: if
 * expenses can't be read, the whole social layer stays off and the app behaves exactly as before.
 */
async function loadSocial(sb: SupabaseClient, planId: string, groupIds: string[]): Promise<Social> {
  const [members, profiles, expenses, people, notes, shared, photo] = await Promise.all([
    sb.from("plan_members").select("email,role").eq("plan_id", planId).order("added_at"),
    sb.from("profiles").select("*"),
    sb.from("expenses").select("*").eq("plan_id", planId),
    sb.from("booking_people").select("*").eq("plan_id", planId),
    sb.from("trip_notes").select("*").eq("plan_id", planId),
    groupIds.length ? sb.from("trips").select("*").in("plan_id", groupIds) : Promise.resolve({ data: [], error: null }),
    // Asks only whether the column is there: with no profile saved yet, select("*") can't say.
    sb.from("profiles").select("photo").limit(0),
  ]);
  return {
    photos: !photo.error,
    on: !expenses.error,
    members: ((members.data ?? []) as Member[]).map((m) => ({ ...m, email: m.email.toLowerCase() })),
    profiles: (profiles.data ?? []) as Profile[],
    expenses: ((expenses.data ?? []) as Expense[]).map((x) => ({
      ...x,
      amount: Number(x.amount) || 0,
      shares: (Array.isArray(x.shares) ? x.shares : []).map((s) => ({ email: String(s.email).toLowerCase(), amount: Number(s.amount) || 0 })),
    })),
    people: (people.data ?? []) as BookingPerson[],
    notes: (notes.data ?? []) as TripNote[],
    sharedTrips: (shared.data ?? []) as Trip[],
  };
}
