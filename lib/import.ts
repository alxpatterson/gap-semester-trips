/**
 * Bringing in a trip planned somewhere else. The person gives their old plan to Claude (or any
 * assistant) with importPrompt(), gets a CSV back in the template below, and the app reads it here.
 *
 * Pure, and forgiving on purpose: the file has often been through a spreadsheet, which rewrites
 * dates, or a chat window, which wraps it in a code block. Anything it can't read is left blank and
 * said so in `warnings`, never guessed at silently, and nothing is saved until the preview is confirmed.
 */
import { csvCell } from "./sheet";
import { addDays, dayNum, hhmm, parseTime, type PlanRange } from "./logic";
import { schengenOf } from "./places";
import type { Booking, BookingType, Trip, TripStatus } from "./types";

export const IMPORT_HEADER = ["Type", "Trip", "Title", "Start date", "End date", "Start time", "End time", "Place", "Status", "Cost", "Provider", "Confirmation", "Link", "Notes"];
export const MAX_IMPORT_ROWS = 500;

type Field = "type" | "trip" | "title" | "start" | "end" | "time" | "arrive" | "place" | "status" | "cost" | "provider" | "confirmation" | "link" | "notes";
const HEADINGS: Record<string, Field> = {
  type: "type", trip: "trip", "trip name": "trip", title: "title", name: "title",
  "start date": "start", start: "start", date: "start", "end date": "end", end: "end",
  "start time": "time", time: "time", "end time": "arrive", "arrival time": "arrive",
  place: "place", where: "place", location: "place", status: "status", cost: "cost", price: "cost",
  provider: "provider", confirmation: "confirmation", "confirmation code": "confirmation", link: "link", url: "link", notes: "notes", note: "notes",
};

const TYPES: Record<string, BookingType> = {
  stay: "stay", hotel: "stay", hostel: "stay", airbnb: "stay", apartment: "stay", accommodation: "stay", accomodation: "stay", lodging: "stay", housing: "stay",
  flight: "flight", plane: "flight", train: "train", rail: "train", bus: "bus", coach: "bus",
  car: "car", "rental car": "car", "car rental": "car", drive: "car", boat: "boat", ferry: "boat", cruise: "boat",
  food: "food", restaurant: "food", dinner: "food", lunch: "food", breakfast: "food",
  bar: "bar", pub: "bar", "pub / bar": "bar", drinks: "bar", brewery: "bar",
  activity: "activity", event: "activity", tour: "activity", sight: "activity", sightseeing: "activity", museum: "activity", other: "other",
};

export type ImportedTrip = Pick<Trip, "title" | "kind" | "status" | "start_date" | "end_date" | "place" | "schengen" | "notes"> & {
  key: string;
  existing: string | null; // the id of a trip already in the plan, which is used rather than added again
};
export type ImportedBooking = Pick<Booking, "title" | "type" | "status" | "date" | "end_date" | "time" | "arrive_time" | "provider" | "cost" | "confirmation" | "link" | "notes" | "counts_in_budget"> & {
  trip: string | null; // the key of its trip
};
export type Imported = {
  trips: ImportedTrip[];
  bookings: ImportedBooking[];
  already: number; // rows the plan holds, left alone, so importing a file twice is harmless
  warnings: string[];
  error: string; // set when nothing could be read
};

/** Rows of cells. Commas, semicolons (European spreadsheets) or tabs (pasted from a sheet); quotes may hold line breaks. */
export function parseCsv(input: string): string[][] {
  let text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const fenced = /```[^\n]*\n([\s\S]*?)```/.exec(text);
  if (fenced) text = fenced[1];
  const lines = text.trimStart().split("\n");
  const head = lines.find((l) => /type/i.test(l) && /title/i.test(l) && /[,;\t]/.test(l)) ?? lines[0];
  const sep = [",", ";", "\t"].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) (quoted = true), (cell = "");
    else if (c === sep) row.push(cell.trim()), (cell = "");
    else if (c === "\n") row.push(cell.trim()), rows.push(row), (row = []), (cell = "");
    else cell += c;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}

const real = (y: number, m: number, d: number) => {
  if (y < 1900 || y > 2200) return null;
  const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === s ? s : null;
};
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/;
const MONTH = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A date with its year, or null. `dayFirst` settles 3/4/2027, which is two different days. */
export function readDate(text: string, dayFirst = false): string | null {
  const s = text.trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return real(+m[1], +m[2], +m[3]);
  m = SLASHED.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return dayFirst ? real(y, +m[2], +m[1]) : real(y, +m[1], +m[2]);
  }
  const w = s.toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/, "").replace(/(\d)(st|nd|rd|th)\b/, "$1").replace(/,/g, " ");
  m = /^([a-z]{3,9})\.?\s+(\d{1,2})\s+(\d{4})$/.exec(w);
  if (m) return MONTH.includes(m[1].slice(0, 3)) ? real(+m[3], MONTH.indexOf(m[1].slice(0, 3)) + 1, +m[2]) : null;
  m = /^(\d{1,2})[\s-]+([a-z]{3,9})\.?[\s-]+(\d{4})$/.exec(w);
  return m && MONTH.includes(m[2].slice(0, 3)) ? real(+m[3], MONTH.indexOf(m[2].slice(0, 3)) + 1, +m[1]) : null;
}

/** "$1,234.50", "1.234,50 €" and "120" are amounts; "about 40?" is not. */
export function readCost(text: string): number | null {
  let s = text.replace(/[\s\u00a0]/g, "").replace(/^[A-Za-z]{0,3}[$€£¥]?|[$€£¥]?[A-Za-z]{0,3}$/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s) || /^\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s) * 100) / 100;
  return n <= 1e6 ? n : null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const covers = (t: Pick<Trip, "start_date" | "end_date">, d: string | null) => !!d && !!t.start_date && t.start_date <= d && d <= (t.end_date || t.start_date);

export function readImport(text: string, have: { trips: Trip[]; bookings: Booking[] }): Imported {
  const out: Imported = { trips: [], bookings: [], already: 0, warnings: [], error: "" };
  const fail = (error: string) => ({ ...out, error });
  const rows = parseCsv(text);
  // An assistant may have written a line of its own above the table.
  const at = rows.findIndex((r) => {
    const f = r.map((h) => HEADINGS[h.toLowerCase()]);
    return f.includes("type") && f.includes("title");
  });
  if (at < 0) return fail("This doesn't look like the template: it needs a first row starting with Type, Trip, Title. Ask Claude to use the exact column names from the prompt.");
  const fields = rows[at].map((h) => HEADINGS[h.toLowerCase()]);
  const body = rows.slice(at + 1).map((r, i) => {
    const o = {} as Record<Field, string>;
    for (const f of Object.values(HEADINGS)) o[f] = "";
    r.forEach((v, c) => fields[c] && (o[fields[c]] ||= v));
    return { ...o, line: at + i + 2 };
  });
  if (!body.length) return fail("There are no trips or bookings in this file, only the column names.");
  if (body.length > MAX_IMPORT_ROWS) return fail(`That's ${body.length} rows. Import up to ${MAX_IMPORT_ROWS} at a time.`);

  // A spreadsheet rewrites dates in its own country's order. One day past the 12th settles it for the file.
  const slashed = body.flatMap((r) => [r.start, r.end]).map((d) => SLASHED.exec(d)).filter((m) => m !== null);
  const dayFirst = slashed.some((m) => +m[1] > 12) && !slashed.some((m) => +m[2] > 12);
  if (slashed.length && !slashed.some((m) => +m[1] > 12 || +m[2] > 12)) out.warnings.push("Dates like 3/4 were read as month/day. Check them below.");

  const dates = (r: (typeof body)[number], name: string) => {
    const one = (v: string) => {
      const d = v ? readDate(v, dayFirst) : null;
      if (v && !d) out.warnings.push(`${name}: couldn't read the date "${v.slice(0, 30)}", so it's left blank.`);
      return d;
    };
    const start = one(r.start);
    let end = one(r.end);
    if (start && end && end < start) {
      out.warnings.push(`${name}: it ends before it starts, so the end date is left blank.`);
      end = null;
    }
    return start ? { start, end } : { start: end, end: null };
  };

  const kindOf = (start: string | null, end: string | null): Trip["kind"] => (start && end && dayNum(end) - dayNum(start) > 4 ? "travel" : "weekend");
  const addTrip = (t: Omit<ImportedTrip, "key" | "existing" | "schengen">) => {
    if (out.trips.some((x) => same(x.title, t.title) && x.start_date === t.start_date)) return;
    const old = have.trips.find((x) => same(x.title, t.title) && (x.start_date === t.start_date || !x.start_date || !t.start_date));
    if (old) out.already++;
    // A place nobody can read counts as Schengen, as in the Home sheet: the safe side of the 90 days.
    out.trips.push({ ...t, schengen: schengenOf(t) ?? true, key: `t${out.trips.length}`, existing: old?.id ?? null });
  };

  const isTrip = (r: { type: string }) => /^(trip|base|home base)$/i.test(r.type);
  for (const r of body.filter(isTrip)) {
    const title = (r.title || r.trip || r.place).slice(0, 80);
    if (!title) {
      out.warnings.push(`Row ${r.line}: a trip with no name, so it's left out.`);
      continue;
    }
    const { start, end } = dates(r, title);
    const status = r.status.toLowerCase();
    addTrip({
      title,
      kind: /base/i.test(r.type) ? "base" : kindOf(start, end),
      status: (["idea", "planned", "booked"].includes(status) ? status : "planned") as TripStatus,
      start_date: start,
      end_date: end,
      place: r.place.slice(0, 120),
      notes: r.notes.slice(0, 1000),
    });
  }

  const read = body.filter((r) => !isTrip(r)).map((r) => {
    const said = r.type.toLowerCase();
    const type = TYPES[said] ?? "other";
    const title = (r.title || r.provider || r.place).slice(0, 100);
    if (title && !TYPES[said]) out.warnings.push(`${title}: "${r.type.slice(0, 30) || "no type"}" isn't a type the app knows, so it's filed under Other.`);
    return { r, type, title, ...dates(r, title || `Row ${r.line}`) };
  });

  // A trip that only its bookings mention still gets made, covering their dates.
  const named = (name: string) => out.trips.filter((t) => same(t.title, name));
  for (const { r } of read) {
    if (!r.trip || named(r.trip.slice(0, 80)).length) continue;
    const old = have.trips.find((t) => same(t.title, r.trip));
    const days = read.filter((x) => same(x.r.trip, r.trip)).flatMap((x) => [x.start, x.end]).filter((d) => d !== null).sort();
    const start = old ? old.start_date : days[0] ?? null;
    const end = old ? old.end_date : days.length > 1 ? days[days.length - 1] : null;
    addTrip({ title: r.trip.slice(0, 80), kind: kindOf(start, end), status: "planned", start_date: start, end_date: end, place: "", notes: "" });
  }

  for (const { r, type, title, start, end } of read) {
    if (!title) {
      out.warnings.push(`Row ${r.line}: a booking with no title, so it's left out.`);
      continue;
    }
    if (have.bookings.some((b) => same(b.title, title) && b.type === type && b.date === start)) {
      out.already++;
      continue;
    }
    const clock = (v: string) => {
      const t = v ? parseTime(v) : null;
      if (v && !t) out.warnings.push(`${title}: couldn't read the time "${v.slice(0, 30)}", so it's left blank.`);
      return t ? hhmm(t.h * 60 + t.m) : "";
    };
    const cost = r.cost ? readCost(r.cost) : 0;
    if (cost === null) out.warnings.push(`${title}: couldn't read the cost "${r.cost.slice(0, 30)}", so it's left at 0.`);
    // Only web links: the app turns this into something to tap.
    const link = /^https?:\/\/\S+$/i.test(r.link) ? r.link.slice(0, 500) : "";
    const options = named(r.trip.slice(0, 80));
    const place = r.place && !title.toLowerCase().includes(r.place.toLowerCase()) ? `Where: ${r.place}` : "";
    out.bookings.push({
      title,
      type,
      status: /^(booked|confirmed|paid|yes)$/i.test(r.status) ? "booked" : /^walk[- ]?ins?$/i.test(r.status) ? "walkin" : "todo",
      date: start,
      end_date: end,
      time: clock(r.time),
      arrive_time: ["flight", "train", "bus", "car", "boat"].includes(type) ? clock(r.arrive) : "",
      provider: r.provider.slice(0, 60),
      cost: cost ?? 0,
      confirmation: r.confirmation.slice(0, 40),
      link,
      notes: [place, r.notes].filter(Boolean).join("\n").slice(0, 1000),
      counts_in_budget: true,
      trip: (options.find((t) => covers(t, start)) ?? options[0])?.key ?? null,
    });
  }
  return out;
}

/** The plan's dates, moved outward just enough to show everything being imported; null when they already do. The calendar shows nothing outside them. */
export function widenedRange(range: PlanRange, data: Pick<Imported, "trips" | "bookings">): PlanRange | null {
  const days = [...data.trips.flatMap((t) => [t.start_date, t.end_date]), ...data.bookings.flatMap((b) => [b.date, b.end_date])].filter((d) => d !== null).sort();
  if (!days.length) return null;
  const start = days[0] < range.start ? days[0] : range.start;
  const end = days[days.length - 1] > range.end ? days[days.length - 1] : range.end;
  return start === range.start && end === range.end ? null : { start, end };
}

const EXAMPLE = (d: string): string[][] => [
  ["trip", "", "Lisbon weekend", d, addDays(d, 3), "", "", "Lisbon, Portugal", "booked", "", "", "", "", ""],
  ["flight", "Lisbon weekend", "Flight to Lisbon", d, "", "18:10", "20:15", "", "booked", "120", "TAP", "", "", ""],
  ["stay", "Lisbon weekend", "Apartment in Alfama", d, addDays(d, 3), "15:00", "", "Alfama, Lisbon", "booked", "210", "Airbnb", "", "", "Key box by the door"],
  ["food", "Lisbon weekend", "Fado dinner", addDays(d, 1), "", "20:30", "", "", "to book", "", "", "", "", ""],
];

/** The template with an example trip in it, for filling in by hand. */
export const templateCsv = (day: string) => [IMPORT_HEADER, ...EXAMPLE(day)].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** What the person gives Claude along with their old plan. */
export function importPrompt({ currency, range }: { currency: string; range: PlanRange }): string {
  return `I'm moving my travel plans into a trip planner app that imports a CSV file. Turn the plans I give you into that CSV.

They may be a spreadsheet, a document, forum posts or rough notes. If I haven't given you any plans yet, ask me to paste or attach them. Read all of it, including every tab.

Use exactly these columns, in this order, with this first row:
${IMPORT_HEADER.join(",")}

One row for each trip, and one row for each booking or plan within it.

- Type: "trip" for a trip or one stop on a longer trip. Otherwise stay, flight, train, bus, car, boat, food, bar (a pub or bar), activity or other. Use "base" only for a place I live for weeks and take other trips from.
- Trip: on a booking, the Title of the trip it belongs to, spelled exactly the same. Blank on a trip row.
- Title: a short name, such as "Rome weekend" or "Flight to Rome". Always filled in.
- Start date, End date: YYYY-MM-DD, always with the year. For a stay, check-in and check-out. For a journey, the end date only if it arrives on a later day.
- Start time, End time: 24-hour, such as 18:10. For a journey, departure and arrival, each in local time.
- Place: city and country, such as "Rome, Italy". Always fill this in on a trip row.
- Status: for a trip, idea, planned or booked. For anything else, booked if it is confirmed or paid, "walk-in" if it takes no reservations, otherwise "to book".
- Cost: my own share as a plain number in ${currency}. If the price is in another currency, leave Cost blank and put the price in Notes.
- Provider, Confirmation, Link: the airline, hotel or company, the confirmation code, and the web address.
- Notes: anything useful that fits nowhere else.

Rules:
- Don't make anything up. Leave a cell blank if my plans don't say.
- Don't leave anything out. If something doesn't fit, add it as "other" or put it in Notes.
- Put quotes around any cell that contains a comma, a quote mark or a line break.
- My planner currently covers ${range.start} to ${range.end}. Use that to work out a missing year. If a date is still unclear, ask me before you make the file.

Example:
${[IMPORT_HEADER, ...EXAMPLE(range.start)].map((r) => r.map(csvCell).join(",")).join("\n")}

Give me the result as a CSV file I can download. If you can't make files, put it in one code block. Then list anything you were unsure about.`;
}
