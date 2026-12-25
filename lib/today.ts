/**
 * What the Today tab shows: the booking to get to next, the rest of today, tonight's bed and
 * tomorrow, and where to send someone for directions. Pure, and worked out from the offline copy,
 * so it reads the same with no signal.
 *
 * Times are the wall-clock ones typed on the booking, compared with the phone's own clock, which
 * is on local time wherever the phone is.
 */
import type { Booking, Trip } from "./types";
import { bookingSpan } from "./ics";
import { addDays, dayNum, DOWS, fmtDate, guessStart, JOURNEY_TYPES, localToday, mergeStays, mustBook, parseTime, weekday } from "./logic";

export type Now = { day: string; min: number };
export const nowOf = (d = new Date()): Now => ({ day: localToday(d), min: d.getHours() * 60 + d.getMinutes() });

export type TodayItem = {
  b: Booking;
  day: string;
  /** Minutes since the epoch, by the wall clock; a likely hour when no time was given. */
  start: number;
  /** When it stops being what you're heading for. */
  until: number;
  timed: boolean;
  /** Leaving a stay rather than arriving at it. */
  checkOut: boolean;
};

const abs = (day: string, min: number) => dayNum(day) * 1440 + min;
const isJourney = (b: Pick<Booking, "type">) => JOURNEY_TYPES.includes(b.type);

/** How long a booking stays "next" after it starts, in case you're running late or it is. */
const LATE = 45;
const LATE_JOURNEY = 60;

function itemOf(b: Booking): TodayItem {
  const at = parseTime(b.time);
  const start = abs(b.date!, at ? at.h * 60 + at.m : guessStart(b));
  const span = isJourney(b) ? bookingSpan(b) : null;
  // On board until it arrives, when that is known: the ticket is wanted all the way.
  const until = span && !span.allDay && !span.guessed ? abs(span.end.date, span.end.h * 60 + span.end.m) : start + (isJourney(b) ? LATE_JOURNEY : LATE);
  return { b, day: b.date!, start, until, timed: !!at, checkOut: false };
}

/** Everything that happens on a day, in order: what starts, stays you leave, and events that run over several days. */
function itemsOn(bookings: Booking[], day: string): TodayItem[] {
  const out: TodayItem[] = [];
  // Another night booked at the same hotel isn't a check-out.
  const stayingOn = (b: Booking) => bookings.some((o) => o.type === "stay" && o.date === day && mergeStays([b, o]).length === 1);
  for (const b of bookings) {
    if (!b.date) continue;
    if (b.date === day) out.push(itemOf(b));
    else if (b.type === "stay") {
      if (b.end_date === day && !stayingOn(b)) out.push({ b, day, start: abs(day, 11 * 60), until: abs(day, 14 * 60), timed: false, checkOut: true });
    } else if (!isJourney(b) && b.date < day && b.end_date && b.end_date >= day)
      out.push({ b, day, start: abs(day, 0), until: abs(day, 1440), timed: false, checkOut: false });
  }
  return out.sort((x, y) => x.start - y.start);
}

const coversTonight = (b: Booking, day: string) =>
  b.type === "stay" && !!b.date && (b.end_date && b.end_date > b.date ? b.date <= day && day < b.end_date : b.date === day);

export function todayPlan(bookings: Booking[], now: Now) {
  const t = abs(now.day, now.min);
  // An "other" with no time (a visa, insurance) is never somewhere to be.
  const next =
    bookings
      .filter((b) => b.date)
      .map(itemOf)
      .filter((x) => x.until > t && (x.timed || x.b.type !== "other"))
      .sort((x, y) => x.start - y.start || x.until - y.until)[0] ?? null;
  const tonight = bookings.filter((b) => coversTonight(b, now.day) && b.id !== next?.b.id);
  const rest = (x: TodayItem) => x.b.id !== next?.b.id || x.checkOut;
  const later = itemsOn(bookings, now.day).filter(
    (x) => rest(x) && (x.until > t || (!x.timed && !x.checkOut)) && (x.checkOut || !tonight.some((s) => s.id === x.b.id)),
  );
  const tomorrow = itemsOn(bookings, addDays(now.day, 1)).filter(rest);
  return { next, later, tonight, tomorrow };
}

/** "Today", "Tomorrow", else "Wed, Dec 30". */
export function dayLabel(day: string, today: string) {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  return `${DOWS[weekday(day)]}, ${fmtDate(day)}`;
}

/** How far off it is: "in 2 h 10 min", "in 5 days". Nothing for a time that was only guessed, or already named "Tomorrow". */
export function countdown(x: TodayItem, now: Now): string {
  const days = dayNum(x.day) - dayNum(now.day);
  if (days > 1) return `in ${days} days`;
  if (!x.timed) return "";
  const m = x.start - abs(now.day, now.min);
  if (m <= 0) return isJourney(x.b) && x.until - x.start !== LATE_JOURNEY ? "under way" : m === 0 ? "now" : m <= -60 ? "" : `${-m} min ago`;
  if (m > 12 * 60) return "";
  const [h, r] = [Math.floor(m / 60), m % 60];
  return `in ${[h && `${h} h`, r && `${r} min`].filter(Boolean).join(" ")}`;
}

// ---------- Where it is ----------

const W = "[\\p{Lu}][\\p{L}'’-]*"; // a capitalised word
const JOIN = "(?:(?:de|du|des|la|le|les|del|della|delle|dei|degli|di|da|do|dos|of|the|and|y|e)\\s+|(?:de\\s+)?l['’]|d['’]|dell['’])";
const NAME = `${JOIN}*${W}(?:\\s+${JOIN}*${W}){0,4}`;
const NO = "\\d{1,4}(?:[A-Za-z]|\\s?(?:bis|ter))?(?:[-–/]\\d{1,4}[A-Za-z]?)?";
const POST = "(?:[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2}|\\d{4,6})";
/** What may follow the street: a square or district, a postcode, a town. Stops at a full stop. */
const TAIL = `(?:,\\s*(?:${POST}(?:\\s+${W}){0,2}|${W}(?:\\s+${W}){0,2}(?:\\s+${POST})?)(?=[,.;)\\n]|\\s*$)){0,3}`;
const STREETS = [
  // 10 Argyle Street, WC1H 8EG
  `${NO}\\s+${W}(?:\\s+${W}){0,3}?\\s+(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Square|Sq|Place|Pl|Drive|Dr|Way|Court|Ct|Terrace|Row|Quay|Boulevard|Blvd|Gardens|Hill|Crescent|Mews|Close|Yard|Wharf|Embankment|Parade|Highway)(?![\\p{L}])`,
  // 107 Rue de Sevres, 75006
  `${NO},?\\s+(?:[Rr]ue|[Aa]venue|[Bb]oulevard|[Bb]d|[Pp]lace|[Qq]uai|[Ii]mpasse|[Pp]assage|[Cc]ours|[Cc]hemin|[Rr]oute|[Aa]llée|[Ss]quare)\\s+${NAME}`,
  // Via dei Neri, 74 · Calle Mayor 5
  `(?:Via|Viale|Vicolo|Piazza|Piazzale|Piazzetta|Corso|Largo|Borgo|Lungarno|Calle|Campo|Fondamenta|Rua|Avenida|Plaza|Praça|Carrer|Passeig|Paseo)\\s+${NAME},?\\s+${NO}(?![\\p{L}\\d:])`,
  // Hauptstraße 12 · Prinsengracht 263
  `[\\p{Lu}][\\p{Ll}]+(?:straße|strasse|str\\.|platz|gasse|allee|weg|gracht|straat|plein|gade|gatan)\\s+${NO}(?![\\p{L}\\d:])`,
].map((s) => new RegExp(`(?<![\\p{L}\\d])(?<!\\b(?:from|near|opposite|to)\\s)${s}${TAIL}`, "u"));

/** The first street address written in a booking's notes, which is where confirmations' addresses end up; no column holds one. */
export function addressIn(notes: string): string {
  const hits = STREETS.map((re) => re.exec(notes ?? "")).filter((m) => !!m);
  hits.sort((a, b) => a.index - b.index || b[0].length - a[0].length);
  return hits[0]?.[0].trim() ?? "";
}

/** A listing's title is a description, not a name a map knows. */
const LISTING = /\b(?:airbnb|vrbo|apartment|flat|lease|room)\b/i;
const STATION: Partial<Record<Booking["type"], string>> = { train: "train station", bus: "bus station", boat: "ferry terminal" };

export type Whereabouts = {
  /** Shown on the card: the address, or the station a journey leaves from. */
  address: string;
  /** What the map is asked for. */
  query: string;
};

/**
 * Where to go for a booking. An address in the notes wins; otherwise a place goes by its name and
 * the trip's Where, and a journey by the station or airport it leaves from. Null rather than a
 * guess when that wouldn't find it: a listing with no address, a flight naming no airport code, or
 * something not booked yet.
 */
export function whereTo(b: Booking, trip: Pick<Trip, "place"> | undefined): Whereabouts | null {
  const place = trip?.place.trim() ?? "";
  const found = addressIn(b.notes);
  const there = (s: string) => (place && !s.toLowerCase().includes(place.split(",")[0].trim().toLowerCase()) ? `${s}, ${place}` : s);

  if (isJourney(b)) {
    if (mustBook(b)) return null;
    if (b.type === "car" && found) return { address: found, query: there(found) };
    const ends = b.title.split(/\s*(?:→|->|–>)\s*/);
    if (ends.length < 2) return found ? { address: found, query: there(found) } : null;
    const clean = (s: string) => s.replace(/^[^:→]{1,25}:\s*/, "").replace(/^(?:flight|train|bus|car|drive|boat|ferry)\s+/i, "").trim();
    if (b.type === "car") {
      const to = clean(ends[1]).split(/\s*[,(]/)[0].trim();
      return to ? { address: "", query: to } : null;
    }
    const from = clean(ends[0]);
    if (!from) return null;
    if (b.type === "flight") {
      const code = /\b([A-Z]{3})\b(?=\)|$)/.exec(from)?.[1];
      if (!code) return null;
      const name = `${from.replace(/\s*\(?[A-Z]{3}\)?$/, "")} ${code} airport`.trim();
      return { address: name, query: name };
    }
    const kind = STATION[b.type]!;
    const named = /station|gare|stazione|bahnhof|terminal|port|pier|\bst\b/i.test(from) ? from : `${from} ${kind}`;
    return { address: named, query: named };
  }

  if (found) return { address: found, query: there(found) };
  if (!place || b.type === "other" || mustBook(b)) return null;
  if (b.type === "stay" && (LISTING.test(b.title) || LISTING.test(b.provider))) return null;
  const name = b.title
    .replace(/\s*\((?:walk-?in|idea|tbc|tentative)[^)]*\)/gi, "")
    .replace(/\s+[—–]\s+.*$/, "")
    .trim();
  return name ? { address: "", query: there(name) } : null;
}

/** Google Maps directions from wherever the phone is. Opens the app where it's installed. */
export const directionsUrl = (query: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
