/**
 * The plan as CSV files, for Google Sheet tabs that read them with
 * =IMPORTDATA("https://…/sheet/<token>.csv"). The plain URL gives two blocks, one under the other:
 * trips and to-dos, each with a title row and a header row. `?view=bookings` (bookingsCsv) gives the
 * bookings alone, for their own tab, and `?view=days` (daysCsv) one row per day.
 *
 * The blocks share a column layout so the tab can be formatted by column and keep its formatting
 * as rows come and go: A is the name, B the dates as text ("12/31 – 1/2"), C the place, time or
 * trip, D the status and H the notes. The sheet's formatting depends on that, and its
 * conditional formats find the title and header rows by the words in column A, so change
 * SECTION and the header labels only together with the sheet.
 *
 * Pure, like lib/ics.ts: the route at app/sheet/[token] does the reading.
 */
import { DOWS_LONG, scheduleDays, scheduleSpan, weekday } from "./logic";
import type { Booking, BookingStatus, BookingType, Task, Trip, TripStatus } from "./types";

type Cell = string | number | boolean | null | undefined;

/**
 * A cell as CSV. Text that starts with = + - or @ gets a leading space so a spreadsheet never takes
 * it for a formula — titles can come from email subjects via the Gmail sync, so they aren't ours.
 */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  let s = typeof v === "number" ? String(v) : v;
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = " " + s;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells: Cell[]) => cells.map(csvCell).join(",");

/** The words in column A that mark a block's title row and its header row. */
export const SECTION = {
  trips: { title: "Trips", first: "Trip" },
  tasks: { title: "To-dos", first: "Task" },
} as const;

const TRIP_STATUS: Record<TripStatus, string> = { idea: "Idea", planned: "Planned", booked: "Booked" };
const BOOKING_STATUS: Record<BookingStatus, string> = { todo: "To book", booked: "Booked", walkin: "Walk-in", review: "Check" };
const BOOKING_TYPE: Record<BookingType, string> = {
  stay: "Stay", flight: "Flight", train: "Train", bus: "Bus", car: "Car", boat: "Boat",
  food: "Food", bar: "Food", activity: "Activity", other: "Other",
};
const SOURCE: Record<string, string> = { gmail: "Gmail", manual: "App", sheet: "Planning sheet" };
/** Which of a trip's three booking columns a booking goes in; anything else stays in Bookings only. */
const TRIP_COLUMN: Partial<Record<BookingType, 0 | 1 | 2>> = {
  flight: 0, train: 0, bus: 0, car: 0, boat: 0, stay: 1, food: 2, bar: 2, activity: 2,
};
const label = (map: Record<string, string>, v: string) => map[v] ?? v;

/** "12/31", or "12/31 – 1/2" when it ends on another day. No year: the sheet is read for one season. */
export function dateRange(start: string | null, end?: string | null): string {
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  if (!start) return "";
  return end && end !== start ? `${md(start)} – ${md(end)}` : md(start);
}

/** Undated rows last; otherwise by date, then title, so the sheet doesn't reshuffle between reads. */
function byDate<T>(items: T[], date: (x: T) => string | null, title: (x: T) => string) {
  return [...items].sort((a, b) => {
    const da = date(a) ?? "9999";
    const db = date(b) ?? "9999";
    return da < db ? -1 : da > db ? 1 : title(a).localeCompare(title(b));
  });
}

export function sheetCsv(input: {
  planName: string;
  trips: Trip[];
  bookings: Booking[];
  tasks: Task[];
  updatedAt: string; // shown on the first line, so the sheet says how fresh it is
}): string {
  const tripTitle = new Map(input.trips.map((t) => [t.id, t.title]));
  const trip = (id: string | null) => (id ? tripTitle.get(id) ?? "" : "");
  const lines: string[] = [];

  lines.push(row([input.planName, null, `Copied from the trip app ${input.updatedAt}. Edits made here are overwritten.`]));

  // A trip's bookings by column, in date order, each marked if it isn't booked yet.
  const filed = new Map<string, string[][]>();
  for (const b of byDate(input.bookings, (b) => b.date, (b) => b.title)) {
    const col = TRIP_COLUMN[b.type];
    if (!b.trip_id || col === undefined) continue;
    const cols = filed.get(b.trip_id) ?? [[], [], []];
    cols[col].push(b.status === "booked" ? b.title : `${b.title} (${label(BOOKING_STATUS, b.status).toLowerCase()})`);
    filed.set(b.trip_id, cols);
  }

  lines.push("");
  lines.push(row([SECTION.trips.title]));
  lines.push(
    row([
      SECTION.trips.first, "Dates", "Where", "Status", "Transportation", "Accommodation", "Food & events",
      "Notes", "Schengen", "Added from",
    ]),
  );
  for (const t of byDate(input.trips, (t) => t.start_date, (t) => t.title)) {
    // One line each: the tab gives every row the same height, so a second line would be cut off.
    const [transport, stay, food] = (filed.get(t.id) ?? [[], [], []]).map((c) => c.join(" · "));
    lines.push(
      row([
        t.title, dateRange(t.start_date, t.end_date), t.place, label(TRIP_STATUS, t.status), transport, stay, food,
        t.notes, t.schengen, label(SOURCE, t.source),
      ]),
    );
  }

  lines.push("");
  lines.push(row([SECTION.tasks.title]));
  lines.push(row([SECTION.tasks.first, "Due", "Trip", "Status", "Assignee"]));
  for (const t of byDate(input.tasks, (t) => t.due, (t) => t.title))
    lines.push(row([t.title, dateRange(t.due), trip(t.trip_id), t.done ? "Done" : "To do", t.assignee ?? ""]));

  return lines.join("\r\n") + "\r\n";
}

export type HiddenBooking = { trip_id: string | null; booking_id: string | null };

/** The bookings nobody on the plan is kept from seeing (0022): a hidden trip takes all of its bookings. */
export function withoutHidden(bookings: Booking[], hidden: HiddenBooking[]): Booking[] {
  return bookings.filter((b) => !hidden.some((h) => (h.booking_id ? h.booking_id === b.id : !!h.trip_id && h.trip_id === b.trip_id)));
}

/**
 * The bookings alone, for the sheet's "Bookings from the app" tab: /sheet/<token>.csv?view=bookings,
 * read into B1. A title line, a header row, then every booking in date order. The tab colours each
 * row's Type cell by category and the Status cell when it isn't booked, finding both by the words
 * in BOOKINGS_HEADER's columns (E Type, D Status in the CSV; F and E in the sheet), and finds the
 * header row by BOOKINGS_HEADER[0], so change these together with the sheet.
 */
export const BOOKINGS_HEADER = [
  "Booking", "Dates", "Time", "Status", "Type", "Trip", "Provider", "Notes", "Cost", "Arrives", "Confirmation",
  "Link", "Added from",
];

export function bookingsCsv(input: { planName: string; trips: Trip[]; bookings: Booking[]; updatedAt: string }): string {
  const tripTitle = new Map(input.trips.map((t) => [t.id, t.title]));
  const lines: string[] = [];
  lines.push(row([`${input.planName}: copied from the trip app ${input.updatedAt}. Edits made here are overwritten.`]));
  lines.push(row(BOOKINGS_HEADER));
  for (const b of byDate(input.bookings, (b) => b.date, (b) => b.title))
    lines.push(
      row([
        b.title, dateRange(b.date, b.end_date), b.time, label(BOOKING_STATUS, b.status), label(BOOKING_TYPE, b.type),
        b.trip_id ? tripTitle.get(b.trip_id) ?? "" : "", b.provider, b.notes, Number(b.cost) || 0, b.arrive_time ?? "",
        b.confirmation, b.link, label(SOURCE, b.source),
      ]),
    );
  return lines.join("\r\n") + "\r\n";
}

/**
 * The plan one day per row, for the sheet's "Schedule from the app" tab: /sheet/<token>.csv?view=days,
 * read into B1. Laid out like the hand-made Schedule tab beside it: a title line, a header row, then
 * every day of the plan, gaps included — B the weekday, C the date (m/d/yy, which the sheet reads as
 * a date), D the trip if it's booked, E the trip either way, F where that night is spent, G
 * activities, H food, I journeys leaving that day. The tab finds the header by DAYS_HEADER[0].
 */
export const DAYS_HEADER = ["Day of the Week", "Date", "Confirmed Trip", "Trip", "Housing", "Activity", "Food", "Travel"];

export function daysCsv(input: {
  planName: string;
  plan: { start_date?: string | null; end_date?: string | null } | null;
  trips: Trip[];
  bookings: Booking[];
  updatedAt: string;
}): string {
  const lines: string[] = [];
  lines.push(row([`${input.planName}: copied from the trip app ${input.updatedAt}. Edits made here are overwritten.`]));
  lines.push(row(DAYS_HEADER));
  const span = scheduleSpan(input.plan, input.trips);
  const text = (b: Booking, time = false) =>
    `${b.title}${b.status === "booked" ? "" : ` (${label(BOOKING_STATUS, b.status).toLowerCase()})`}${time && b.time ? ` · ${b.time}` : ""}`;
  const join = (bs: Booking[], time = false) => bs.map((b) => text(b, time)).join(" · ");
  if (span)
    for (const d of scheduleDays(input.trips, input.bookings, span)) {
      // A day you move reads "London / Paris"; two ideas for the same days read "Munich or Copenhagen".
      const names = (keep: (t: Trip) => boolean) =>
        d.stops.map((alts) => alts.filter(keep).map((t) => t.title).join(" or ")).filter(Boolean).join(" / ");
      lines.push(
        row([
          DOWS_LONG[weekday(d.day)],
          `${Number(d.day.slice(5, 7))}/${Number(d.day.slice(8, 10))}/${d.day.slice(2, 4)}`,
          names((t) => t.status === "booked"),
          names(() => true),
          join(d.stay),
          join([...d.food.filter((b) => b.type === "activity"), ...d.other], true),
          join(d.food.filter((b) => b.type !== "activity"), true),
          join(d.transport, true),
        ]),
      );
    }
  return lines.join("\r\n") + "\r\n";
}
