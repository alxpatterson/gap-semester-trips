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
    expect(csvCell(true)).toBe("yes");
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
    expect(lines).toContain("Train,train,booked,Rome,2027-02-11,,08:10,09:45,Italo,29.9,ABC123,,,manual");
    expect(lines).toContain("Visa,yes,,Rome,");
  });
  it("starts with the plan and when it was read", () => {
    expect(lines[0]).toBe("Winter 2027,From the trip app · updated 2026-12-02 15:00 UTC");
  });
});
