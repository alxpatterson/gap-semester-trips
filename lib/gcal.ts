/**
 * What a plan looks like as Google Calendar events, and what has to change in the calendar to get
 * there. Pure, apart from hashing; the requests are in lib/gcal-push.ts. Server only.
 *
 * Unlike the feed (lib/ics.ts), Google takes no floating times: every timed event needs a zone. It
 * is read from where the booking is (lib/zones.ts), and a journey gets one at each end, so a flight
 * shows at the right hour whichever country the phone is in.
 */
import { createHash } from "node:crypto";
import { bookingDetails, bookingSpan, bookingTitle, uid, type Wall } from "./ics";
import { addDays, dayStops, GUESS_HOURS, isSettled, JOURNEY_TYPES } from "./logic";
import type { Booking, Trip } from "./types";
import { instantOf, zoneOf } from "./zones";

/** Marks an event as the app's own. Only events carrying it are ever changed or deleted. */
export const APP_TAG = "trip-planner";

type When = { date: string } | { dateTime: string; timeZone: string };
export type GEvent = {
  id: string;
  summary: string;
  location: string;
  description: string;
  start: When;
  end: When;
  status: "confirmed" | "tentative";
  transparency: "opaque" | "transparent";
  extendedProperties: { private: { app: string; hash: string } };
};

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Google allows a chosen id of 0-9 and a-v. Deriving it from the row means two runs can't add an event twice. */
export const eventId = (kind: "trip" | "booking", id: string, planId: string) => `tp${sha(uid(kind, id, planId)).slice(0, 40)}`;

/** The hash is what tells a changed booking from an unchanged one without comparing Google's copy. */
const finish = (e: Omit<GEvent, "extendedProperties">): GEvent => ({
  ...e,
  extendedProperties: { private: { app: APP_TAG, hash: sha(JSON.stringify(e)).slice(0, 32) } },
});

const pad = (n: number) => String(n).padStart(2, "0");
const at = (w: Wall, timeZone: string): When => ({ dateTime: `${w.date}T${pad(w.h)}:${pad(w.m)}:00`, timeZone });

/** The zone at each end of a booking; the same one twice unless it goes somewhere. */
export function bookingZones(b: Booking, trip: Trip | undefined, trips: Trip[], fallback: string): { from: string; to: string } {
  const placeOf = (t: Trip | undefined) => (t ? zoneOf(t.place) ?? zoneOf(t.title) : null);
  const firstOf = (list: Trip[]) => list.map(placeOf).find(Boolean) ?? null;
  const real = trips.filter((t) => t.start_date && t.status !== "idea");
  const stops = b.date ? dayStops(real, b.date).flat() : [];
  const base = firstOf(trips.filter((t) => t.kind === "base"));

  if (!JOURNEY_TYPES.includes(b.type)) {
    const zone = placeOf(trip) ?? firstOf([...stops].reverse()) ?? base ?? fallback;
    return { from: zone, to: zone };
  }
  // "Seattle (SEA) → London (LHR)", "Train London to Paris".
  const [start, ...rest] = b.title.split(/\s*(?:→|➔|->|–>|\bto\b)\s*/i);
  const named = rest.length ? { from: zoneOf(start), to: zoneOf(rest[rest.length - 1]) } : { from: null, to: null };
  // Unnamed, a journey leaves from where you were that morning and ends where you are that night.
  const from = named.from ?? firstOf(stops) ?? placeOf(trip) ?? base ?? fallback;
  const to = named.to ?? placeOf(trip) ?? firstOf([...stops].reverse()) ?? from;
  return { from, to };
}

export function bookingToEvent(b: Booking, trip: Trip | undefined, trips: Trip[], planId: string, fallback: string): GEvent | null {
  const span = bookingSpan(b);
  if (!span) return null;
  let start: When;
  let end: When;
  if (span.allDay) {
    start = { date: span.start };
    end = { date: span.end };
  } else {
    const { from, to } = bookingZones(b, trip, trips, fallback);
    start = at(span.start, from);
    const { date, h, m } = span.end;
    // An arrival that comes out before the departure means a zone or a day is wrong, and Google
    // would refuse the event. A guessed length is measured where it leaves from.
    const ordered = instantOf(date, h, m, to) > instantOf(span.start.date, span.start.h, span.start.m, from);
    if (!span.guessed && ordered) end = at(span.end, to);
    else {
      const hour = span.start.h + GUESS_HOURS[b.type];
      end = at({ date: hour < 24 ? span.start.date : addDays(span.start.date, 1), h: hour % 24, m: span.start.m }, from);
    }
  }
  const link = /^https?:\/\//i.test(b.link) ? b.link : "";
  return finish({
    id: eventId("booking", b.id, planId),
    summary: bookingTitle(b),
    location: trip?.place ?? "",
    description: [...bookingDetails(b, trip), link].filter(Boolean).join("\n"),
    start,
    end,
    status: isSettled(b) ? "confirmed" : "tentative",
    transparency: "opaque",
  });
}

export function tripToEvent(t: Trip, planId: string): GEvent | null {
  if (!t.start_date) return null;
  return finish({
    id: eventId("trip", t.id, planId),
    summary: t.title,
    location: t.place ?? "",
    description: t.notes ?? "",
    start: { date: t.start_date },
    end: { date: addDays(t.end_date || t.start_date, 1) },
    status: t.status === "booked" ? "confirmed" : "tentative",
    transparency: "transparent",
  });
}

/** Every dated trip and booking across the plans the calendar shows. */
export function planEvents(trips: Trip[], bookings: Booking[], fallbackZone: string): GEvent[] {
  const byId = new Map(trips.map((t) => [`${t.plan_id}/${t.id}`, t]));
  return [
    ...trips.map((t) => tripToEvent(t, t.plan_id)),
    ...bookings.map((b) => bookingToEvent(b, b.trip_id ? byId.get(`${b.plan_id}/${b.trip_id}`) : undefined, trips, b.plan_id, fallbackZone)),
  ].filter((e): e is GEvent => !!e);
}

/** What Google holds, as far as deciding goes. */
export type Held = { id: string; extendedProperties?: { private?: Record<string, string> } };

/** The least that makes the calendar match. Events without the app's tag are never touched. */
export function diffEvents(want: GEvent[], held: Held[]) {
  const mine = new Map(held.filter((e) => e.extendedProperties?.private?.app === APP_TAG).map((e) => [e.id, e.extendedProperties!.private!.hash]));
  const wanted = new Set(want.map((e) => e.id));
  return {
    add: want.filter((e) => !mine.has(e.id)),
    change: want.filter((e) => mine.has(e.id) && mine.get(e.id) !== e.extendedProperties.private.hash),
    remove: [...mine.keys()].filter((id) => !wanted.has(id)),
  };
}
