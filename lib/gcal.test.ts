import { generateKeyPairSync } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_TAG, bookingToEvent, diffEvents, eventId, planEvents, tripToEvent, type GEvent } from "./gcal";
import { COOKIE, openState, packState, SCOPE } from "./gcal-connect";
import { emptyPerson, pushCalendar, pushPeople, pushPerson, type Connection } from "./gcal-push";
import type { Booking, Trip } from "./types";
import { instantOf, knownZones, zoneOf } from "./zones";

const PLAN = "11111111-2222-3333-4444-555555555555";
const GROUP = "99999999-2222-3333-4444-555555555555";

const trip = (over: Partial<Trip> = {}): Trip => ({
  plan_id: PLAN, id: "base", title: "Florence", kind: "base", status: "booked", start_date: "2027-01-05", end_date: "2027-03-15",
  place: "Florence, Italy", schengen: true, notes: "", source: "", created_by: null, ...over,
});
const booking = (over: Partial<Booking> = {}): Booking => ({
  plan_id: PLAN, id: "b1", title: "Dinner", type: "food", status: "booked", trip_id: null, date: "2027-01-10", end_date: null, time: "19:30",
  arrive_time: "", provider: "", cost: 0, confirmation: "", link: "", notes: "", counts_in_budget: true, source: "", created_by: null, ...over,
});
const london = trip({ id: "ldn", title: "London", kind: "travel", start_date: "2026-12-31", end_date: "2027-01-03", place: "London, UK" });
const paris = trip({ id: "par", title: "Paris", kind: "travel", start_date: "2027-01-03", end_date: "2027-01-05", place: "France" });
const TRIPS = [trip(), london, paris];
const event = (b: Partial<Booking>, t?: Trip) => bookingToEvent(booking(b), t, TRIPS, PLAN, "America/New_York")!;

describe("zoneOf", () => {
  it("only knows real zones", () => {
    for (const timeZone of knownZones()) expect(() => new Intl.DateTimeFormat("en", { timeZone }), timeZone).not.toThrow();
  });
  it("reads airports, cities and countries", () => {
    expect(zoneOf("Seattle (SEA)")).toBe("America/Los_Angeles");
    expect(zoneOf("Seattle")).toBe("America/Los_Angeles");
    expect(zoneOf("Florence, Italy")).toBe("Europe/Rome");
    expect(zoneOf("Bali, Indonesia")).toBe("Asia/Makassar");
    expect(zoneOf("Perth, Australia")).toBe("Australia/Perth");
    expect(zoneOf("Sydney")).toBe("Australia/Sydney");
    expect(zoneOf("Morocco")).toBe("Africa/Casablanca");
  });
  it("keeps a city to its own country, and says when it can't tell", () => {
    expect(zoneOf("Jamaica, Portland")).toBe("America/Jamaica");
    for (const p of ["San Jose, California", "San Jose, CA", "San Jose, CA, USA", "San José, USA", "San Jose, United States"]) expect(zoneOf(p), p).toBe("America/Los_Angeles");
    for (const p of ["San José", "San José, Costa Rica"]) expect(zoneOf(p), p).toBe("America/Costa_Rica");
    expect(zoneOf("")).toBeNull();
    expect(zoneOf("Flight")).toBeNull();
  });
  it("finds the instant either side of a clock change", () => {
    expect(new Date(instantOf("2027-01-05", 9, 10, "Europe/Paris")).toISOString()).toBe("2027-01-05T08:10:00.000Z");
    expect(new Date(instantOf("2027-04-05", 9, 10, "Europe/Paris")).toISOString()).toBe("2027-04-05T07:10:00.000Z");
  });
});

describe("events", () => {
  it("gives a flight a zone at each end", () => {
    const e = event({ type: "flight", title: "Seattle (SEA) → London (LHR), AS 100", date: "2026-12-30", time: "18:55", arrive_time: "11:40" }, london);
    expect(e.start).toEqual({ dateTime: "2026-12-30T18:55:00", timeZone: "America/Los_Angeles" });
    expect(e.end).toEqual({ dateTime: "2026-12-31T11:40:00", timeZone: "Europe/London" });
  });
  it("measures a guessed length where the journey starts", () => {
    const e = event({ type: "flight", title: "Seattle (SEA) → London (LHR)", date: "2026-12-30", time: "22:55" }, london);
    expect(e.end).toEqual({ dateTime: "2026-12-31T00:55:00", timeZone: "America/Los_Angeles" });
  });
  it("never ends before it starts", () => {
    // Half an hour by the clock, but an hour backwards once the zones are counted.
    const e = event({ type: "train", title: "London to Paris", date: "2027-01-03", time: "10:00", arrive_time: "10:30" }, paris);
    expect(e.end).toEqual({ dateTime: "2027-01-03T12:00:00", timeZone: "Europe/London" });
  });
  it("puts an unnamed journey between where you wake up and where you sleep", () => {
    const e = event({ type: "train", title: "Eurostar", date: "2027-01-03", time: "10:00", arrive_time: "13:20" }, paris);
    expect(e.start).toMatchObject({ timeZone: "Europe/London" });
    expect(e.end).toMatchObject({ timeZone: "Europe/Paris" });
  });
  it("uses the trip's place, then where you are that day, then the calendar's own zone", () => {
    expect(event({ date: "2027-01-01" }, london).start).toMatchObject({ timeZone: "Europe/London" });
    expect(event({ date: "2027-01-10" }).start).toMatchObject({ timeZone: "Europe/Rome" });
    expect(bookingToEvent(booking(), undefined, [], PLAN, "America/New_York")!.start).toMatchObject({ timeZone: "America/New_York" });
  });
  it("ends a stay on the check-out day and a trip the day after", () => {
    const e = event({ type: "stay", date: "2026-12-31", end_date: "2027-01-02", time: "15:00" }, london);
    expect([e.start, e.end]).toEqual([{ date: "2026-12-31" }, { date: "2027-01-02" }]);
    expect(tripToEvent(london, PLAN)!.end).toEqual({ date: "2027-01-04" });
  });
  it("marks what isn't booked, and skips what has no date", () => {
    expect(event({ status: "todo" })).toMatchObject({ summary: "To book: Dinner", status: "tentative" });
    expect(bookingToEvent(booking({ date: null }), undefined, [], PLAN, "UTC")).toBeNull();
  });
  it("uses ids Google accepts", () => expect(eventId("booking", "gm-abc-1", PLAN)).toMatch(/^[a-v0-9]{5,1024}$/));
});

describe("diffEvents", () => {
  it("writes only what differs, and never touches someone else's event", () => {
    const [a, b] = planEvents([], [booking({ id: "a" }), booking({ id: "b" })], "UTC");
    const held = [
      a,
      { ...b, extendedProperties: { private: { app: APP_TAG, hash: "old" } } },
      { id: "gone", extendedProperties: { private: { app: APP_TAG, hash: "x" } } },
      { id: "dentist" },
    ];
    const d = diffEvents([a, b], held);
    expect([d.add, d.change.map((e) => e.id), d.remove]).toEqual([[], [b.id], ["gone"]]);
  });
});

// The callback route makes its own database client; tests hand it the fake one.
const fake = vi.hoisted(() => ({ sb: null as unknown }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => fake.sb }));

/** Enough of Google Calendar to hold the push to its rules. */
describe("pushCalendar", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  let google: Map<string, GEvent & { gone?: boolean }>;
  let db: Record<string, Record<string, unknown>[]>;
  let broken: string | null;
  let writes: number;
  let revoked: boolean;
  let granted: string;
  let calendars: Set<string>;
  let deny: { status: number; reason: string } | null;

  const sb = {
    from: (table: string) => {
      let rows = db[table];
      let patch: object | null = null;
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
        in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
        limit: () => q,
        update: (v: object) => ((patch = v), q),
        upsert: (v: Record<string, unknown>) => ((db[table] = [...db[table].filter((r) => r.email !== v.email), v]), q),
        maybeSingle: async () => ({ data: structuredClone(rows[0] ?? null), error: null }),
        then: (ok: (r: unknown) => unknown) => (patch && rows.forEach((r) => Object.assign(r, patch)), ok)(broken === table ? { data: null, error: { message: "down" } } : { data: structuredClone(rows), error: null }),
      };
      return q;
    },
  } as unknown as SupabaseClient;

  const instant = (w: GEvent["start"]) => ("date" in w ? Date.parse(w.date) : instantOf(w.dateTime.slice(0, 10), +w.dateTime.slice(11, 13), +w.dateTime.slice(14, 16), w.timeZone));

  beforeEach(() => {
    google = new Map();
    broken = deny = null;
    writes = 0;
    revoked = false;
    granted = SCOPE;
    calendars = new Set(["hers"]);
    fake.sb = sb;
    db = {
      plans: [{ id: PLAN, kind: "personal" }, { id: GROUP, kind: "group" }],
      plan_members: [{ plan_id: PLAN, email: "a@example.com", role: "owner" }, { plan_id: GROUP, email: "a@example.com", role: "owner" }],
      trips: TRIPS.map((t) => ({ ...t })),
      bookings: [{ ...booking() }],
    };
    vi.stubEnv("GOOGLE_CALENDAR_ID", "cal@group.calendar.google.com");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_KEY", JSON.stringify({ client_email: "robot@example.iam.gserviceaccount.com", private_key: privateKey }));
    vi.stubEnv("GOOGLE_CALENDAR_PLAN_ID", PLAN);
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const reply = (status: number, body: unknown = {}) => (status === 204 ? new Response(null, { status }) : Response.json(body, { status }));
      if (input.includes("oauth2")) return revoked ? reply(400, { error: "invalid_grant" }) : reply(200, { access_token: "t", refresh_token: "r2", scope: granted });
      if (deny) return reply(deny.status, { error: { errors: [{ reason: deny.reason }] } });
      const url = new URL(input);
      const id = url.pathname.split("/events/")[1];
      const calendar = decodeURIComponent(url.pathname.split("/calendars/")[1] ?? "").split("/")[0];
      if (!url.pathname.includes("/events")) {
        if (init.method === "POST") calendars.add("new");
        else if (!calendars.has(calendar)) return reply(404);
        else if (init.method === "DELETE") calendars.delete(calendar);
        return reply(200, { id: calendar || "new" });
      }
      if (init.method === "GET") return reply(200, { timeZone: "UTC", items: [...google.values()].filter((e) => !e.gone && (!url.searchParams.has("privateExtendedProperty") || e.extendedProperties?.private.app === APP_TAG)) });
      writes++;
      if (init.method === "DELETE") {
        const e = google.get(id);
        if (!e || e.gone) return reply(410);
        e.gone = true;
        return reply(204);
      }
      const e = JSON.parse(String(init.body)) as GEvent;
      if (instant(e.end) <= instant(e.start)) return reply(400, { error: { errors: [{ reason: "timeRangeEmpty" }] } });
      if (init.method === "POST" && google.has(e.id)) return reply(409);
      google.set(e.id, e);
      return reply(200, e);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const live = () => [...google.values()].filter((e) => !e.gone).map((e) => e.summary).sort();

  it("fills the calendar once, then leaves it alone", async () => {
    expect(await pushCalendar(sb)).toEqual({ added: 4, changed: 0, removed: 0, total: 4 });
    const before = writes;
    expect(await pushCalendar(sb)).toEqual({ added: 0, changed: 0, removed: 0, total: 4 });
    expect(writes).toBe(before);
  });
  it("follows an edit, a delete, and the same booking coming back", async () => {
    await pushCalendar(sb);
    db.bookings[0].title = "Lunch";
    expect(await pushCalendar(sb)).toMatchObject({ changed: 1 });
    expect(live()).toContain("Lunch");
    const [row] = db.bookings.splice(0);
    expect(await pushCalendar(sb)).toMatchObject({ removed: 1 });
    expect(live()).not.toContain("Lunch");
    db.bookings.push(row);
    await pushCalendar(sb);
    expect(live()).toContain("Lunch");
  });
  it("keeps a trip that moves to a plan shared with friends", async () => {
    db.trips.push({ ...trip({ plan_id: GROUP, id: "ski", title: "Ski", kind: "weekend" }) });
    await pushCalendar(sb);
    expect(live()).toContain("Ski");
  });
  it("deletes nothing when the database can't be read", async () => {
    await pushCalendar(sb);
    for (broken of ["trips", "bookings", "plans", "plan_members"]) await expect(pushCalendar(sb)).rejects.toThrow("Couldn't read");
    expect(live()).toHaveLength(4);
  });
  it("says which setup step was missed", async () => {
    deny = { status: 404, reason: "notFound" };
    await expect(pushCalendar(sb)).rejects.toThrow("shared with robot@example.iam.gserviceaccount.com");
    deny = { status: 403, reason: "accessNotConfigured" };
    await expect(pushCalendar(sb)).rejects.toThrow("API is turned off");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_KEY", "{oops");
    await expect(pushCalendar(sb)).rejects.toThrow("isn't valid JSON");
  });
  it("does nothing until it is set up", async () => {
    vi.stubEnv("GOOGLE_CALENDAR_ID", "");
    expect(await pushCalendar(sb)).toBeNull();
  });

  describe("a calendar someone connected", () => {
    const hers = (over: Partial<Connection> = {}): Connection => ({ email: "b@example.com", refresh_token: "r", calendar_id: "hers", plan_ids: [PLAN], last_error: "", ...over });
    beforeEach(() => {
      vi.stubEnv("GOOGLE_CALENDAR_ID", "");
      vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "id");
      vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret");
      vi.stubEnv("SUPABASE_URL", "https://db.example.com");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "key");
      db.google_calendars = [{ ...hers() }];
      db.plan_members.push({ plan_id: PLAN, email: "b@example.com", role: "viewer" });
      db.trips.push({ ...trip({ plan_id: GROUP, id: "ski", title: "Ski", kind: "weekend" }) });
    });

    it("shows the trips they chose, and only while they're on them", async () => {
      await pushPerson(sb, hers());
      expect(live()).toHaveLength(4);
      db.plan_members = db.plan_members.filter((m) => m.email !== "b@example.com");
      await pushPerson(sb, hers());
      expect(live()).toEqual([]);
    });
    it("always includes trips shared with them, and never a plan they didn't choose", async () => {
      db.plan_members.push({ plan_id: GROUP, email: "b@example.com", role: "editor" });
      await pushPerson(sb, hers({ plan_ids: [] }));
      expect(live()).toEqual(["Ski"]);
    });
    it("doesn't repeat what the calendar in the environment already shows its owner", async () => {
      vi.stubEnv("GOOGLE_CALENDAR_ID", "cal@group.calendar.google.com");
      await pushPerson(sb, hers({ email: "a@example.com" }));
      expect(live()).toEqual([]);
    });
    it("is updated by anyone's save to a plan it shows, and no other", async () => {
      await pushPeople(sb, GROUP);
      await pushPeople(sb, PLAN, "b@example.com");
      expect(live()).toEqual([]);
      await pushPeople(sb, PLAN);
      expect(live()).toHaveLength(4);
    });
    it("keeps the reason it stopped working, and clears it once it works", async () => {
      revoked = true;
      await expect(pushPerson(sb, hers())).rejects.toThrow("Connect it again");
      expect(db.google_calendars[0].last_error).toContain("Connect it again");
      revoked = false;
      await pushPerson(sb, db.google_calendars[0] as Connection);
      expect(db.google_calendars[0].last_error).toBe("");
    });
    it("deletes nothing when the database can't be read", async () => {
      await pushPerson(sb, hers());
      for (broken of ["trips", "bookings", "plans", "plan_members"]) await expect(pushPerson(sb, hers())).rejects.toThrow("Couldn't read");
      expect(live()).toHaveLength(4);
    });
    it("leaves with its events, but keeps a calendar holding something of theirs", async () => {
      await pushPerson(sb, hers());
      google.set("own", { id: "own", summary: "Dentist" } as GEvent);
      await emptyPerson(hers());
      expect([live(), calendars.has("hers")]).toEqual([["Dentist"], true]);
      google.delete("own");
      await emptyPerson(hers());
      expect(calendars.has("hers")).toBe(false);
    });

    const state = (over = {}) => packState({ email: "b@example.com", plan: GROUP, zone: "Europe/Rome", nonce: "n", exp: Date.now() + 1000, ...over });
    const comeBack = async (s: string, nonce = "n") => {
      const { GET } = await import("../app/api/gcal/callback/route");
      const res = await GET(new Request(`https://app.example.com/api/gcal/callback?code=c&state=${s}`, { headers: { cookie: `x=1; ${COOKIE}=${nonce}` } }));
      return res.headers.get("location");
    };
    it("only accepts the browser that started, in time, unaltered", () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(openState(state(), "n")?.email).toBe("b@example.com");
      expect(openState(state(), "other")).toBeNull();
      expect(openState(state(), "")).toBeNull();
      expect(openState(state({ exp: 1 }), "n")).toBeNull();
      const forged = Buffer.from(JSON.stringify({ email: "a@example.com", nonce: "n", exp: Date.now() + 1000 })).toString("base64url");
      expect(openState(`${forged}.${state().split(".")[1]}`, "n")).toBeNull();
    });
    it("makes a calendar the first time, and keeps it when connected again", async () => {
      db.google_calendars = [];
      expect(await comeBack(state())).toBe("/?gcal=connected");
      expect(db.google_calendars).toEqual([{ email: "b@example.com", refresh_token: "r2", calendar_id: "new", plan_ids: [GROUP], last_error: "" }]);
      db.google_calendars = [{ ...hers() }];
      expect(await comeBack(state())).toBe("/?gcal=connected");
      expect(db.google_calendars[0]).toMatchObject({ calendar_id: "hers", plan_ids: [PLAN, GROUP] });
    });
    it("stores nothing for a stranger's link or an unticked box", async () => {
      db.google_calendars = [];
      expect(await comeBack(state(), "other")).toBe("/?gcal=failed");
      granted = "openid";
      expect(await comeBack(state())).toBe("/?gcal=unticked");
      expect(db.google_calendars).toEqual([]);
    });
  });
});
