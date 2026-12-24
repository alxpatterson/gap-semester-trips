import { describe, expect, it } from "vitest";
import { IMPORT_HEADER, importPrompt, parseCsv, readCost, readDate, readImport, templateCsv, widenedRange } from "./import";
import type { Booking, Trip } from "./types";

const none = { trips: [] as Trip[], bookings: [] as Booking[] };
const H = IMPORT_HEADER.join(",");
const csv = (...rows: string[]) => [H, ...rows].join("\n");

describe("reading the file", () => {
  it("keeps commas, quotes and line breaks inside quotes", () => {
    expect(parseCsv('a,b\r\n"x, ""y""\nz",2')).toEqual([["a", "b"], ['x, "y"\nz', "2"]]);
  });
  it("reads semicolons, tabs, a byte-order mark and a code block", () => {
    expect(parseCsv("Type;Title\ntrip;Rome, Italy")[1]).toEqual(["trip", "Rome, Italy"]);
    expect(parseCsv("\uFEFFType\tTitle\ntrip\tRome")).toEqual([["Type", "Title"], ["trip", "Rome"]]);
    expect(parseCsv("Here you go!\n```csv\nType,Title\ntrip,Rome\n```\nI wasn't sure about, well, much")).toEqual([["Type", "Title"], ["trip", "Rome"]]);
  });
  it("reads dates however a spreadsheet leaves them, and refuses impossible ones", () => {
    for (const d of ["2027-02-03", "2/3/2027", "2/3/27", "Feb 3, 2027", "3 February 2027", "Wed, Feb 3rd 2027", "3-Feb-2027"]) expect(readDate(d)).toBe("2027-02-03");
    expect(readDate("3/2/2027", true)).toBe("2027-02-03");
    for (const d of ["2027-02-30", "Feb 3", "soon", "13/13/2027"]) expect(readDate(d)).toBeNull();
  });
  it("reads costs with signs and either decimal mark", () => {
    expect(["$1,234.50", "1.234,50 €", "EUR 120", "45,5", "0"].map(readCost)).toEqual([1234.5, 1234.5, 120, 45.5, 0]);
    expect(["about 40?", "-5", "free"].map(readCost)).toEqual([null, null, null]);
  });
});

describe("importing a plan", () => {
  it("reads its own template without a complaint", () => {
    const r = readImport(templateCsv("2027-02-12"), none);
    expect(r.warnings).toEqual([]);
    expect(r.trips).toMatchObject([{ title: "Lisbon weekend", kind: "weekend", status: "booked", start_date: "2027-02-12", end_date: "2027-02-15", schengen: true }]);
    expect(r.bookings.map((b) => [b.type, b.status, b.trip, b.time, b.arrive_time, b.cost])).toEqual([
      ["flight", "booked", "t0", "18:10", "20:15", 120],
      ["stay", "booked", "t0", "15:00", "", 210],
      ["food", "todo", "t0", "20:30", "", 0],
    ]);
  });
  it("reads a walk-in however it's written", () => {
    for (const w of ["walk-in", "Walk in", "WALKIN"]) expect(readImport(csv(`food,,Kiln,2027-01-02,,,,,${w},,,,,`), none).bookings[0].status).toBe("walkin");
  });
  it("works out day/month order from the whole file, and says when it can't", () => {
    const eu = readImport(csv("trip,,Rome,3/4/2027,25/4/2027,,,Rome,,,,,,"), none);
    expect(eu.trips[0]).toMatchObject({ start_date: "2027-04-03", end_date: "2027-04-25", kind: "travel" });
    expect(eu.warnings).toEqual([]);
    expect(readImport(csv("trip,,Rome,3/4/2027,3/6/2027,,,Rome,,,,,,"), none).warnings[0]).toMatch(/month\/day/);
  });
  it("makes a trip its bookings name, and picks the visit that covers the day", () => {
    const r = readImport(csv("hotel,Tokyo,Hotel,2027-06-01,2027-06-09,,,,,,,,,", "trip,,Rome,2027-01-08,2027-01-10,,,Rome,,,,,,", "trip,,Rome,2027-03-05,2027-03-07,,,Rome,,,,,,", "food,rome,Lunch,2027-03-06,,,,,,,,,,"), none);
    expect(r.trips.map((t) => [t.title, t.start_date, t.end_date])).toEqual([["Rome", "2027-01-08", "2027-01-10"], ["Rome", "2027-03-05", "2027-03-07"], ["Tokyo", "2027-06-01", "2027-06-09"]]);
    expect(r.bookings.map((b) => [b.type, b.trip])).toEqual([["stay", "t2"], ["food", "t1"]]);
  });
  it("adds nothing the second time", () => {
    const text = templateCsv("2027-02-12");
    const first = readImport(text, none);
    const have = { trips: first.trips.map((t) => ({ ...t, id: "x1" })) as unknown as Trip[], bookings: first.bookings as unknown as Booking[] };
    const again = readImport(text, have);
    expect(again.bookings).toEqual([]);
    expect(again.trips.map((t) => t.existing)).toEqual(["x1"]);
    expect(again.already).toBe(4);
  });
  it("blanks what it can't read and says so", () => {
    const r = readImport(csv("spaceship,,Moon,2027-05-09,2027-05-01,late,,,,lots,,,javascript:alert(1),"), none);
    expect(r.bookings[0]).toMatchObject({ type: "other", date: "2027-05-09", end_date: null, time: "", cost: 0, link: "", trip: null });
    expect(r.warnings).toHaveLength(4);
  });
  it("explains a file that isn't the template", () => {
    expect(readImport("City,Hotel\nRome,Hilton", none).error).toMatch(/template/);
    expect(readImport(H, none).error).toMatch(/no trips/);
    expect(readImport(" ", none).error).not.toBe("");
  });
  it("widens the plan only as far as it needs", () => {
    const r = readImport(templateCsv("2027-02-12"), none);
    expect(widenedRange({ start: "2027-01-01", end: "2027-03-01" }, r)).toBeNull();
    expect(widenedRange({ start: "2027-02-14", end: "2027-03-01" }, r)).toEqual({ start: "2027-02-12", end: "2027-03-01" });
  });
  it("gives a prompt whose own example imports cleanly", () => {
    const p = importPrompt({ currency: "EUR", range: { start: "2027-06-01", end: "2027-06-20" } });
    expect(p).toContain("plain number in EUR");
    const r = readImport(p.slice(p.indexOf("Example:\n") + 9, p.indexOf("\n\nGive me the result")), none);
    expect([r.trips.length, r.bookings.length, r.warnings.length]).toEqual([1, 3, 0]);
  });
});
