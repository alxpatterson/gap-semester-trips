import { describe, expect, it } from "vitest";
import {
  fmtMonthDay,
  parseMonthDay,
  guessBookingType,
  daySchedule,
  blockTime,
  timeWindow,
  clockRange,
  clockUntil,
  mergeStays,
  shortStay,
  runOf,
  isSettled,
  mustBook,
  titleWithStatus,
  stayLanes,
  bookingsOn,
  bookingWhen,
  budgetSummary,
  canEditPlan,
  categoryOf,
  fmtRange,
  inPlanRange,
  initialAnchor,
  maxSchengenWindow,
  money,
  openTasks,
  planRange,
  rangeMonths,
  nights,
  schengenDays,
  shiftAnchor,
  sortTasks,
  timeSpan,
  stillToAdd,
  startOfWeek,
  taskGroup,
  tripsOn,
  viewDays,
  viewRange,
  viewTitle,
  tripBookingGroups,
  tripBookingOrder,
  returnTitle,
} from "./logic";
import { normalizeBooking, normalizeTrip, processedIds, rowsOf, sharedTripFor, SyncError, syncReach, updatableFields, type SharedTrip } from "./sync";
import { EXAMPLE_BOOKING, EXAMPLE_TRIP, syncPrompt } from "./gmail-sync";
import type { Task } from "./types";
import type { Booking, Trip } from "./types";

const trip = (start: string, end: string, schengen: boolean, kind: "base" | "weekend" | "travel" = "weekend") => ({
  start_date: start,
  end_date: end,
  schengen,
  kind,
});

describe("month/day dates", () => {
  const range = { start: "2026-12-01", end: "2027-06-30" };
  it("takes the year from the plan, across New Year", () => {
    expect(parseMonthDay("12/31", range)).toBe("2026-12-31");
    expect(parseMonthDay("1/14", range)).toBe("2027-01-14");
    expect(parseMonthDay("01-14", range)).toBe("2027-01-14");
    expect(parseMonthDay("5.28", range)).toBe("2027-05-28");
  });
  it("lets a typed year win, and clears or refuses the rest", () => {
    expect(parseMonthDay("1/14/28", range)).toBe("2028-01-14");
    expect(parseMonthDay("", range)).toBe(null);
    expect(parseMonthDay("2/30", range)).toBe("invalid");
    expect(parseMonthDay("next week", range)).toBe("invalid");
  });
  it("outside the plan, picks the nearest year", () => {
    expect(parseMonthDay("8/10", range)).toBe("2027-08-10");
    expect(parseMonthDay("11/20", range)).toBe("2026-11-20");
  });
  it("writes month/day without the year", () => {
    expect(fmtMonthDay("2027-01-05")).toBe("1/5");
    expect(fmtMonthDay(null)).toBe("");
  });
});

describe("guessBookingType", () => {
  it("reads the kind of journey from the words", () => {
    expect(guessBookingType("transport", "Italo to Rome")).toBe("train");
    expect(guessBookingType("transport", "Flixbus to Siena")).toBe("bus");
    expect(guessBookingType("transport", "Ferry to Capri")).toBe("boat");
    expect(guessBookingType("transport", "Ryanair FLR → BCN")).toBe("flight");
  });
  it("keeps every column to the types it allows", () => {
    expect(guessBookingType("stay", "train station hostel")).toBe("stay");
    expect(guessBookingType("food", "Dinner at Da Enzo")).toBe("food");
    expect(["Waxy O'Connor's pub", "Rooftop bar"].map((x) => guessBookingType("food", x))).toEqual(["bar", "bar"]);
    expect(guessBookingType("food", "Dinner at a pub")).toBe("food");
    expect(guessBookingType("food", "Barcelona walking tour")).toBe("activity");
    expect(guessBookingType("food", "Vatican tour")).toBe("activity");
  });
});

describe("schengenDays", () => {
  it("counts every day of a Schengen base, inclusive", () => {
    expect(schengenDays([trip("2027-01-05", "2027-03-15", true, "base")])).toBe(70);
  });
  it("pauses the count for a non-Schengen weekend inside the base", () => {
    const trips = [trip("2027-01-05", "2027-03-15", true, "base"), trip("2027-03-11", "2027-03-14", false)];
    expect(schengenDays(trips)).toBe(66);
  });
  it("does not double count overlapping Schengen trips", () => {
    const trips = [trip("2027-01-05", "2027-01-31", true, "base"), trip("2027-01-15", "2027-01-17", true)];
    expect(schengenDays(trips)).toBe(27);
  });
});

describe("maxSchengenWindow", () => {
  it("finds the busiest rolling 180-day window", () => {
    const trips = [trip("2027-01-01", "2027-03-31", true, "base"), trip("2027-09-01", "2027-09-10", true)];
    expect(maxSchengenWindow(trips)).toBe(90);
  });
});

describe("dates", () => {
  it("formats ranges compactly", () => {
    expect(fmtRange("2027-03-11", "2027-03-14")).toBe("Mar 11 – 14");
    expect(fmtRange("2026-12-31", "2027-01-04")).toBe("Dec 31 – Jan 4");
    expect(fmtRange("2027-03-11", null)).toBe("Mar 11");
  });
  it("counts nights for a stay", () => {
    expect(nights({ date: "2027-03-11", end_date: "2027-03-14" })).toBe(3);
    expect(nights({ date: "2027-03-11", end_date: null })).toBe(0);
  });
});

describe("budget", () => {
  const b = (type: Booking["type"], cost: number, status: Booking["status"] = "booked", counts = true) =>
    ({ type, cost, status, counts_in_budget: counts }) as Booking;

  it("maps booking types to the four filter categories", () => {
    expect(categoryOf("stay")).toBe("stays");
    expect(categoryOf("train")).toBe("transport");
    expect(categoryOf("car")).toBe("transport");
    expect(categoryOf("boat")).toBe("transport");
    expect(categoryOf("food")).toBe("food");
    expect(categoryOf("bar")).toBe("bars");
    expect(categoryOf("activity")).toBe("events");
  });

  it("only counts booked items that count toward the budget", () => {
    const s = budgetSummary([b("flight", 181.6), b("stay", 495.01), b("stay", 900, "booked", false), b("food", 60, "todo")], 10000);
    expect(s.spent).toBeCloseTo(676.61);
    expect(s.left).toBeCloseTo(9323.39);
    expect(s.planned).toBe(60);
    expect(s.byCategory.stays).toBeCloseTo(495.01);
  });
});

describe("calendar views", () => {
  it("starts weeks on Monday", () => {
    expect(startOfWeek("2027-01-07")).toBe("2027-01-04"); // a Thursday
    expect(startOfWeek("2027-01-04")).toBe("2027-01-04"); // already Monday
    expect(startOfWeek("2027-01-03")).toBe("2026-12-28"); // Sunday belongs to the week before
  });

  it("covers the right days in each view", () => {
    expect(viewRange("day", "2027-02-10")).toEqual({ start: "2027-02-10", end: "2027-02-10" });
    expect(viewRange("week", "2027-02-10")).toEqual({ start: "2027-02-08", end: "2027-02-14" });
    expect(viewRange("month", "2027-02-10")).toEqual({ start: "2027-02-01", end: "2027-02-28" });
    expect(viewDays("week", "2027-02-10")).toHaveLength(7);
    expect(viewDays("day", "2027-02-10")).toEqual(["2027-02-10"]);
    expect(viewDays("month", "2027-01-15")).toHaveLength(31);
  });

  it("steps by one day, week or month and clamps the day of the month", () => {
    expect(shiftAnchor("day", "2027-02-28", 1)).toBe("2027-03-01");
    expect(shiftAnchor("week", "2027-02-10", -1)).toBe("2027-02-03");
    expect(shiftAnchor("month", "2027-01-31", 1)).toBe("2027-02-28");
    expect(shiftAnchor("month", "2027-01-15", -1)).toBe("2026-12-15");
  });

  it("stops navigating once a view leaves the plan window", () => {
    const range = { start: "2026-12-01", end: "2027-06-30" };
    expect(inPlanRange("month", "2026-12-01", range)).toBe(true);
    expect(inPlanRange("month", "2026-11-30", range)).toBe(false);
    expect(inPlanRange("week", "2026-11-30", range)).toBe(true); // that week still reaches Dec 1
    expect(inPlanRange("day", "2027-07-01", range)).toBe(false);
  });

  it("opens on today during the trip and on its first day otherwise", () => {
    const range = { start: "2026-12-01", end: "2027-06-30" };
    expect(initialAnchor("2027-02-10", range)).toBe("2027-02-10");
    expect(initialAnchor("2026-11-08", range)).toBe("2026-12-01");
    expect(initialAnchor("2027-08-01", range)).toBe("2026-12-01");
  });

  it("gives a plan with no dates a window around today, and rights a reversed one", () => {
    expect(planRange({ start_date: "2027-01-05", end_date: "2027-03-15" }, "2026-11-19")).toEqual({
      start: "2027-01-05",
      end: "2027-03-15",
    });
    expect(planRange(null, "2026-11-19")).toEqual({ start: "2026-10-20", end: "2027-11-19" });
    expect(planRange({ start_date: "2027-05-01", end_date: "2027-01-01" }, "2026-11-19")).toEqual({
      start: "2027-05-01",
      end: "2027-05-01",
    });
  });

  it("shows money in the plan's own currency", () => {
    expect(money(1240)).toBe("$1,240");
    expect(money(980, "EUR")).toBe("€980");
    expect(money(0, "GBP")).toBe("£0");
    expect(money(500, "NOPE")).toBe("500 NOPE"); // an unknown code still reads sensibly
  });

  it("titles each view", () => {
    expect(viewTitle("day", "2027-02-10")).toBe("Wednesday, Feb 10");
    expect(viewTitle("week", "2027-02-10")).toBe("Feb 8 – 14");
    expect(viewTitle("month", "2027-02-10")).toBe("February 2027");
  });

  it("lists the trips covering a day, base first", () => {
    const base = { id: "b", title: "Florence", kind: "base", start_date: "2027-01-05", end_date: "2027-03-15" } as Trip;
    const away = { id: "w", title: "Dublin", kind: "weekend", start_date: "2027-02-10", end_date: "2027-02-12" } as Trip;
    expect(tripsOn([away, base], "2027-02-11").map((t) => t.id)).toEqual(["b", "w"]);
    expect(tripsOn([away, base], "2027-02-14").map((t) => t.id)).toEqual(["b"]);
    expect(tripsOn([away, base], "2027-04-01")).toEqual([]);
  });

  it("lists a day's bookings by time, and a stay's check-out day", () => {
    const stay = { id: "s", type: "stay", date: "2027-02-10", end_date: "2027-02-12", time: "" } as Booking;
    const flight = { id: "f", type: "flight", date: "2027-02-10", end_date: null, time: "07:20" } as Booking;
    expect(bookingsOn([stay, flight], "2027-02-10").map((b) => b.id)).toEqual(["f", "s"]);
    expect(bookingsOn([stay, flight], "2027-02-12").map((b) => b.id)).toEqual(["s"]);
    expect(bookingsOn([stay, flight], "2027-02-11")).toEqual([]);
  });
});

describe("canEditPlan", () => {
  it("lets the owner and editors edit while online and live", () => {
    expect(canEditPlan("owner", true, false)).toBe(true);
    expect(canEditPlan("editor", true, false)).toBe(true);
  });
  it("never lets a viewer edit", () => {
    expect(canEditPlan("viewer", true, false)).toBe(false);
  });
  it("still blocks editing offline or on a stale copy", () => {
    expect(canEditPlan("owner", false, false)).toBe(false);
    expect(canEditPlan("editor", true, true)).toBe(false);
  });
  it("blocks editing when the role isn't known yet", () => {
    expect(canEditPlan(null, true, false)).toBe(false);
  });
});

describe("whose plans a sync reaches", () => {
  const groups = new Set(["shared", "watching"]);
  it("covers plans you own and shared trips you can edit", () => {
    const r = syncReach("mine", [{ plan_id: "mine", role: "owner" }, { plan_id: "second", role: "owner" }, { plan_id: "shared", role: "editor" }], groups);
    expect(r).toEqual({ mine: ["mine", "second", "shared"], groups: ["shared"] });
  });
  it("leaves out other people's own plans, and anything you can only look at", () => {
    const r = syncReach("mine", [{ plan_id: "mine", role: "owner" }, { plan_id: "theirs", role: "editor" }, { plan_id: "watching", role: "viewer" }], groups);
    expect(r).toEqual({ mine: ["mine"], groups: [] });
  });
  it("always includes the plan it is for", () => {
    expect(syncReach("theirs", [{ plan_id: "theirs", role: "editor" }], groups).mine).toEqual(["theirs"]);
  });
});

describe("setting up a Gmail sync", () => {
  it("shows Claude an example the app accepts as it stands", () => {
    expect(normalizeBooking(EXAMPLE_BOOKING, "p")).toMatchObject(EXAMPLE_BOOKING);
    expect(normalizeTrip(EXAMPLE_TRIP, "p")).toMatchObject(EXAMPLE_TRIP);
  });
  it("names the site and the trip", () => {
    const text = syncPrompt({ origin: "https://trips.example", planName: "Summer" });
    expect(text).toContain("https://trips.example/api/sync");
    expect(text).toContain('"Summer"');
  });
});

describe("sync payloads", () => {
  const plan = "plan-1";

  it("rebuilds a booking from a whitelist and ignores anything else", () => {
    const row = normalizeBooking(
      { id: "GM-ABC123", title: " Ryanair FR2104 ", type: "flight", date: "2027-02-11", time: "07:20", cost: "64.005", plan_id: "somewhere-else", created_by: "someone", source: "hand" },
      plan,
    );
    expect(row).toMatchObject({ plan_id: plan, id: "gm-abc123", title: "Ryanair FR2104", cost: 64.01, source: "gmail", created_by: null });
  });

  it("files a booking under a trip made by hand, but won't name one", () => {
    expect(normalizeBooking({ id: "gm-a", type: "stay", trip_id: "florence" }, plan).trip_id).toBe("florence");
    expect(normalizeBooking({ id: "gm-a", type: "stay" }, plan).trip_id).toBeNull();
    expect(() => normalizeBooking({ id: "gm-a", type: "stay", trip_id: "../x" }, plan)).toThrow(SyncError);
  });

  it("refuses ids it could use to touch a hand-made row", () => {
    expect(() => normalizeBooking({ id: "my-own-booking", type: "flight" }, plan)).toThrow(SyncError);
    expect(() => normalizeBooking({ id: "gm-../../etc", type: "flight" }, plan)).toThrow(SyncError);
  });

  it("rejects nonsense fields rather than writing them", () => {
    expect(() => normalizeBooking({ id: "gm-a", type: "spaceship" }, plan)).toThrow(SyncError);
    expect(() => normalizeBooking({ id: "gm-a", type: "flight", date: "11/02/2027" }, plan)).toThrow(SyncError);
    expect(() => normalizeBooking({ id: "gm-a", type: "stay", date: "2027-02-11", end_date: "2027-02-01" }, plan)).toThrow(SyncError);
    expect(() => normalizeBooking({ id: "gm-a", type: "flight", cost: -5 }, plan)).toThrow(SyncError);
  });

  it("only offers the movable fields when a booking already exists", () => {
    const row = normalizeBooking({ id: "gm-a", type: "flight", title: "Later flight", cost: 99, notes: "mine" }, plan);
    // arrive_time is movable too: a schedule change is exactly what moves it.
    expect(Object.keys(updatableFields(row)).sort()).toEqual(["arrive_time", "date", "end_date", "status", "time", "title"]);
  });

  it("keeps the newest processed ids and drops duplicates", () => {
    expect(processedIds(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    const many = Array.from({ length: 350 }, (_, i) => `m${i}`);
    expect(processedIds(many, ["last"]).length).toBe(300);
    expect(processedIds(many, ["last"]).at(-1)).toBe("last");
  });

  it("refuses an oversized or malformed batch", () => {
    expect(() => rowsOf(Array.from({ length: 201 }, () => ({})), "bookings")).toThrow(SyncError);
    expect(() => rowsOf("nope", "bookings")).toThrow(SyncError);
    expect(rowsOf(undefined, "bookings")).toEqual([]);
  });
});

describe("to-do list", () => {
  const today = "2027-02-11";
  const task = (over: Partial<Task>): Task =>
    ({ plan_id: "p", id: "t", title: "x", done: false, due: null, trip_id: null, created_by: null, done_at: null, ...over });

  it("sorts a due date into the right bucket", () => {
    expect(taskGroup(task({ due: "2027-02-09" }), today)).toBe("overdue");
    expect(taskGroup(task({ due: today }), today)).toBe("today");
    expect(taskGroup(task({ due: "2027-02-16" }), today)).toBe("soon");
    expect(taskGroup(task({ due: "2027-02-19" }), today)).toBe("later");
    expect(taskGroup(task({ due: null }), today)).toBe("someday");
    expect(taskGroup(task({ due: "2027-02-09", done: true }), today)).toBe("done");
  });

  it("puts the soonest first, undated last and done at the bottom", () => {
    const list = [
      task({ id: "none", due: null }),
      task({ id: "done", done: true, due: "2027-01-01", done_at: "2027-02-10T10:00:00Z" }),
      task({ id: "late", due: "2027-02-01" }),
      task({ id: "soon", due: "2027-02-14" }),
    ];
    expect(sortTasks(list).map((t) => t.id)).toEqual(["late", "soon", "none", "done"]);
  });

  it("counts only what is still outstanding", () => {
    expect(openTasks([task({ done: false }), task({ done: true }), task({ done: false })])).toBe(2);
  });
});

describe("when a booking happens", () => {
  const b = (over: Partial<Booking>) =>
    ({ date: "2027-01-04", end_date: null, time: "", arrive_time: "", ...over }) as Booking;

  it("shows a span once a journey knows when it lands", () => {
    expect(timeSpan(b({ time: "09:40", arrive_time: "11:55" }))).toBe("09:40 → 11:55");
    expect(timeSpan(b({ time: "09:40" }))).toBe("09:40");
    expect(timeSpan(b({ arrive_time: "11:55" }))).toBe("");
    expect(timeSpan(b({}))).toBe("");
  });

  it("names both dates when a flight lands on another one", () => {
    expect(bookingWhen(b({ time: "18:40", arrive_time: "06:10", end_date: "2027-01-05" }))).toBe("Jan 4 18:40 → Jan 5 06:10");
  });

  it("keeps a same-day journey on one line", () => {
    expect(bookingWhen(b({ time: "09:40", arrive_time: "11:55" }))).toBe("Jan 4 · 09:40 → 11:55");
  });

  it("falls back to the plain range for everything else", () => {
    expect(bookingWhen(b({ time: "19:30" }))).toBe("Jan 4 · 19:30");
    expect(bookingWhen(b({ end_date: "2027-01-08" }))).toBe("Jan 4 – 8");
    expect(bookingWhen(b({ date: null }))).toBe("Not set");
  });
});

describe("rangeMonths", () => {
  it("lists every month the plan touches", () => {
    expect(rangeMonths({ start: "2026-12-31", end: "2027-03-15" })).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(rangeMonths({ start: "2027-02-03", end: "2027-02-20" })).toEqual(["2027-02"]);
  });
});

describe("filing Gmail bookings into shared trips", () => {
  const rome: SharedTrip = { plan_id: "g1", id: "rome", start_date: "2027-02-12", end_date: "2027-02-14" };
  const italy: SharedTrip = { plan_id: "g2", id: "italy", start_date: "2027-02-01", end_date: "2027-02-28" };
  const own = new Map([
    ["florence", "base" as const],
    ["dublin", "weekend" as const],
  ]);
  const bk = (p: Partial<{ date: string | null; end_date: string | null; type: Booking["type"]; trip_id: string | null }>) => ({
    date: "2027-02-13",
    end_date: null,
    type: "food" as Booking["type"],
    trip_id: null,
    ...p,
  });

  it("files a booking during a shared trip under it", () => {
    expect(sharedTripFor(bk({}), [rome], own)).toBe(rome);
    expect(sharedTripFor(bk({ date: "2027-02-15" }), [rome], own)).toBeNull();
  });
  it("takes the trip's first and last days", () => {
    expect(sharedTripFor(bk({ date: "2027-02-12" }), [rome], own)).toBe(rome);
    expect(sharedTripFor(bk({ date: "2027-02-14" }), [rome], own)).toBe(rome);
  });
  it("counts an overnight journey by the day it lands, but not a stay by its check-out", () => {
    expect(sharedTripFor(bk({ type: "flight", date: "2027-02-11", end_date: "2027-02-12" }), [rome], own)).toBe(rome);
    expect(sharedTripFor(bk({ type: "stay", date: "2027-02-09", end_date: "2027-02-12" }), [rome], own)).toBeNull();
  });
  it("prefers the shortest covering trip", () => {
    expect(sharedTripFor(bk({}), [italy, rome], own)).toBe(rome);
  });
  it("overrides the base, but never a specific trip someone chose", () => {
    expect(sharedTripFor(bk({ trip_id: "florence" }), [rome], own)).toBe(rome);
    expect(sharedTripFor(bk({ trip_id: "dublin" }), [rome], own)).toBeNull();
  });
  it("follows a trip that has since been shared, whatever its dates", () => {
    expect(sharedTripFor(bk({ trip_id: "rome", date: "2027-03-01" }), [rome], own)).toBe(rome);
  });
  it("leaves undated bookings and trips without dates alone", () => {
    expect(sharedTripFor(bk({ date: null }), [rome], own)).toBeNull();
    expect(sharedTripFor(bk({}), [{ ...rome, start_date: null }], own)).toBeNull();
  });
});

describe("daySchedule", () => {
  type B = Pick<Booking, "date" | "end_date" | "type" | "time" | "arrive_time"> & { id: string };
  const b = (id: string, p: Partial<B>): B => ({ id, date: "2027-02-10", end_date: null, type: "activity", time: "", arrive_time: "", ...p });

  it("places untimed bookings at a guessed hour", () => {
    const { timed } = daySchedule([b("a", { time: "morning" }), b("t", { type: "train" }), b("f", { type: "food", date: "2027-02-10" })], "2027-02-10");
    expect(timed.map((x) => [x.b.id, x.start, x.end, x.guessed])).toEqual([
      ["a", 540, 660, true],
      ["t", 540, 660, true],
      ["f", 1140, 1260, true],
    ]);
    expect(blockTime(timed[1])).toBe("≈ 9 – 11am");
  });

  it("always gives a block a start and an end", () => {
    const [x] = daySchedule([b("a", { time: "15:00" })], "2027-02-10").timed;
    expect(blockTime(x)).toBe("3 – 5pm");
    const [f] = daySchedule([b("f", { type: "flight", time: "22:00", arrive_time: "06:10" })], "2027-02-10").timed;
    expect(blockTime(f)).toBe("10pm – 6:10am");
    const [late] = daySchedule([b("l", { time: "23:00" })], "2027-02-10").timed;
    expect(blockTime(late)).toBe("11pm – 12am");
  });

  it("keeps stays out of the timeline, on every day they cover", () => {
    const s = b("s", { type: "stay", date: "2027-02-07", end_date: "2027-02-10", time: "15:00" });
    const on = (d: string) => daySchedule([s], d);
    expect(on("2027-02-07").timed).toEqual([]);
    expect(on("2027-02-07").stays.map((x) => x.phase)).toEqual(["in"]);
    expect(on("2027-02-08").stays.map((x) => [x.phase, x.night])).toEqual([["stay", 2]]);
    expect(on("2027-02-10").stays.map((x) => x.phase)).toEqual(["out"]);
    expect(on("2027-02-11").stays).toEqual([]);
  });

  it("lists a check-out before the next check-in", () => {
    const { stays } = daySchedule(
      [b("new", { type: "stay", date: "2027-02-10", end_date: "2027-02-12" }), b("old", { type: "stay", date: "2027-02-07", end_date: "2027-02-10" })],
      "2027-02-10",
    );
    expect(stays.map((x) => [x.b.id, x.phase])).toEqual([["old", "out"], ["new", "in"]]);
  });

  it("runs a timed booking to its arrival, or a guessed length", () => {
    const { timed } = daySchedule([b("t", { type: "train", time: "9:15", arrive_time: "11:40" }), b("d", { type: "food", time: "7pm" })], "2027-02-10");
    expect(timed.map((x) => [x.b.id, x.start, x.end])).toEqual([
      ["t", 555, 700],
      ["d", 1140, 1260],
    ]);
  });

  it("splits an overnight flight across midnight", () => {
    const f = b("f", { type: "flight", time: "22:30", arrive_time: "06:10" });
    const night = daySchedule([f], "2027-02-10").timed[0];
    expect([night.start, night.end, night.intoAfter]).toEqual([1350, 1440, true]);
    const morning = daySchedule([f], "2027-02-11").timed[0];
    expect([morning.start, morning.end, morning.fromBefore]).toEqual([0, 370, true]);
  });

  it("sets overlapping blocks side by side", () => {
    const { timed } = daySchedule(
      [b("a", { time: "10:00", arrive_time: "12:00" }), b("b", { time: "11:00" }), b("c", { time: "15:00" })],
      "2027-02-10",
    );
    expect(timed.map((x) => [x.b.id, x.col, x.cols])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 0, 1],
    ]);
  });
});

describe("tripBookingOrder", () => {
  const bk = (id: string, type: Booking["type"], date: string | null, time = "") => ({ id, type, date, time });
  it("puts transport first, then stays, then the rest, each by date and time", () => {
    const list = [
      bk("dinner", "food", "2027-01-23", "20:00"),
      bk("hotel", "stay", "2027-01-22"),
      bk("home", "train", "2027-01-24", "18:00"),
      bk("museum", "activity", "2027-01-23", "10:00"),
      bk("out", "flight", "2027-01-22", "07:15"),
      bk("later", "bus", null),
    ];
    expect(tripBookingOrder(list).map((b) => b.id)).toEqual(["out", "home", "later", "hotel", "museum", "dinner"]);
  });
});

describe("scheduleSpan", () => {
  it("uses the plan's dates, else first trip to last", async () => {
    const { scheduleSpan } = await import("./logic");
    const trips = [{ start_date: "2027-01-05", end_date: "2027-03-15" }, { start_date: "2026-12-31", end_date: "2027-01-02" }];
    expect(scheduleSpan({ start_date: "2026-12-30", end_date: "2027-05-28" }, trips)).toEqual({ start: "2026-12-30", end: "2027-05-28" });
    expect(scheduleSpan(null, trips)).toEqual({ start: "2026-12-31", end: "2027-03-15" });
    expect(scheduleSpan(null, [])).toBeNull();
  });
});

describe("dayStops", () => {
  const t = (id: string, kind: "base" | "weekend" | "travel", start_date: string, end_date: string) => ({ id, kind, start_date, end_date });
  const london = t("london", "travel", "2026-12-31", "2027-01-03");
  const paris = t("paris", "travel", "2027-01-03", "2027-01-05");
  const florence = t("florence", "base", "2027-01-05", "2027-03-15");
  const rome = t("rome", "weekend", "2027-01-14", "2027-01-17");
  const munich = t("munich", "weekend", "2027-01-14", "2027-01-17");
  const all = [london, paris, florence, rome];
  const ids = async (day: string, trips = all) => {
    const { dayStops } = await import("./logic");
    return dayStops(trips, day).map((s) => s.map((x) => x.id).join("+")).join(" / ");
  };
  it("puts the trip you leave before the one you arrive at", async () => {
    expect(await ids("2027-01-02")).toBe("london");
    expect(await ids("2027-01-03")).toBe("london / paris");
    expect(await ids("2027-01-05")).toBe("paris / florence");
  });
  it("shows the base only on the days you leave it or come back", async () => {
    expect(await ids("2027-01-10")).toBe("florence");
    expect(await ids("2027-01-14")).toBe("florence / rome");
    expect(await ids("2027-01-15")).toBe("rome");
    expect(await ids("2027-01-17")).toBe("rome / florence");
  });
  it("keeps two ideas for the same weekend together", async () => {
    expect(await ids("2027-01-15", [florence, rome, munich])).toBe("rome+munich");
    expect(await ids("2027-01-14", [florence, rome, munich])).toBe("florence / rome+munich");
  });
  it("is empty on a day with no trip", async () => {
    expect(await ids("2027-04-01")).toBe("");
  });
});


describe("shortStay", () => {
  it("drops the word for the kind of place, not the name", () => {
    expect(shortStay("Hôtel de la Paix")).toBe("Paix");
    expect(shortStay("Ho\u0302tel Les Deux Gares")).toBe("Les Deux Gares");
    expect(shortStay("Hotel de l'Europe")).toBe("Europe");
    expect(shortStay("Airbnb in Trastevere")).toBe("Trastevere");
  });
  it("leaves other names alone", () => {
    for (const t of ["The Standard, London", "Hotel", "Hotelito Azul", "Hoxton"]) expect(shortStay(t)).toBe(t);
  });
});

describe("mergeStays", () => {
  const st = (id: string, title: string, date: string, end_date: string, provider = "Hyatt") => ({ id, type: "stay" as const, title, provider, date, end_date });
  it("draws back-to-back nights at the same hotel as one stay", () => {
    const a = st("a", "The Standard, London", "2026-12-31", "2027-01-02");
    const b = st("b", "The Standard, London — Jan 2 night", "2027-01-02", "2027-01-03");
    const c = st("c", "Hôtel WYLD, Paris", "2027-01-03", "2027-01-05", "WYLD");
    const out = mergeStays([b, c, a]);
    expect(out.map((x) => [x.id, x.title, x.date, x.end_date])).toEqual([
      ["c", "Hôtel WYLD, Paris", "2027-01-03", "2027-01-05"],
      ["a", "The Standard, London", "2026-12-31", "2027-01-03"],
    ]);
    expect(a.end_date).toBe("2027-01-02");
  });
  it("is still to book if any part of it is", () => {
    const night = (id: string, date: string, end_date: string, status: "booked" | "todo") => ({ ...st(id, "The Standard", date, end_date), status });
    const [one] = mergeStays([night("a", "2027-01-01", "2027-01-02", "booked"), night("b", "2027-01-02", "2027-01-03", "todo"), night("c", "2027-01-03", "2027-01-04", "booked")]);
    expect(one).toMatchObject({ id: "a", end_date: "2027-01-04", status: "todo" });
  });
  it("keeps stays apart when there is a gap or a different hotel", () => {
    const list = [st("a", "The Standard", "2027-01-01", "2027-01-02"), st("b", "The Standard", "2027-01-03", "2027-01-04"), st("c", "Other", "2027-01-04", "2027-01-05")];
    expect(mergeStays(list)).toBe(list);
  });
});

describe("booking status", () => {
  it("counts a walk-in as nothing left to do, but not as money spent", () => {
    expect((["booked", "walkin", "todo", "review"] as const).filter((status) => isSettled({ status }))).toEqual(["booked", "walkin"]);
    const kiln = { type: "food", cost: 40, status: "walkin", counts_in_budget: true } as Booking;
    expect(budgetSummary([kiln], 100)).toMatchObject({ spent: 0, planned: 40 });
  });
  it("tags only a journey or a stay that isn't booked", () => {
    const tagged = (type: Booking["type"], status: Booking["status"]) => mustBook({ type, status });
    for (const t of ["train", "flight", "bus", "car", "boat", "stay"] as const) expect(tagged(t, "todo")).toBe(true);
    for (const t of ["food", "bar", "activity", "other"] as const) expect(tagged(t, "todo")).toBe(false);
    for (const s of ["booked", "walkin", "review"] as const) expect(tagged("train", s)).toBe(false);
  });
  it("says it after the name unless it's booked", () => {
    expect(titleWithStatus({ title: "Kiln", status: "booked" })).toBe("Kiln");
    expect(titleWithStatus({ title: "Kiln", status: "walkin" })).toBe("Kiln (walk-in)");
    expect(titleWithStatus({ title: "Kiln", status: "todo" })).toBe("Kiln (to book)");
  });
});

describe("stayLanes", () => {
  it("puts overlapping stays on lines of their own and back-to-back ones together", () => {
    const st = (id: string, date: string, end_date: string) => ({ id, date, end_date });
    const l = stayLanes([st("wk2", "2027-01-17", "2027-01-18"), st("flat", "2027-01-08", "2027-03-15"), st("wk", "2027-01-15", "2027-01-17"), st("paris", "2027-01-06", "2027-01-08")]);
    expect(Object.fromEntries(l)).toEqual({ paris: 0, flat: 0, wk: 1, wk2: 1 });
  });
});

describe("runOf", () => {
  const week = [["a"], ["a"], ["a", "b"], ["b"], [], ["c"], ["c", "d", "c2"]];
  it("measures an unbroken run, counting a shared day by its share", () => {
    expect(runOf(week, "a", 0)).toEqual({ opens: true, days: 2.5 });
    expect(runOf(week, "a", 1).opens).toBe(false);
    expect(runOf(week, "b", 2)).toEqual({ opens: true, days: 1.5 });
  });
  it("starts again after something stands in between", () => {
    const w = [["a"], ["a", "x"], ["a"]];
    expect(runOf(w, "a", 0).days).toBe(1.5);
    expect(runOf(w, "a", 2)).toEqual({ opens: true, days: 1 });
  });
});

describe("clockRange", () => {
  it("writes times the way Google Calendar does", () => {
    expect(clockRange({ time: "13:00", arrive_time: "14:30" })).toBe("1 – 2:30pm");
    expect(clockRange({ time: "11:30", arrive_time: "13:00" })).toBe("11:30am – 1pm");
    expect(clockRange({ time: "7:30 pm", arrive_time: "" })).toBe("7:30pm");
    expect(clockRange({ time: "00:15", arrive_time: "23:45" })).toBe("12:15am – 11:45pm");
    expect(clockRange({ time: "22:00", arrive_time: "06:10" })).toBe("10pm – 6:10am");
    expect(clockRange({ time: "morning", arrive_time: "" })).toBe("morning");
    expect(clockRange({ time: "", arrive_time: "" })).toBe("");
    expect(clockUntil({ arrive_time: "06:10" })).toBe("until 6:10am");
  });
});

describe("timeWindow", () => {
  const blk = (start: number, end: number, fromBefore = false, intoAfter = false) => ({ start, end, fromBefore, intoAfter });
  it("shows 8am to 10pm, stretched to fit what's on", () => {
    expect(timeWindow([])).toEqual({ lo: 480, hi: 1320 });
    expect(timeWindow([blk(6 * 60 + 30, 8 * 60), blk(22 * 60, 23 * 60 + 15)])).toEqual({ lo: 360, hi: 1440 });
  });
  it("doesn't stretch to midnight for an overnight journey's cut ends", () => {
    expect(timeWindow([blk(20 * 60, 24 * 60, false, true), blk(0, 7 * 60, true, false)])).toEqual({ lo: 480, hi: 1320 });
    expect(timeWindow([blk(21 * 60 + 30, 24 * 60, false, true)])).toEqual({ lo: 480, hi: 1380 });
    expect(timeWindow([blk(23 * 60, 24 * 60, false, true)])).toEqual({ lo: 480, hi: 1440 });
  });
});

describe("tripBookingGroups", () => {
  const bk = (id: string, type: Booking["type"], date: string | null, time = "") => ({ id, type, date, time });
  it("splits into transportation, accommodation, then food & activities, leaving out empty groups", () => {
    const list = [
      bk("dinner", "food", "2027-01-23", "20:00"),
      bk("misc", "other", "2027-01-22"),
      bk("museum", "activity", "2027-01-23", "10:00"),
      bk("out", "flight", "2027-01-22", "07:15"),
      bk("home", "train", "2027-01-24", "18:00"),
    ];
    expect(tripBookingGroups(list).map((g) => [g.label, g.items.map((b) => b.id)])).toEqual([
      ["Transportation", ["out", "home"]],
      ["Food & activities", ["misc", "museum", "dinner"]],
    ]);
    expect(tripBookingGroups([])).toEqual([]);
  });
});

describe("returnTitle", () => {
  it.each([
    ["Florence → Rome, Frecciarossa", "Rome → Florence, Frecciarossa"],
    ["FLR -> LHR", "LHR → FLR"],
    ["Florence to Paris", "Paris → Florence"],
    ["Paris, France → London, UK", "London, UK → Paris, France"],
    ["Flight from Florence to Paris", "Paris → Florence"],
    ["BA 2601 FLR → LGW", "LGW → FLR"],
    ["FLR → LGW (BA 2601)", "LGW → FLR"],
    ["Flight to Rome", "Flight to Rome (return)"],
    ["Ryanair", "Ryanair (return)"],
    ["Florence → Rome → Naples", "Florence → Rome → Naples (return)"],
    ["  ", ""],
  ])("%s", (out, back) => expect(returnTitle(out)).toBe(back));
});

describe("stillToAdd", () => {
  const pending = [
    { id: "a", text: "Trattoria" },
    { id: "b", text: "Museum" },
  ];
  it("keeps only what a half-finished save missed", () => expect(stillToAdd(pending, [{ id: "a" }, { id: "older" }])).toEqual([pending[1]]));
  it("hands back the same list when nothing was saved", () => expect(stillToAdd(pending, [{ id: "older" }])).toBe(pending));
  it("goes by id, so two alike can both be added", () => expect(stillToAdd([{ id: "c", text: "Museum" }], pending)).toHaveLength(1));
});
