import { describe, expect, it } from "vitest";
import { BOOKINGS_HEADER, bookingsCsv, csvCell, dateRange, daysCsv, sheetCsv, withoutHidden } from "./sheet";
import type { Booking, Task, Trip } from "./types";

const trip = (over: Partial<Trip>): Trip => ({
  plan_id: "p", id: "t1", title: "Rome", kind: "weekend", status: "idea", start_date: "2027-02-11",
  end_date: "2027-02-14", place: "Italy", schengen: true, notes: "", source: "sheet", created_by: null, ...over,
});
const booking = (over: Partial<Booking>): Booking => ({
  plan_id: "p", id: "b1", title: "Train", type: "train", status: "booked", trip_id: "t1", date: "2027-02-11",
  end_date: null, time: "08:10", arrive_time: "09:45", provider: "Italo", cost: 29.9, confirmation: "ABC123",
  link: "", notes: "", counts_in_budget: true, source: "manual", created_by: null, ...over,
});
const task = (over: Partial<Task>): Task => ({
  plan_id: "p", id: "k1", title: "Visa", done: false, due: null, trip_id: null, created_by: null, done_at: null, ...over,
});

describe("csvCell", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell("Austria, Czechia")).toBe('"Austria, Czechia"');
    expect(csvCell('the "nice" one')).toBe('"the ""nice"" one"');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("never hands a spreadsheet a formula", () => {
    expect(csvCell('=HYPERLINK("x")')).toBe('" =HYPERLINK(""x"")"');
    expect(csvCell("+1 555")).toBe('" +1 555"');
    expect(csvCell("@me")).toBe('" @me"');
  });
  it("leaves numbers, booleans and blanks alone", () => {
    expect(csvCell(-12.5)).toBe("-12.5");
    expect(csvCell(true)).toBe("Yes");
    expect(csvCell(null)).toBe("");
  });
});

describe("withoutHidden", () => {
  const all = [booking({}), booking({ id: "b2", trip_id: "t2" }), booking({ id: "b3", trip_id: null })];
  const left = (h: Parameters<typeof withoutHidden>[1]) => withoutHidden(all, h).map((b) => b.id);
  it("drops a hidden trip's bookings, and a booking hidden by itself", () => {
    expect(left([{ trip_id: "t1", booking_id: null }])).toEqual(["b2", "b3"]);
    expect(left([{ trip_id: null, booking_id: "b2" }])).toEqual(["b1", "b3"]);
  });
  it("leaves everything when nothing is hidden", () => {
    expect(left([])).toEqual(["b1", "b2", "b3"]);
  });
});

describe("dateRange", () => {
  it("writes month/day without leading zeros, and one day once", () => {
    expect(dateRange("2026-12-31", "2027-01-02")).toBe("12/31 – 1/2");
    expect(dateRange("2027-01-05", "2027-01-05")).toBe("1/5");
    expect(dateRange("2027-01-05", null)).toBe("1/5");
    expect(dateRange(null, "2027-01-05")).toBe("");
  });
});

describe("sheetCsv", () => {
  const csv = sheetCsv({
    planName: "Winter 2027",
    trips: [trip({}), trip({ id: "t0", title: "Certaldo", start_date: null, end_date: null }), trip({ id: "t2", title: "Paris", start_date: "2027-01-03" })],
    bookings: [booking({})],
    tasks: [task({ trip_id: "t1", done: true })],
    updatedAt: "2026-12-02 15:00 UTC",
  });
  const lines = csv.split("\r\n");

  it("puts trips in date order with undated ones last", () => {
    const start = lines.indexOf("Trips") + 2;
    expect(lines.slice(start, start + 3).map((l) => l.split(",")[0])).toEqual(["Paris", "Rome", "Certaldo"]);
  });
  it("names the trip a to-do is filed under", () => {
    expect(lines).toContain("Visa,,Rome,Done,");
  });
  it("leaves the bookings to their own tab", () => {
    expect(lines).not.toContain("Bookings");
    expect(lines.some((l) => l.startsWith("Booking,"))).toBe(false);
  });
  it("starts with the plan and when it was read", () => {
    expect(lines[0]).toBe("Winter 2027,,Copied from the trip app 2026-12-02 15:00 UTC. Edits made here are overwritten.");
  });
  it("keeps the name in A, the dates in B and the status in D for every block", () => {
    for (const [title, first] of [["Trips", "Trip"], ["To-dos", "Task"]]) {
      const h = lines[lines.indexOf(title) + 1].split(",");
      expect(h[0]).toBe(first);
      expect(h[1]).toMatch(/^(Dates|Due)$/);
      expect(h[3]).toBe("Status");
    }
  });
  it("lists a trip's bookings under transport, accommodation and food & events", () => {
    const rich = sheetCsv({
      planName: "P",
      trips: [trip({})],
      bookings: [
        booking({}),
        booking({ id: "b2", title: "Hotel Roma", type: "stay", status: "todo" }),
        booking({ id: "b3", title: "Vatican tour", type: "activity" }),
        booking({ id: "b4", title: "Dinner", type: "food", date: "2027-02-12" }),
        booking({ id: "b5", title: "Insurance", type: "other" }),
      ],
      tasks: [],
      updatedAt: "now",
    });
    expect(rich.split("\r\n")).toContain(
      'Rome,2/11 – 2/14,Italy,Idea,Train,Hotel Roma (to book),Vatican tour · Dinner,,Yes,Planning sheet',
    );
  });
});

describe("bookingsCsv", () => {
  const csv = bookingsCsv({
    planName: "Winter 2027",
    trips: [trip({})],
    bookings: [booking({}), booking({ id: "b0", title: "Visa", type: "other", status: "todo", date: null, trip_id: null })],
    updatedAt: "2026-12-02 15:00 UTC",
  });
  const lines = csv.split("\r\n");

  it("starts with the plan and when it was read, then the header", () => {
    expect(lines[0]).toBe("Winter 2027: copied from the trip app 2026-12-02 15:00 UTC. Edits made here are overwritten.");
    expect(lines[1]).toBe(BOOKINGS_HEADER.join(","));
  });
  it("lists every booking with its trip, undated ones last", () => {
    expect(lines[2]).toBe("Train,2/11,08:10,Booked,Train,Rome,Italo,,29.9,09:45,ABC123,,App");
    expect(lines[3]).toMatch(/^Visa,,.*,To book,Other,,/);
  });
  it("keeps Status in D and Type in E, where the tab colours them", () => {
    expect(BOOKINGS_HEADER[3]).toBe("Status");
    expect(BOOKINGS_HEADER[4]).toBe("Type");
  });
});

describe("daysCsv", () => {
  const base = trip({ id: "base", title: "Florence", kind: "base", start_date: "2027-02-10", end_date: "2027-02-16", place: "Florence, Italy", status: "booked" });
  const rome = trip({ id: "t1", title: "Rome", start_date: "2027-02-12", end_date: "2027-02-14", place: "Rome" });
  const csv = daysCsv({
    planName: "Gap",
    plan: { start_date: "2027-02-11", end_date: "2027-02-15" },
    trips: [base, rome],
    bookings: [
      booking({ id: "b1", title: "Italo", date: "2027-02-12", time: "08:10" }),
      booking({ id: "b2", title: "Hotel Roma", type: "stay", date: "2027-02-12", end_date: "2027-02-14", status: "todo", time: "" }),
      booking({ id: "b3", title: "Vatican", type: "activity", date: "2027-02-13", time: "" }),
    ],
    updatedAt: "now",
  });
  const lines = csv.trim().split("\r\n");
  it("has a header, then a row for every day of the plan, gaps and all", () => {
    expect(lines[1]).toBe("Day of the Week,Date,Confirmed Trip,Trip,Housing,Activity,Food,Travel");
    expect(lines.slice(2).map((l) => l.split(",").slice(0, 2).join(" "))).toEqual([
      "Thursday 2/11/27", "Friday 2/12/27", "Saturday 2/13/27", "Sunday 2/14/27", "Monday 2/15/27",
    ]);
  });
  it("names the weekend trip rather than the base it sits in, and the night's stay", () => {
    expect(lines[2]).toBe("Thursday,2/11/27,Florence,Florence,,,,");
    expect(lines[3]).toBe("Friday,2/12/27,Florence,Florence / Rome,Hotel Roma (to book),,,Italo · 08:10");
    expect(lines[4]).toBe("Saturday,2/13/27,,Rome,Hotel Roma (to book),Vatican,,");
    expect(lines[5]).toBe("Sunday,2/14/27,Florence,Rome / Florence,,,,"); // checked out: that night isn't in the hotel
  });
});
