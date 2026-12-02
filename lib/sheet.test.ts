import { describe, expect, it } from "vitest";
import { csvCell, sheetCsv } from "./sheet";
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
  it("names the trip a booking or to-do is filed under", () => {
    expect(lines).toContain("Train,2027-02-11,,08:10,Booked,Train,Rome,Italo,,29.9,09:45,ABC123,,App");
    expect(lines).toContain("Visa,,,Rome,Done,");
  });
  it("starts with the plan and when it was read", () => {
    expect(lines[0]).toBe("Winter 2027,,Copied from the trip app 2026-12-02 15:00 UTC. Edits made here are overwritten.");
  });
  it("keeps the name in A, dates in B and C and the status in E for every block", () => {
    for (const [title, first] of [["Trips", "Trip"], ["Bookings", "Booking"], ["To-dos", "Task"]]) {
      const h = lines[lines.indexOf(title) + 1].split(",");
      expect(h[0]).toBe(first);
      expect(h[4]).toBe("Status");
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
      'Rome,2027-02-11,2027-02-14,Italy,Idea,Train,Hotel Roma (to book),"Vatican tour\nDinner",,Yes,Planning sheet',
    );
  });
});
