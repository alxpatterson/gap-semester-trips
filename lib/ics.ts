/**
 * iCalendar (RFC 5545) output, so a plan can be subscribed to from Google Calendar, Apple
 * Calendar or Outlook instead of only being read in the app.
 *
 * Two things are built from the same pieces: a whole-plan feed served at /calendar/<token>.ics
 * and a single event for the "Add to calendar" button on a booking. Everything here is pure, so
 * it runs on the server for the feed and in the browser for the button.
 *
 * Times are deliberately *floating* — a DTSTART with no timezone and no Z. The app stores a time
 * as text ("09:40") and never records which zone it was written in, so pinning one would be a
 * guess. Floating means every client shows 09:40, which is what someone reading "09:40" wants.
 */
import type { Booking, Plan, Trip } from "./types";
import { addDays, GUESS_HOURS as HOURS, parseTime } from "./logic";

export { parseTime };

const CRLF = "\r\n";

/**
 * Fold at 75 octets, per RFC 5545 — counted in UTF-8 bytes, and never mid-character.
 * TextEncoder rather than Buffer, because this module also runs in the browser.
 */
export function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const decoder = new TextDecoder();
  const out: string[] = [];
  let at = 0;
  let limit = 75; // the first line gets 75; continuations lose one octet to the leading space
  while (at < bytes.length) {
    let take = Math.min(limit, bytes.length - at);
    // Don't cut a multi-byte character in half: 0b10xxxxxx is a continuation byte.
    while (take > 1 && (bytes[at + take] & 0xc0) === 0x80) take--;
    out.push(decoder.decode(bytes.subarray(at, at + take)));
    at += take;
    limit = 74;
  }
  return out.join(`${CRLF} `);
}

/** Escape a TEXT value: backslash, semicolon, comma and newlines. */
export const escapeText = (s: string) =>
  String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");

/** 2027-01-05 → 20270105, for a VALUE=DATE property. */
export const icsDate = (d: string) => d.replace(/-/g, "");

/** A UTC timestamp for DTSTAMP. */
export const icsStamp = (iso: string) => `${iso.slice(0, 19).replace(/[-:]/g, "")}Z`;

/** A floating date-time: 2027-01-05 + 9:40 → 20270105T094000. */
export const icsLocal = (date: string, h: number, m: number) =>
  `${icsDate(date)}T${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}00`;

/** Stable and unique: the row id already is, within its plan. */
export const uid = (kind: "trip" | "booking", id: string, planId: string) => `${kind}-${id}.${planId}@trip-planner`;

const STATUS: Record<Booking["status"], string> = { booked: "CONFIRMED", walkin: "CONFIRMED", todo: "TENTATIVE", review: "TENTATIVE" };

/** Unbooked things say so in the title, since a calendar shows nothing else about them. */
const PREFIX: Record<Booking["status"], string> = { booked: "", walkin: "Walk-in: ", todo: "To book: ", review: "Check: " };

type Line = [string, string];

function vevent(lines: Line[]): string[] {
  return ["BEGIN:VEVENT", ...lines.filter(([, v]) => v !== "").map(([k, v]) => fold(`${k}:${v}`)), "END:VEVENT"];
}

/** A trip becomes one all-day block, so the calendar shows where you are. */
export function tripEvent(trip: Trip, planId: string, stamp: string): string[] {
  if (!trip.start_date) return [];
  const last = trip.end_date || trip.start_date;
  return vevent([
    ["UID", uid("trip", trip.id, planId)],
    ["DTSTAMP", stamp],
    ["DTSTART;VALUE=DATE", icsDate(trip.start_date)],
    ["DTEND;VALUE=DATE", icsDate(addDays(last, 1))],
    ["SUMMARY", escapeText(trip.title)],
    ["LOCATION", escapeText(trip.place)],
    ["DESCRIPTION", escapeText(trip.notes)],
    ["STATUS", trip.status === "booked" ? "CONFIRMED" : "TENTATIVE"],
    ["TRANSP", "TRANSPARENT"],
    ["SEQUENCE", "0"],
  ]);
}

/** A wall-clock moment, with no zone: 2027-01-05 at 9:40. */
export type Wall = { date: string; h: number; m: number };

/**
 * When a booking happens: whole days (the end exclusive, as calendars count them) or a start and
 * end by the clock. The feed and the Google Calendar sync (lib/gcal.ts) both read it here.
 */
export type BookingSpan =
  | { allDay: true; start: string; end: string }
  | { allDay: false; start: Wall; end: Wall; /** No arrival time was given, so the length is a guess. */ guessed: boolean };

const later = (date: string, h: number, m: number, hours: number): Wall => {
  const end = h + hours;
  return end < 24 ? { date, h: end, m } : { date: addDays(date, 1), h: end - 24, m };
};

export function bookingSpan(b: Pick<Booking, "type" | "date" | "end_date" | "time" | "arrive_time">): BookingSpan | null {
  if (!b.date) return null;
  const at = parseTime(b.time);
  // A stay covers the nights between check-in and check-out, and the end is exclusive — so the
  // check-out date is the end, not the day after it.
  if (b.type === "stay" && b.end_date && b.end_date > b.date) return { allDay: true, start: b.date, end: b.end_date };
  if (at) {
    const start = { date: b.date, ...at };
    const arrives = parseTime(b.arrive_time);
    if (!arrives) return { allDay: false, start, end: later(b.date, at.h, at.m, HOURS[b.type]), guessed: true };
    // end_date holds the arrival day when one was given. Without it, an arrival no later than the
    // departure can only mean the overnight case, so it lands the next morning.
    const sameDay = arrives.h * 60 + arrives.m > at.h * 60 + at.m;
    const lands = b.end_date && b.end_date > b.date ? b.end_date : sameDay ? b.date : addDays(b.date, 1);
    return { allDay: false, start, end: { date: lands, ...arrives }, guessed: false };
  }
  const last = b.end_date && b.end_date > b.date ? b.end_date : b.date;
  return { allDay: true, start: b.date, end: addDays(last, 1) };
}

export const bookingTitle = (b: Pick<Booking, "status" | "title">) => `${PREFIX[b.status]}${b.title}`;

export const bookingDetails = (b: Booking, trip: Trip | undefined) =>
  [b.provider && `Booked with ${b.provider}`, b.confirmation && `Confirmation ${b.confirmation}`, trip && `Trip: ${trip.title}`, b.notes].filter(Boolean) as string[];

export function bookingEvent(booking: Booking, trip: Trip | undefined, planId: string, stamp: string): string[] {
  const b = booking;
  const span = bookingSpan(b);
  if (!span) return [];
  const start: Line = span.allDay ? ["DTSTART;VALUE=DATE", icsDate(span.start)] : ["DTSTART", icsLocal(span.start.date, span.start.h, span.start.m)];
  const end: Line = span.allDay ? ["DTEND;VALUE=DATE", icsDate(span.end)] : ["DTEND", icsLocal(span.end.date, span.end.h, span.end.m)];
  const details = bookingDetails(b, trip);

  return vevent([
    ["UID", uid("booking", b.id, planId)],
    ["DTSTAMP", stamp],
    start,
    end,
    ["SUMMARY", escapeText(bookingTitle(b))],
    ["LOCATION", escapeText(trip?.place ?? "")],
    ["DESCRIPTION", escapeText(details.join("\n"))],
    ["URL", /^https?:\/\//i.test(b.link) ? b.link : ""],
    ["STATUS", STATUS[b.status]],
    ["SEQUENCE", "0"],
  ]);
}

const wrap = (name: string, body: string[], extra: Line[] = []) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//gap-semester-trips//Trip planner//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    fold(`X-WR-CALNAME:${escapeText(name)}`),
    ...extra.map(([k, v]) => fold(`${k}:${v}`)),
    ...body,
    "END:VCALENDAR",
  ].join(CRLF) + CRLF;

/**
 * The whole plan as one subscribable calendar. Google refreshes a subscribed URL on its own
 * schedule (roughly every 8–24 hours) and ignores REFRESH-INTERVAL; Apple honours it.
 */
export function calendarFeed({
  plan,
  trips,
  bookings,
  now = new Date(),
}: {
  plan: Pick<Plan, "id" | "name">;
  trips: Trip[];
  bookings: Booking[];
  now?: Date;
}): string {
  const stamp = icsStamp(now.toISOString());
  const byId = new Map(trips.map((t) => [t.id, t]));
  const events = [
    ...[...trips].sort((a, b) => (a.start_date ?? "").localeCompare(b.start_date ?? "")).flatMap((t) => tripEvent(t, plan.id, stamp)),
    ...[...bookings]
      .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))
      .flatMap((b) => bookingEvent(b, b.trip_id ? byId.get(b.trip_id) : undefined, plan.id, stamp)),
  ];
  return wrap(plan.name || "Trip", events, [
    ["X-WR-CALDESC", escapeText(`Trips and bookings from ${plan.name || "the trip planner"}`)],
    ["REFRESH-INTERVAL;VALUE=DURATION", "PT1H"],
    ["X-PUBLISHED-TTL", "PT1H"],
  ]);
}

/** One booking, for the "Add to calendar" button — no subscription, no waiting for a refresh. */
export function bookingIcs(booking: Booking, trip: Trip | undefined, planId: string, now = new Date()): string {
  return wrap(booking.title || "Booking", bookingEvent(booking, trip, planId, icsStamp(now.toISOString())));
}

/** A filename a phone won't choke on. */
export const icsFileName = (title: string) =>
  `${(title || "booking").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "booking"}.ics`;
