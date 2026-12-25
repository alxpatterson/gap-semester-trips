import type { Booking, BookingStatus, BookingType, Category, MemberRole, Task, Trip, TripKind } from "./types";

// ---------- Labels ----------
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const DOWS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DOWS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const KINDS = { base: "Base", weekend: "Weekend trip", travel: "Travel leg", other: "Other" } as const;
export const BOOKING_TYPES: Record<BookingType, string> = {
  stay: "Stay / housing",
  flight: "Flight",
  train: "Train",
  bus: "Bus",
  car: "Car",
  boat: "Boat / ferry",
  food: "Food",
  bar: "Pub / bar",
  activity: "Event",
  other: "Other",
};
export const BOOKING_STATUSES: Record<BookingStatus, string> = { booked: "Booked", walkin: "Walk-in", todo: "To book", review: "Needs review" };
/** Nothing left to do: it's booked, or it takes no bookings. */
export const isSettled = (b: Pick<Booking, "status">) => b.status === "booked" || b.status === "walkin";
/** A booking's name for a tooltip, saying so when it isn't simply booked. */
export const titleWithStatus = (b: Pick<Booking, "status" | "title">) =>
  b.status === "booked" ? b.title : `${b.title} (${BOOKING_STATUSES[b.status].toLowerCase()})`;
/** Has to be booked ahead and isn't yet: a journey or a stay. The only thing that gets a tag; a meal or an event can wait. */
export const mustBook = (b: Pick<Booking, "type" | "status">) => b.status === "todo" && (b.type === "stay" || JOURNEY_TYPES.includes(b.type));
/** The types that go somewhere: they get an arrival time and count as a journey. */
export const JOURNEY_TYPES: BookingType[] = ["flight", "train", "bus", "car", "boat"];

/**
 * What to call the way back: "Florence → Rome, Frecciarossa" gives "Rome → Florence, Frecciarossa".
 * Flight numbers are dropped, since the return has its own. A title with no two ends to swap just
 * gets "(return)".
 */
export function returnTitle(title: string): string {
  const t = title.trim();
  if (!t) return "";
  const plain = `${t} (return)`;
  const code = /\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z]) ?\d{1,4}\b/;
  const ends = t.split(/\s*(?:→|->|–>)\s*|\s+to\s+/i);
  if (ends.length !== 2) return plain;
  const from = ends[0].replace(new RegExp(`^${code.source}[\\s:,–-]*`), "").replace(/^(?:flight|train|bus|car|drive|boat|ferry)\b[\s:]*(?:from\s+)?/i, "").trim();
  // "Paris, France → London, UK" has commas that belong to the places, so nothing is cut off there.
  const cut = from.includes(",") ? -1 : ends[1].search(/\s*[,(]|\s+[–-]\s/);
  const to = (cut < 0 ? ends[1] : ends[1].slice(0, cut)).trim();
  const rest = cut < 0 ? "" : ends[1].slice(cut);
  if (!from || !to) return plain;
  return `${to} → ${from}${code.test(rest) ? "" : rest}`;
}

/** The three booking columns of the Home sheet, in the order the planning spreadsheet used. */
export type SheetColumn = "transport" | "stay" | "food";
/**
 * What the Home sheet still has to add: a save can get through in part, or lose its answer, so
 * whatever the plan already holds under the same id is dropped rather than written twice.
 */
export const stillToAdd = <P extends { id: string }>(pending: P[], saved: { id: string }[]): P[] => {
  const ids = new Set(saved.map((x) => x.id));
  return pending.some((p) => ids.has(p.id)) ? pending.filter((p) => !ids.has(p.id)) : pending;
};

export const SHEET_COLUMNS: Record<SheetColumn, { label: string; types: BookingType[] }> = {
  transport: { label: "Transportation", types: JOURNEY_TYPES },
  stay: { label: "Accommodation", types: ["stay"] },
  food: { label: "Food & events", types: ["food", "bar", "activity"] },
};

/**
 * The booking type for something typed into one of the Home sheet's booking columns. Words decide
 * between the types a column allows; with none, a journey is a flight and the rest an activity.
 */
export function guessBookingType(column: SheetColumn, text: string): BookingType {
  const t = ` ${text.toLowerCase()} `;
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  if (column === "stay") return "stay";
  if (column === "food")
    return has("dinner", "lunch", "breakfast", "brunch", "restaurant", "trattoria", "osteria", "café", "cafe", "food", "tasting", "aperitivo", "pizza")
      ? "food"
      : has(" bar ", " bars ", " pub ", " pubs ", " brewery ", " taproom ", " cocktail")
        ? "bar"
        : "activity";
  if (has("train", "italo", "trenitalia", "eurostar", "frecciarossa", "rail")) return "train";
  if (has("bus ", "flixbus", "coach")) return "bus";
  if (has("ferry", "boat")) return "boat";
  if (has("car ", "rental car", "hire car", "drive")) return "car";
  return "flight";
}
export const CATEGORIES: [Exclude<Category, "other">, string][] = [
  ["stays", "Stays"],
  ["transport", "Transport"],
  ["food", "Food"],
  ["bars", "Bars"],
  ["events", "Events"],
];

export function categoryOf(type: BookingType): Category {
  if (type === "stay") return "stays";
  if (JOURNEY_TYPES.includes(type)) return "transport";
  if (type === "food") return "food";
  if (type === "bar") return "bars";
  if (type === "activity") return "events";
  return "other";
}

/**
 * A trip's bookings as its sheet lists them: getting there first, then where you sleep, then
 * everything else, each group in date and time order (undated last).
 */
export function tripBookingOrder<B extends Pick<Booking, "type" | "date" | "time">>(list: B[]): B[] {
  const rank = (b: B) => (categoryOf(b.type) === "transport" ? 0 : b.type === "stay" ? 1 : 2);
  const when = (b: B) => `${b.date ?? "9"} ${(b.time ?? "").trim() || "99"}`;
  return [...list].sort((a, b) => rank(a) - rank(b) || when(a).localeCompare(when(b)));
}

/**
 * A trip's bookings split into the three groups its detail view shows under small headings:
 * how you get there, where you sleep, and what you eat and do (other bookings join that last).
 * Each group keeps `tripBookingOrder`'s date and time order; empty groups are left out.
 */
export const TRIP_GROUPS = [
  ["transport", "Transportation"],
  ["stay", "Accommodation"],
  ["doing", "Food & activities"],
] as const;
export type TripGroup = (typeof TRIP_GROUPS)[number][0];

export function tripBookingGroups<B extends Pick<Booking, "type" | "date" | "time">>(
  list: B[],
): { key: TripGroup; label: string; items: B[] }[] {
  const groupOf = (b: B): TripGroup =>
    categoryOf(b.type) === "transport" ? "transport" : b.type === "stay" ? "stay" : "doing";
  const sorted = tripBookingOrder(list);
  return TRIP_GROUPS.map(([key, label]) => ({ key, label, items: sorted.filter((b) => groupOf(b) === key) })).filter(
    (g) => g.items.length > 0,
  );
}

// ---------- Dates (all YYYY-MM-DD strings, compared as UTC day numbers) ----------
export const dayNum = (d: string) =>
  Math.floor(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
export const fromDayNum = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);

export function localToday(now = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export const fmtDate = (d?: string | null) => (d ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : "");

export function fmtRange(a?: string | null, b?: string | null) {
  if (!a) return "";
  if (!b || a === b) return fmtDate(a);
  if (a.slice(0, 7) === b.slice(0, 7)) return `${fmtDate(a)} – ${+b.slice(8, 10)}`;
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}

export const tripEnd = (t: Pick<Trip, "start_date" | "end_date">) => t.end_date || t.start_date;

export function nights(b: Pick<Booking, "date" | "end_date">) {
  return b.date && b.end_date && b.end_date > b.date ? dayNum(b.end_date) - dayNum(b.date) : 0;
}

type Timed = Pick<Booking, "date" | "end_date" | "time" | "arrive_time">;

/** "09:40", or "09:40 → 11:55" once a journey knows when it lands. */
export function timeSpan(b: Pick<Booking, "time" | "arrive_time">) {
  const time = (b.time ?? "").trim();
  const arrive = (b.arrive_time ?? "").trim();
  if (!time) return "";
  return arrive ? `${time} → ${arrive}` : time;
}

/** Minutes after midnight as a clock reads in Google Calendar: "1", "2:30", with "am"/"pm" apart. */
function clock(min: number) {
  const h24 = Math.floor(min / 60) % 24;
  const m = min % 60;
  return { t: `${h24 % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`, ap: h24 < 12 ? "am" : "pm" };
}

/**
 * A booking's start and end the way Google Calendar writes them: "1 – 2:30pm", "11:30am – 1pm",
 * just "7pm" when there's no end. The end is only ever the real arrival, never a guessed length.
 * A time the app can't read ("morning") is passed through as typed.
 */
export function clockRange(b: Pick<Booking, "time" | "arrive_time">) {
  const a = parseTime(b.time);
  if (!a) return (b.time ?? "").trim();
  const s = clock(a.h * 60 + a.m);
  const z = parseTime(b.arrive_time);
  if (!z) return s.t + s.ap;
  const e = clock(z.h * 60 + z.m);
  return s.ap === e.ap ? `${s.t} – ${e.t}${e.ap}` : `${s.t}${s.ap} – ${e.t}${e.ap}`;
}

/** Two times of day, in minutes after midnight, the Google Calendar way: "3 – 5pm". */
export function clockSpan(startMin: number, endMin: number) {
  const s = clock(startMin);
  const e = clock(endMin);
  return s.ap === e.ap && endMin < 24 * 60 ? `${s.t} – ${e.t}${e.ap}` : `${s.t}${s.ap} – ${e.t}${e.ap}`;
}

/**
 * What a calendar block says for its time: always a start and an end. A real arrival is used as
 * the end (even the next morning's); otherwise the block's guessed length. A guessed start gets "≈".
 */
export function blockTime(blk: Pick<ScheduleBlock<Pick<Booking, "arrive_time">>, "b" | "start" | "end" | "fromBefore" | "guessed">) {
  if (blk.fromBefore) return clockUntil(blk.b);
  const arrives = parseTime(blk.b.arrive_time);
  const end = arrives ? arrives.h * 60 + arrives.m : blk.end;
  return (blk.guessed ? "≈ " : "") + clockSpan(blk.start, end);
}

/** Just the end, for the second day of an overnight journey: "until 7am". */
export function clockUntil(b: Pick<Booking, "arrive_time">) {
  const z = parseTime(b.arrive_time);
  if (!z) return "";
  const e = clock(z.h * 60 + z.m);
  return `until ${e.t}${e.ap}`;
}

/** The whole when of a booking, including an overnight flight that lands on another date. */
export function bookingWhen(b: Timed) {
  if (!b.date) return "Not set";
  const time = (b.time ?? "").trim();
  const arrive = (b.arrive_time ?? "").trim();
  if (time && arrive) {
    const lands = b.end_date && b.end_date > b.date ? b.end_date : null;
    return lands ? `${fmtDate(b.date)} ${time} → ${fmtDate(lands)} ${arrive}` : `${fmtDate(b.date)} · ${timeSpan(b)}`;
  }
  return fmtRange(b.date, b.end_date) + (time ? ` · ${time}` : "");
}

/** Whole units in the plan's own currency: $1,240 · €980 · ¥45,000. */
export function money(n: number, currency = "USD") {
  const amount = Math.round(Number(n) || 0);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount.toLocaleString("en-US")} ${currency}`;
  }
}

// ---------- Calendar views ----------
/** Day, week and month are the three ways the calendar tab can be read; week is the default. */
export type CalView = "day" | "week" | "month" | "all";
export const CAL_VIEWS: [CalView, string][] = [
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
  ["all", "All"],
];

/** The window the calendar can move within — the plan's own dates. */
export type PlanRange = { start: string; end: string };

/**
 * A plan with no dates set still needs a window, so fall back to a year around today. Also guards
 * against a plan whose dates were saved the wrong way round.
 */
export function planRange(plan: { start_date?: string | null; end_date?: string | null } | null, today: string): PlanRange {
  const start = plan?.start_date || addDays(today, -30);
  const end = plan?.end_date || addDays(today, 365);
  return end < start ? { start, end: start } : { start, end };
}

export const addDays = (d: string, n: number) => fromDayNum(dayNum(d) + n);

/** "1/14" for 2027-01-14: the year is left to the plan around it. */
export const fmtMonthDay = (d: string | null | undefined) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "");

/**
 * A date typed as month/day ("1/14", "01-14", "1.14"), with the year taken from the plan: the one
 * that puts the day inside the plan's range, or failing that the nearest to it. A typed year
 * ("1/14/27", "1/14/2027") wins. "" is no date (null); anything unreadable is "invalid".
 */
export function parseMonthDay(text: string, range: PlanRange): string | null | "invalid" {
  const t = text.trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,2})\s*[/.\-]\s*(\d{1,2})(?:\s*[/.\-]\s*(\d{2}|\d{4}))?$/);
  if (!m) return "invalid";
  const [mo, da] = [Number(m[1]), Number(m[2])];
  const iso = (y: number) => {
    const d = new Date(Date.UTC(y, mo - 1, da));
    return d.getUTCMonth() === mo - 1 && d.getUTCDate() === da ? d.toISOString().slice(0, 10) : null;
  };
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return "invalid";
  if (m[3]) return iso(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) ?? "invalid";
  const y0 = Number(range.start.slice(0, 4));
  const options = [y0 - 1, y0, y0 + 1, Number(range.end.slice(0, 4)), Number(range.end.slice(0, 4)) + 1]
    .map(iso)
    .filter((d): d is string => !!d);
  if (!options.length) return "invalid";
  const off = (d: string) => (d < range.start ? dayNum(range.start) - dayNum(d) : d > range.end ? dayNum(d) - dayNum(range.end) : 0);
  return options.sort((a, b) => off(a) - off(b) || a.localeCompare(b))[0];
}
/** Monday = 0, Sunday = 6 — the order the grid and the week view use. */
export const weekday = (d: string) => (new Date(dayNum(d) * 864e5).getUTCDay() + 6) % 7;
export const startOfWeek = (d: string) => addDays(d, -weekday(d));
export const daysInMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();

export function shiftMonth(month: string, delta: number) {
  let [y, m] = month.split("-").map(Number);
  m += delta;
  if (m < 1) { m = 12; y--; }
  if (m > 12) { m = 1; y++; }
  return `${y}-${String(m).padStart(2, "0")}`;
}

/** First and last day a view shows, both inclusive. */
export function viewRange(view: CalView, anchor: string): { start: string; end: string } {
  if (view === "day") return { start: anchor, end: anchor };
  if (view === "week") {
    const start = startOfWeek(anchor);
    return { start, end: addDays(start, 6) };
  }
  const ym = anchor.slice(0, 7);
  return { start: `${ym}-01`, end: `${ym}-${daysInMonth(ym)}` };
}

/** Every day a day or week view lists, in order. */
export function viewDays(view: CalView, anchor: string) {
  const { start, end } = viewRange(view, anchor);
  return Array.from({ length: dayNum(end) - dayNum(start) + 1 }, (_, i) => addDays(start, i));
}

/** Every month (YYYY-MM) the plan touches, first to last — what the "All" view stacks. */
export function rangeMonths(range: PlanRange) {
  const out: string[] = [];
  const last = range.end.slice(0, 7);
  for (let m = range.start.slice(0, 7); m <= last; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

/** Step one day, week or month. The day of the month is clamped, so Jan 31 → Feb 28. */
export function shiftAnchor(view: CalView, anchor: string, delta: number) {
  if (view === "day") return addDays(anchor, delta);
  if (view === "week") return addDays(anchor, 7 * delta);
  const ym = shiftMonth(anchor.slice(0, 7), delta);
  return `${ym}-${String(Math.min(+anchor.slice(8, 10), daysInMonth(ym))).padStart(2, "0")}`;
}

/** Whether a view anchored on this day still shows any part of the plan's window. */
export function inPlanRange(view: CalView, anchor: string, range: PlanRange) {
  const { start, end } = viewRange(view, anchor);
  return end >= range.start && start <= range.end;
}

/** The day the calendar opens on: today while the trip is running, otherwise the day it starts. */
export function initialAnchor(today: string, range: PlanRange) {
  return today >= range.start && today <= range.end ? today : range.start;
}

export function viewTitle(view: CalView, anchor: string) {
  if (view === "day") return `${DOWS_LONG[weekday(anchor)]}, ${fmtDate(anchor)}`;
  if (view === "month") return `${MONTHS_LONG[+anchor.slice(5, 7) - 1]} ${anchor.slice(0, 4)}`;
  const { start, end } = viewRange("week", anchor);
  return fmtRange(start, end);
}

/** Trips covering a day, base first so the longest-running trip reads as the backdrop. */
/** Base first, so the longest-running trip reads as the backdrop behind the others. */
export const KIND_ORDER: Record<TripKind, number> = { base: 0, travel: 1, weekend: 2, other: 3 };
export function tripsOn<T extends Pick<Trip, "start_date" | "end_date" | "kind">>(trips: T[], day: string) {
  return trips
    .filter((t) => t.start_date && t.start_date <= day && tripEnd(t)! >= day)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.start_date!.localeCompare(b.start_date!));
}

/** Bookings to list under a day: the ones that happen on it, plus the day a stay is checked out of. */
export function bookingsOn<T extends Pick<Booking, "date" | "end_date" | "type" | "time">>(bookings: T[], day: string) {
  return bookings
    .filter((b) => b.date === day || (b.type === "stay" && !!b.end_date && b.end_date === day && b.date !== day))
    .sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));
}

/**
 * The `time` column is free text a person typed, so take what can be read and ignore the rest:
 * "09:40", "9:40", "7:30 pm", "9am" all work; "morning" doesn't and the booking is treated as untimed.
 */
export function parseTime(time: string): { h: number; m: number } | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(time ?? "");
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === "pm" ? 12 : 0);
  } else if (h > 23) return null;
  return { h, m: min };
}

/** Fallback length for a timed booking with no arrival time — a guess, so keep it modest. */
export const GUESS_HOURS: Record<BookingType, number> = { flight: 2, train: 2, bus: 2, car: 2, boat: 2, activity: 2, food: 2, bar: 2, stay: 1, other: 1 };

/**
 * Where on the day a booking with no readable time is drawn: a word in its time ("morning",
 * "dinner") if there is one, else a likely hour for its type. Always shown as a guess (≈).
 */
export function guessStart(b: Pick<Booking, "type" | "time">) {
  const t = (b.time ?? "").toLowerCase();
  const words: [RegExp, number][] = [
    [/morning|breakfast|\bam\b/, 9],
    [/noon|lunch|midday/, 12],
    [/afternoon/, 14],
    [/evening/, 18],
    [/dinner|supper/, 19],
    [/night|late/, 21],
  ];
  for (const [re, h] of words) if (re.test(t)) return h * 60;
  const byType: Record<BookingType, number> = { flight: 9, train: 9, bus: 9, car: 9, boat: 9, activity: 10, food: 19, bar: 20, stay: 15, other: 12 };
  return byType[b.type] * 60;
}

/** "14:30" from minutes after midnight; 24:00 stays 24:00 so a block running to midnight reads right. */
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export type ScheduleBlock<T> = {
  b: T;
  start: number; // minutes after midnight on this day
  end: number; // exclusive, at most 24 * 60
  /** Started the day before (an overnight journey landing today) or runs past midnight. */
  fromBefore: boolean;
  intoAfter: boolean;
  /** No readable time: drawn at guessStart(), so the time shown is an assumption. */
  guessed: boolean;
  col: number; // side-by-side position among the blocks it overlaps
  cols: number;
};

/** A stay's hotel, for telling whether two bookings are the same place: the title before any " — note". */
const hotelOf = (title: string) => title.split(/\s+[—–-]\s+|\s*\(/)[0].trim().toLowerCase();

const LODGING = /^(?:the\s+)?(?:h[oôó]tel|hostel|ostello|albergo|pensione|pension|guest\s?house|airbnb)(?:\s*[:–—-])?\s+(?:(?:de l|dell|d)['’]|(?:de la|de|du|des|della|del|dei|di|in|at)\s+)?(?=\S)/i;

/** A stay's name for where the whole one won't fit: "Hôtel de la Paix" → "Paix", since the bed already says hotel. */
export const shortStay = (title: string) => title.normalize("NFC").replace(LODGING, "");

/**
 * For the calendar only: stays at the same hotel that run back to back (one checks out the day the
 * next checks in) are drawn as one stay, from the first check-in to the last check-out, under the
 * first booking's id and the hotel's name. If any of them is still to book, so is the whole. The bookings themselves are left alone everywhere else.
 */
export function mergeStays<T extends Pick<Booking, "type" | "date" | "end_date" | "title" | "provider"> & { status?: BookingStatus }>(bookings: T[]): T[] {
  const stays = bookings.filter((b) => b.type === "stay" && b.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const merged = new Map<T, T>();
  const dropped = new Set<T>();
  let run: T | null = null;
  let head: T | null = null;
  for (const b of stays) {
    const end = run && (run.end_date && run.end_date > run.date! ? run.end_date : run.date!);
    if (run && head && end === b.date && hotelOf(b.title) === hotelOf(head.title) && (b.provider || "") === (head.provider || "")) {
      run = { ...run, end_date: b.end_date && b.end_date > b.date! ? b.end_date : b.date } as T;
      dropped.add(b);
    } else {
      if (head && run !== head) merged.set(head, run!);
      head = run = b;
      continue;
    }
    if (b.status && !isSettled({ status: b.status }) && (!run.status || isSettled({ status: run.status }))) run = { ...run, status: b.status } as T;
    // Name the run after the hotel, the shortest title in it ("The Standard, London").
    if (b.title.length < run.title.length) run = { ...run, title: b.title } as T;
  }
  if (head && run && run !== head) merged.set(head, run);
  if (!merged.size) return bookings;
  return bookings.filter((b) => !dropped.has(b)).map((b) => merged.get(b) ?? b);
}

/** Which line each stay goes on so none overlap: the first line free by its check-in day. Checking out and in on one day can share. */
export function stayLanes(stays: Pick<Booking, "id" | "date" | "end_date">[]): Map<string, number> {
  const lanes = new Map<string, number>();
  const ends: string[] = [];
  const list = [...new Map(stays.map((b) => [b.id, b])).values()].sort((a, b) => a.date!.localeCompare(b.date!) || (b.end_date || "").localeCompare(a.end_date || ""));
  for (const b of list) {
    let l = ends.findIndex((e) => e <= b.date!);
    if (l < 0) l = ends.length;
    ends[l] = b.end_date && b.end_date > b.date! ? b.end_date : b.date!;
    lanes.set(b.id, l);
  }
  return lanes;
}

/**
 * On a week drawn one column a day, whether something's piece in this column opens an unbroken run, and
 * how many days wide that run is. Things sharing a day split it evenly, in order, so a run breaks where
 * another one stands between two of its pieces.
 */
export function runOf(week: string[][], id: string, col: number): { opens: boolean; days: number } {
  const before = week[col - 1];
  const opens = !(before && before[before.length - 1] === id && week[col][0] === id);
  let days = 0;
  for (let c = col; c < week.length; c++) {
    const on = week[c];
    if (!on.includes(id) || (c > col && on[0] !== id)) break;
    days += 1 / on.length;
    if (on[on.length - 1] !== id) break;
  }
  return { opens, days };
}

/**
 * The hours a week's timeline should show: 8am to 10pm, stretched to the whole hour around anything
 * earlier or later. An overnight journey's cut ends (midnight on either side) don't stretch it; its
 * block is clipped to the window instead, but anything starting late gets at least its first hour.
 */
export function timeWindow(blocks: { start: number; end: number; fromBefore: boolean; intoAfter: boolean }[]) {
  let lo = 8 * 60;
  let hi = 22 * 60;
  for (const t of blocks) {
    if (!t.fromBefore) lo = Math.min(lo, Math.floor(t.start / 60) * 60);
    // Always room for at least the first hour of whatever starts, so a late start is never clipped away.
    if (!t.fromBefore) hi = Math.max(hi, Math.min(24 * 60, Math.ceil((t.start + 60) / 60) * 60));
    if (!t.intoAfter) hi = Math.max(hi, Math.ceil(t.end / 60) * 60);
  }
  return { lo, hi: Math.max(hi, lo + 60) };
}

/**
 * One day laid out by the hour. A booking with a time it can read becomes a block from that time to
 * its arrival (or a guessed length); an overnight journey shows on both days, cut at midnight.
 * One without a readable time is placed at guessStart() and marked `guessed`. A stay is never a block: every stay
 * covering the day goes in `stays`, shown across the top, with whether today is check-in, a night
 * in the middle or check-out.
 * Overlapping blocks share the width, each cluster split into as many columns as it needs.
 */
export function daySchedule<T extends Pick<Booking, "date" | "end_date" | "type" | "time" | "arrive_time">>(bookings: T[], day: string) {
  const stays: { b: T; phase: "in" | "stay" | "out"; night: number }[] = [];
  const timed: Omit<ScheduleBlock<T>, "col" | "cols">[] = [];
  for (const b of bookings) {
    if (!b.date) continue;
    if (b.type === "stay") {
      const out = b.end_date && b.end_date > b.date ? b.end_date : b.date;
      if (day < b.date || day > out) continue;
      const phase = day === b.date ? "in" : day === out ? "out" : "stay";
      stays.push({ b, phase, night: dayNum(day) - dayNum(b.date) + 1 });
      continue;
    }
    const at = parseTime(b.time);
    const arrives = parseTime(b.arrive_time);
    const startMin = at ? at.h * 60 + at.m : 0;
    const arriveMin = arrives ? arrives.h * 60 + arrives.m : 0;
    // The day it lands: end_date when given, else the next morning if the arrival is no later.
    const lands = at && arrives ? (b.end_date && b.end_date > b.date ? b.end_date : arriveMin > startMin ? b.date : addDays(b.date, 1)) : b.date;

    if (b.date === day) {
      if (!at) {
        const start = guessStart(b);
        timed.push({ b, start, end: Math.min(24 * 60, start + GUESS_HOURS[b.type] * 60), fromBefore: false, intoAfter: false, guessed: true });
      } else {
        const end = arrives ? (lands === day ? arriveMin : 24 * 60) : Math.min(24 * 60, startMin + GUESS_HOURS[b.type] * 60);
        timed.push({ b, start: startMin, end: Math.max(end, startMin + 30), fromBefore: false, intoAfter: lands > day || startMin + GUESS_HOURS[b.type] * 60 > 24 * 60, guessed: false });
      }
    } else if (at && arrives && b.date < day && lands >= day) {
      // An overnight journey still under way: from midnight until it lands (or all of today).
      const end = lands === day ? arriveMin : 24 * 60;
      if (end > 0) timed.push({ b, start: 0, end: Math.max(end, 30), fromBefore: true, intoAfter: lands > day, guessed: false });
    }
  }

  timed.sort((p, q) => p.start - q.start || q.end - p.end);
  const placed: ScheduleBlock<T>[] = [];
  let cluster: ScheduleBlock<T>[] = [];
  let clusterEnd = -1;
  const close = () => {
    const n = Math.max(0, ...cluster.map((x) => x.col + 1));
    for (const x of cluster) x.cols = n;
    cluster = [];
  };
  for (const t of timed) {
    if (t.start >= clusterEnd) close();
    const busy = new Set(cluster.filter((x) => x.end > t.start).map((x) => x.col));
    let col = 0;
    while (busy.has(col)) col++;
    const block = { ...t, col, cols: 1 };
    cluster.push(block);
    placed.push(block);
    clusterEnd = Math.max(clusterEnd, t.end);
  }
  close();
  // Checking out reads before the night you check in somewhere new.
  const order = { out: 0, stay: 1, in: 2 };
  stays.sort((p, q) => order[p.phase] - order[q.phase]);
  return { stays, timed: placed };
}

// ---------- Access ----------
/**
 * Whether this person can change anything right now. Viewers never can; everyone else can only
 * while the app is online and showing live data rather than the offline copy.
 * Row-level security enforces the same rule server-side — this just keeps the controls honest.
 */
export function canEditPlan(role: MemberRole | null, online: boolean, stale: boolean) {
  return role !== null && role !== "viewer" && online && !stale;
}

// ---------- To-do list ----------
export type TaskGroup = "overdue" | "today" | "soon" | "later" | "someday" | "done";

/** Which bucket a task falls in. Anything dated within a week counts as soon; undated is someday. */
export function taskGroup(t: Pick<Task, "done" | "due">, today: string): TaskGroup {
  if (t.done) return "done";
  if (!t.due) return "someday";
  if (t.due < today) return "overdue";
  if (t.due === today) return "today";
  return dayNum(t.due) - dayNum(today) <= 7 ? "soon" : "later";
}

export const TASK_GROUPS: [TaskGroup, string][] = [
  ["overdue", "Overdue"],
  ["today", "Today"],
  ["soon", "This week"],
  ["later", "Later"],
  ["someday", "No date"],
  ["done", "Done"],
];

/** Soonest first, undated last, done at the bottom with the most recently ticked first. */
export function sortTasks<T extends Pick<Task, "done" | "due" | "title" | "done_at">>(tasks: T[]) {
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done && b.done) return (b.done_at ?? "").localeCompare(a.done_at ?? "");
    if (a.due !== b.due) return (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99");
    return a.title.localeCompare(b.title);
  });
}

/** The number on the To do tab: everything still outstanding. */
export const openTasks = (tasks: Pick<Task, "done">[]) => tasks.filter((t) => !t.done).length;

// ---------- Schengen ----------
/**
 * Days planned inside the Schengen area. A day counts when a Schengen trip covers it and no
 * non-Schengen weekend/travel trip covers it (so a Dublin weekend inside the Florence base pauses the count).
 */
export function schengenDays(trips: Pick<Trip, "start_date" | "end_date" | "schengen" | "kind">[]) {
  const inside = new Set<number>();
  const outside = new Set<number>();
  for (const t of trips) {
    if (!t.start_date) continue;
    const a = dayNum(t.start_date);
    const b = dayNum(tripEnd(t)!);
    for (let n = a; n <= b; n++) {
      if (t.schengen) inside.add(n);
      else if (t.kind !== "base") outside.add(n);
    }
  }
  let count = 0;
  for (const n of inside) if (!outside.has(n)) count++;
  return count;
}

/** Largest number of Schengen days inside any rolling 180-day window — the number the 90-day rule is checked against. */
export function maxSchengenWindow(trips: Pick<Trip, "start_date" | "end_date" | "schengen" | "kind">[]) {
  const inside = new Set<number>();
  const outside = new Set<number>();
  for (const t of trips) {
    if (!t.start_date) continue;
    for (let n = dayNum(t.start_date); n <= dayNum(tripEnd(t)!); n++) {
      if (t.schengen) inside.add(n);
      else if (t.kind !== "base") outside.add(n);
    }
  }
  const days = [...inside].filter((n) => !outside.has(n)).sort((x, y) => x - y);
  let best = 0;
  let lo = 0;
  for (let hi = 0; hi < days.length; hi++) {
    while (days[hi] - days[lo] >= 180) lo++;
    best = Math.max(best, hi - lo + 1);
  }
  return best;
}

// ---------- Budget ----------
export const inBudget = (b: Pick<Booking, "status" | "counts_in_budget">) => b.status === "booked" && b.counts_in_budget;

export function budgetSummary(bookings: Booking[], budget: number) {
  const byCategory: Record<Category, number> = { stays: 0, transport: 0, food: 0, bars: 0, events: 0, other: 0 };
  for (const b of bookings) if (inBudget(b)) byCategory[categoryOf(b.type)] += Number(b.cost) || 0;
  const spent = Object.values(byCategory).reduce((a, c) => a + c, 0);
  const planned = bookings
    .filter((b) => b.status !== "booked" && b.counts_in_budget)
    .reduce((a, b) => a + (Number(b.cost) || 0), 0);
  return { byCategory, spent, planned, left: budget - spent };
}

// ---------- One row per day (Home sheet's Days view, and the sheet feed's days tab) ----------

export type DayRow<T, B> = {
  day: string;
  /** Every trip covering the day, base first (as `tripsOn`). */
  trips: T[];
  /**
   * Where you are through the day, in order: one entry normally, two or three on a day you move —
   * the trip you leave, then the one you arrive at. Each entry is a list because two trips can be
   * alternatives for the same days (two ideas for one weekend).
   */
  stops: T[][];
  /** `stops` flattened: the trips you're actually on, the weekend rather than the base around it. */
  here: T[];
  transport: B[]; // journeys leaving that day
  stay: B[]; // where that night is spent: stays checked into on or before the day and out of after it
  food: B[]; // food and activities on the day (a multi-day event on each of its days)
  other: B[]; // "other" bookings dated that day
};

/**
 * The days a day-by-day schedule covers: the plan's own dates where it has them, otherwise from the
 * first trip to the last. Null when there is nothing dated to show.
 */
export function scheduleSpan(
  plan: { start_date?: string | null; end_date?: string | null } | null,
  trips: Pick<Trip, "start_date" | "end_date">[],
): PlanRange | null {
  const dated = trips.filter((t) => t.start_date);
  const first = dated.map((t) => t.start_date!).sort()[0];
  const last = dated.map((t) => tripEnd(t)!).sort().at(-1);
  const start = plan?.start_date || first;
  const end = plan?.end_date || last;
  if (!start || !end) return null;
  return end < start ? { start, end: start } : { start, end };
}

/**
 * Where you are on a day, in order. A trip ending that day comes first and one starting that day
 * last, so London's last day being Paris's first reads London, Paris. A base is the backdrop: it's
 * left out while a weekend or travel leg covers the whole day, and shows on the day you leave it or
 * come back to it (Florence, Rome on the Thursday; Rome, Florence on the Sunday). A one-day trip
 * counts as covering the whole day.
 */
export function dayStops<T extends Pick<Trip, "start_date" | "end_date" | "kind">>(trips: T[], day: string): T[][] {
  const on = tripsOn(trips, day);
  const pos = (t: T) => {
    const end = tripEnd(t)!;
    if (t.start_date! < day && end === day) return "ends";
    if (t.start_date === day && end > day) return "starts";
    return "mid";
  };
  const away = on.filter((t) => t.kind !== "base");
  const bases = on.filter((t) => t.kind === "base");
  const midAway = away.filter((t) => pos(t) === "mid");
  const order = (a: T, b: T) => a.start_date!.localeCompare(b.start_date!);
  const group = (list: T[]) => (list.length ? [list.sort(order)] : []);
  if (midAway.length)
    // On a weekend all day: the base drops out, but a leg ending or starting inside it still shows.
    return [...group(away.filter((t) => pos(t) === "ends")), ...group(midAway), ...group(away.filter((t) => pos(t) === "starts"))];
  return [
    ...group(on.filter((t) => pos(t) === "ends")),
    ...group(bases.filter((t) => pos(t) === "mid")),
    ...group(on.filter((t) => pos(t) === "starts")),
  ];
}

/** Every day of `span` as a row, with the trips and bookings that belong on it. Capped at two years. */
export function scheduleDays<
  T extends Pick<Trip, "start_date" | "end_date" | "kind">,
  B extends Pick<Booking, "date" | "end_date" | "type" | "time">,
>(trips: T[], bookings: B[], span: PlanRange): DayRow<T, B>[] {
  const rows: DayRow<T, B>[] = [];
  const byTime = (a: B, b: B) => (a.time || "99").localeCompare(b.time || "99");
  const last = Math.min(dayNum(span.end), dayNum(span.start) + 730);
  for (let n = dayNum(span.start); n <= last; n++) {
    const day = fromDayNum(n);
    const on = tripsOn(trips, day);
    const stops = dayStops(trips, day);
    const dated = bookings.filter((b) => b.date);
    rows.push({
      day,
      trips: on,
      stops,
      here: stops.flat(),
      transport: dated.filter((b) => JOURNEY_TYPES.includes(b.type) && b.date === day).sort(byTime),
      stay: dated.filter((b) => b.type === "stay" && (b.end_date && b.end_date > b.date! ? b.date! <= day && day < b.end_date : b.date === day)),
      food: dated
        .filter((b) => (b.type === "food" || b.type === "bar" || b.type === "activity") && b.date! <= day && (b.end_date || b.date)! >= day)
        .sort(byTime),
      other: dated.filter((b) => b.type === "other" && b.date === day).sort(byTime),
    });
  }
  return rows;
}
