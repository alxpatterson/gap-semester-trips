/**
 * The plan as one CSV file, for a Google Sheet tab that reads it with
 * =IMPORTDATA("https://…/sheet/<token>.csv"). Three blocks, one under the other: trips, bookings,
 * to-dos, each with its own header row, so the tab grows with the plan and needs no layout.
 *
 * Pure, like lib/ics.ts: the route at app/sheet/[token] does the reading.
 */
import type { Booking, Task, Trip } from "./types";

/**
 * A cell as CSV. Text that starts with = + - or @ gets a leading space so a spreadsheet never takes
 * it for a formula — titles can come from email subjects via the Gmail sync, so they aren't ours.
 */
export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  let s = typeof v === "number" ? String(v) : v;
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = " " + s;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells: (string | number | boolean | null | undefined)[]) => cells.map(csvCell).join(",");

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

  lines.push(row([input.planName, `From the trip app · updated ${input.updatedAt}`]));
  lines.push("");

  lines.push(row(["Trips"]));
  lines.push(row(["Title", "Status", "Kind", "Start", "End", "Where", "Schengen", "Notes", "Source"]));
  for (const t of byDate(input.trips, (t) => t.start_date, (t) => t.title))
    lines.push(row([t.title, t.status, t.kind, t.start_date, t.end_date, t.place, t.schengen, t.notes, t.source]));
  lines.push("");

  lines.push(row(["Bookings"]));
  lines.push(
    row(["Title", "Type", "Status", "Trip", "Date", "End", "Time", "Arrives", "Provider", "Cost", "Confirmation", "Link", "Notes", "Source"]),
  );
  for (const b of byDate(input.bookings, (b) => b.date, (b) => b.title))
    lines.push(
      row([
        b.title, b.type, b.status, trip(b.trip_id), b.date, b.end_date, b.time, b.arrive_time ?? "",
        b.provider, Number(b.cost) || 0, b.confirmation, b.link, b.notes, b.source,
      ]),
    );
  lines.push("");

  lines.push(row(["To-dos"]));
  lines.push(row(["Task", "Done", "Due", "Trip", "Assignee"]));
  for (const t of byDate(input.tasks, (t) => t.due, (t) => t.title))
    lines.push(row([t.title, t.done, t.due, trip(t.trip_id), t.assignee ?? ""]));

  return lines.join("\r\n") + "\r\n";
}
