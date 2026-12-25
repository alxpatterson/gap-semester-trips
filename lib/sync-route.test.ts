import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for the database: just enough of the Supabase client for /api/sync and the sheet feed. */
type Row = Record<string, unknown>;
let db: Record<string, Row[]> = {};
/** Reads to fail, as "table:columns". */
let broken: string[] = [];
class Query {
  private tests: ((r: Row) => boolean)[] = [];
  private patch: Row | null = null;
  constructor(private table: string) {}
  private cols = "";
  select(cols: string) { this.cols = cols; return this; }
  private get error() { return broken.includes(`${this.table}:${this.cols}`) ? { message: "timed out" } : null; }
  limit() { return this; }
  eq(k: string, v: unknown) { this.tests.push((r) => r[k] === v); return this; }
  in(k: string, v: unknown[]) { this.tests.push((r) => v.includes(r[k])); return this; }
  update(p: Row) { this.patch = p; return this; }
  private rows() { return (db[this.table] ??= []).filter((r) => this.tests.every((t) => t(r))); }
  async insert(rows: Row[]) { (db[this.table] ??= []).push(...rows); return { error: null }; }
  async upsert(rows: Row | Row[]) { (db[this.table] ??= []).push(...[rows].flat()); return { error: null }; }
  async maybeSingle() { return this.error ? { data: null, error: this.error } : { data: this.rows()[0] ?? null, error: null }; }
  then(done: (v: { data: Row[] | null; error: { message: string } | null }) => unknown) {
    if (this.error) return Promise.resolve({ data: null, error: this.error }).then(done);
    const rows = this.rows();
    if (this.patch) rows.forEach((r) => Object.assign(r, this.patch));
    return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null as null }).then(done);
  }
}
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (t: string) => new Query(t) }) }));

vi.mock("next/server", () => ({ after: (fn: () => unknown) => void later.push(fn) }));
const later: (() => unknown)[] = [];

import { GET, POST } from "@/app/api/sync/route";
import { GET as SHEET } from "@/app/sheet/[token]/route";

const KEY = `gst_${"a".repeat(64)}`;
const call = (key: string, body?: unknown) => {
  const req = new Request("https://x/api/sync", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}` }, body: body ? JSON.stringify(body) : undefined });
  return body ? POST(req) : GET(req);
};
const flight = { id: "gm-abc-1", type: "flight", title: "New", date: "2027-05-14", status: "booked" };
const saved = (plan: string) => (db.bookings ?? []).filter((b) => b.plan_id === plan);

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://db");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
  vi.stubEnv("SYNC_SECRET", "the-first-secret-1234");
  vi.stubEnv("SYNC_PLAN_ID", "alex");
  broken = [];
  db = {
    plans: [{ id: "alex", name: "A", kind: "personal" }, { id: "sam", name: "S", kind: "personal" }, { id: "group", name: "G", kind: "group" }],
    plan_members: [
      { plan_id: "alex", email: "alex@x", role: "owner" },
      { plan_id: "alex", email: "sam@x", role: "editor" },
      { plan_id: "sam", email: "sam@x", role: "owner" },
    ],
    sync_keys: [{ plan_id: "sam", email: "sam@x", key_hash: createHash("sha256").update(KEY).digest("hex") }],
    trips: [],
    bookings: [{ plan_id: "alex", id: "gm-abc-1", source: "gmail", title: "Alex's seat" }],
  };
});

describe("/api/sync", () => {
  it("turns away a missing, wrong or made-up key", async () => {
    for (const k of ["", "nope", `gst_${"b".repeat(64)}`]) expect((await call(k)).status).toBe(401);
  });
  it("shows a key its own plan", async () => {
    expect((await (await call(KEY)).json()).plan.id).toBe("sam");
    expect((await (await call("the-first-secret-1234")).json()).plan.id).toBe("alex");
  });
  it("adds to its own plan, leaving the same booking on someone else's alone", async () => {
    expect(await (await call(KEY, { bookings: [flight] })).json()).toMatchObject({ added: 1, updated: 0 });
    expect(saved("sam")).toHaveLength(1);
    expect(saved("alex")[0].title).toBe("Alex's seat");
    expect(db.sync_keys[0].last_used).toBeTruthy();
  });
  it("files a booking during a shared trip there, with the person on it", async () => {
    db.plan_members.push({ plan_id: "group", email: "sam@x", role: "editor" });
    db.trips.push({ plan_id: "group", id: "rome", start_date: "2027-05-13", end_date: "2027-05-17" });
    await call(KEY, { bookings: [flight] });
    expect(saved("group")).toHaveLength(1);
    expect(db.booking_people).toEqual([{ plan_id: "group", booking_id: "gm-abc-1", email: "sam@x" }]);
  });
  it("updates its own booking's facts, and leaves one edited by hand alone", async () => {
    db.bookings.push({ plan_id: "sam", id: "gm-abc-1", source: "gmail", title: "Old", cost: 5, notes: "mine" }, { plan_id: "sam", id: "gm-hand", source: "manual", title: "Hand" });
    expect(await (await call(KEY, { bookings: [flight, { ...flight, id: "gm-hand" }] })).json()).toMatchObject({ added: 0, updated: 1, skipped: 1 });
    expect(saved("sam")).toMatchObject([{ title: "New", date: "2027-05-14", cost: 5, notes: "mine" }, { title: "Hand" }]);
  });
  // Each of these used to report success, having put something in the wrong place.
  it.each([
    ["the shared trips", "trips:plan_id,id,title,start_date,end_date,place"],
    ["which trips exist", "trips:id"],
    ["the trips to file under", "trips:id,kind"],
  ])("saves nothing when it can't read %s", async (_what, read) => {
    db.plan_members.push({ plan_id: "group", email: "sam@x", role: "editor" });
    db.trips.push({ plan_id: "group", id: "gm-trip-rome", kind: "weekend", start_date: "2027-05-13", end_date: "2027-05-17" });
    broken = [read];
    const res = await call(KEY, { trips: [{ id: "gm-trip-rome", title: "Rome" }], bookings: [flight] });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await res.json()).error).toContain("timed out");
    expect(db.trips).toHaveLength(1);
    expect(db.bookings).toHaveLength(1);
  });
  it("keeps the emails already seen when it can't read them", async () => {
    db.sync_status = [{ plan_id: "sam", processed_ids: ["m1"] }];
    broken = ["sync_status:processed_ids"];
    expect((await call(KEY, { processedIds: ["m2"] })).status).toBe(500);
    expect(db.sync_status).toEqual([{ plan_id: "sam", processed_ids: ["m1"] }]);
  });
  it("stops working once the person can't edit the plan", async () => {
    db.plan_members[2].role = "viewer";
    expect((await call(KEY)).status).toBe(401);
    db.plan_members.pop();
    expect((await call(KEY, { bookings: [flight] })).status).toBe(401);
  });
});

describe("the sheet feed", () => {
  const token = "c".repeat(64);
  const sheet = () => SHEET(new Request(`https://x/sheet/${token}.csv`), { params: Promise.resolve({ token: `${token}.csv` }) });
  it("gives an error, not an empty list, when the to-dos can't be read", async () => {
    db.plans[0].calendar_token = token;
    db.bookings = [];
    db.tasks = [{ plan_id: "alex", id: "t", title: "Book the Uffizi", done: false, due: null }];
    expect(await (await sheet()).text()).toContain("Book the Uffizi");
    broken = ["tasks:*"];
    expect((await sheet()).status).toBe(500);
  });
});
