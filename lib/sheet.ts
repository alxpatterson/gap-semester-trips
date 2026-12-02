/**
 * The plan as one CSV file, for a Google Sheet tab that reads it with
 * =IMPORTDATA("https://…/sheet/<token>.csv"). Three blocks, one under the other: trips, bookings,
 * to-dos, each with a title row and a header row.
 *
 * The blocks share a column layout so the tab can be formatted by column and keep its formatting
 * as rows come and go: A and B are dates, C is the name, D is the time (or a short detail),
 * E is the status, F the type and G the notes. The sheet's formatting depends on that, and its
 * conditional formats find the title and header rows by the words in column A, so change
 * SECTION and the header labels only together with the sheet.
 *
 * Pure, like lib/ics.ts: the route at app/sheet/[token] does the reading.
 */
import type { Booking, BookingStatus, BookingType, Task, Trip, TripKind, TripStatus } from "./types";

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
  trips: { title: "Trips", first: "Start" },
  bookings: { title: "Bookings", first: "Date" },
  tasks: { title: "To-dos", first: "Due" },
} as const;

const TRIP_STATUS: Record<TripStatus, string> = { idea: "Idea", planned: "Planned", booked: "Booked" };
const TRIP_KIND: Record<TripKind, string> = { base: "Base", weekend: "Weekend trip", travel: "Travel", other: "Other" };
const BOOKING_STATUS: Record<BookingStatus, string> = { todo: "To book", booked: "Booked", review: "Check" };
const BOOKING_TYPE: Record<BookingType, string> = {
  stay: "Stay", flight: "Flight", train: "Train", bus: "Bus", car: "Car", boat: "Boat",
  food: "Food", activity: "Activity", other: "Other",
};
const SOURCE: Record<string, string> = { gmail: "Gmail", manual: "App", sheet: "Planning sheet" };
const label = (map: Record<string, string>, v: string) => map[v] ?? v;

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

  lines.push("");
  lines.push(row([SECTION.trips.title]));
  lines.push(row([SECTION.trips.first, "End", "Trip", "Where", "Status", "Type", "Notes", "Schengen", "Added from"]));
  for (const t of byDate(input.trips, (t) => t.start_date, (t) => t.title))
    lines.push(
      row([
        t.start_date, t.end_date, t.title, t.place, label(TRIP_STATUS, t.status), label(TRIP_KIND, t.kind),
        t.notes, t.schengen, label(SOURCE, t.source),
      ]),
    );

  lines.push("");
  lines.push(row([SECTION.bookings.title]));
  lines.push(
    row([
      SECTION.bookings.first, "Ends", "Booking", "Time", "Status", "Type", "Notes", "Trip", "Provider", "Cost",
      "Arrives", "Confirmation", "Link", "Added from",
    ]),
  );
  for (const b of byDate(input.bookings, (b) => b.date, (b) => b.title))
    lines.push(
      row([
        b.date, b.end_date, b.title, b.time, label(BOOKING_STATUS, b.status), label(BOOKING_TYPE, b.type), b.notes,
        trip(b.trip_id), b.provider, Number(b.cost) || 0, b.arrive_time ?? "", b.confirmation, b.link,
        label(SOURCE, b.source),
      ]),
    );

  lines.push("");
  lines.push(row([SECTION.tasks.title]));
  lines.push(row([SECTION.tasks.first, null, "Task", "Trip", "Status", "Assignee"]));
  for (const t of byDate(input.tasks, (t) => t.due, (t) => t.title))
    lines.push(row([t.due, null, t.title, trip(t.trip_id), t.done ? "Done" : "To do", t.assignee ?? ""]));

  return lines.join("\r\n") + "\r\n";
}
