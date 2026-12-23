import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for the database: just enough of the Supabase client for /api/sync. */
type Row = Record<string, unknown>;
let db: Record<string, Row[]> = {};
class Query {
  private tests: ((r: Row) => boolean)[] = [];
  private patch: Row | null = null;
  constructor(private table: string) {}
  select() { return this; }
  limit() { return this; }
  eq(k: string, v: unknown) { this.tests.push((r) => r[k] === v); return this; }
  in(k: string, v: unknown[]) { this.tests.push((r) => v.includes(r[k])); return this; }
  update(p: Row) { this.patch = p; return this; }
  private rows() { return (db[this.table] ??= []).filter((r) => this.tests.every((t) => t(r))); }
  async insert(rows: Row[]) { (db[this.table] ??= []).push(...rows); return { error: null }; }
  async upsert(rows: Row | Row[]) { (db[this.table] ??= []).push(...[rows].flat()); return { error: null }; }
  async maybeSingle() { return { data: this.rows()[0] ?? null, error: null }; }
  then(done: (v: { data: Row[]; error: null }) => unknown) {
    const rows = this.rows();
    if (this.patch) rows.forEach((r) => Object.assign(r, this.patch));
    return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null as null }).then(done);
  }
}
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (t: string) => new Query(t) }) }));

vi.mock("next/server", () => ({ after: (fn: () => unknown) => void later.push(fn) }));
const later: (() => unknown)[] = [];

import { GET, POST } from "@/app/api/sync/route";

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
  it("stops working once the person can't edit the plan", async () => {
    db.plan_members[2].role = "viewer";
    expect((await call(KEY)).status).toBe(401);
    db.plan_members.pop();
    expect((await call(KEY, { bookings: [flight] })).status).toBe(401);
  });
});
