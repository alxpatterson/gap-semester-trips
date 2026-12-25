"use client";

/**
 * Home's sheet: every trip as one row, like the planning spreadsheet.
 *
 * It opens read-only: a trip or booking opens its sheet, and nothing can be changed by a stray tap.
 * The pencil switches to editing, where every cell can be typed into but nothing is saved yet —
 * changes are held here, marked, and counted. Only "Confirm" writes them, all at once, through
 * `onApply`. "Discard" drops the lot.
 * Everything written is an ordinary trip or booking, so it shows on the calendar, map and Bookings.
 *
 * Food & events is one button per cell when there are several ("4 bookings"), opening them as a list.
 *
 * A toggle in the header switches to Days: the same plan one day per row (`scheduleDays`), read-only,
 * remembered in `gst:sheet-view`. Editing is a Trips thing, so the pencil only shows there.
 */
import { Skeleton } from "./ui";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  DOWS,
  fmtMonthDay,
  isSettled,
  parseMonthDay,
  scheduleDays,
  SHEET_COLUMNS,
  stillToAdd,
  titleWithStatus,
  tripEnd,
  weekday,
  type PlanRange,
  type SheetColumn,
} from "@/lib/logic";
import type { Booking, Trip } from "@/lib/types";

export type TripPatch = Partial<Pick<Trip, "title" | "start_date" | "end_date" | "place" | "status">>;
/** An addition's id is made here, not when it's written, so confirming again after a failed save can't add it twice. */
export type NewTrip = TripPatch & { id: string; title: string };
export type NewBooking = { id: string; tripId: string; column: SheetColumn; text: string };
export type SheetChanges = { patches: { id: string; patch: TripPatch }[]; bookings: NewBooking[]; trips: NewTrip[] };

/** Opens several bookings as one list, under a heading. */
type OpenBookings = (title: string, ids: string[]) => void;

const COLS = Object.keys(SHEET_COLUMNS) as SheetColumn[];
const STATUS: Record<Trip["status"], string> = { idea: "Idea", planned: "Planned", booked: "Booked" };

/** What a row's cells hold while editing: the text as typed, so a half-typed date isn't lost. */
type Draft = { title: string; start: string; end: string; place: string; status: Trip["status"] };
const draftOf = (t: Trip): Draft => ({
  title: t.title,
  start: fmtMonthDay(t.start_date),
  end: fmtMonthDay(t.end_date),
  place: t.place ?? "",
  status: t.status,
});

/** A row's draft as a patch of what changed, or the reason it can't be saved. */
function patchOf(t: Trip, d: Draft, range: PlanRange): { patch: TripPatch; error?: string } {
  const patch: TripPatch = {};
  const start = parseMonthDay(d.start, range);
  const end = parseMonthDay(d.end, range);
  if (start === "invalid" || end === "invalid") return { patch, error: "Use month/day, like 1/14" };
  if (start && end && end < start) return { patch, error: "Ends before it starts" };
  if (!d.title.trim()) return { patch, error: "A trip needs a name" };
  if (d.title.trim() !== t.title) patch.title = d.title.trim();
  if (start !== t.start_date) patch.start_date = start;
  if (end !== t.end_date) patch.end_date = end;
  if (d.place.trim() !== (t.place ?? "")) patch.place = d.place.trim();
  if (d.status !== t.status) patch.status = d.status;
  return { patch };
}

const dateText = (s: string | null, e: string | null) => (s ? `${fmtMonthDay(s)}${e && e !== s ? ` – ${fmtMonthDay(e)}` : ""}` : "no dates");

const blankTrip = () => ({ id: crypto.randomUUID() as string, title: "", start: "", end: "", place: "" });

/** One line per change, in words. */
function describe(t: Trip, p: TripPatch): string[] {
  const out: string[] = [];
  const name = t.title;
  if (p.title !== undefined) out.push(`Rename “${name}” to “${p.title}”`);
  if (p.start_date !== undefined || p.end_date !== undefined) {
    const s = p.start_date !== undefined ? p.start_date : t.start_date;
    const e = p.end_date !== undefined ? p.end_date : t.end_date;
    out.push(`${name}: dates ${dateText(t.start_date, t.end_date)} → ${dateText(s, e)}`);
  }
  if (p.place !== undefined) out.push(`${name}: where “${t.place || "—"}” → “${p.place || "—"}”`);
  if (p.status !== undefined) out.push(`${name}: ${STATUS[t.status]} → ${STATUS[p.status]}`);
  return out;
}

export function PlanSheet({
  trips,
  bookings,
  loaded,
  today,
  range,
  canEdit,
  saving,
  readOnly,
  onApply,
  onTrip,
  onBooking,
  onBookings,
}: {
  trips: Trip[];
  bookings: Booking[];
  today: string;
  loaded: boolean;
  /** The plan's dates, which give a typed "1/14" its year. */
  range: PlanRange;
  canEdit: boolean;
  saving: boolean;
  /** Trips that live in another plan (shared ones): shown, but edited from their own plan. */
  readOnly: (id: string) => boolean;
  onApply: (changes: SheetChanges) => Promise<boolean>;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
  onBookings: OpenBookings;
}) {
  const [mode, setModeState] = useState<"trips" | "days">("trips");
  useEffect(() => {
    try {
      if (localStorage.getItem("gst:sheet-view") === "days") setModeState("days");
    } catch {}
  }, []);
  const setMode = (m: "trips" | "days") => {
    setModeState(m);
    try {
      localStorage.setItem("gst:sheet-view", m);
    } catch {}
  };
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [added, setAdded] = useState<NewBooking[]>([]);
  const [newTrip, setNewTrip] = useState(blankTrip);
  // When only part of a save got through, what's now in the plan is no longer pending.
  useEffect(() => {
    setAdded((a) => stillToAdd(a, bookings));
    setNewTrip((n) => (stillToAdd([n], trips).length ? n : blankTrip()));
  }, [bookings, trips]);

  const rows = [...trips].sort((a, b) => (a.start_date || "9").localeCompare(b.start_date || "9") || a.title.localeCompare(b.title));
  const byId = new Map(trips.map((t) => [t.id, t]));

  // Everything pending, worked out fresh from the drafts on every render.
  const patches: { id: string; patch: TripPatch }[] = [];
  const errors: Record<string, string> = {};
  for (const [id, d] of Object.entries(drafts)) {
    const t = byId.get(id);
    if (!t) continue;
    const { patch, error } = patchOf(t, d, range);
    if (error) errors[id] = error;
    else if (Object.keys(patch).length) patches.push({ id, patch });
  }
  const nt = newTrip.title.trim();
  const ntStart = parseMonthDay(newTrip.start, range);
  const ntEnd = parseMonthDay(newTrip.end, range);
  const ntError =
    nt && (ntStart === "invalid" || ntEnd === "invalid") ? "Use month/day, like 1/14" : nt && ntStart && ntEnd && ntEnd < ntStart ? "Ends before it starts" : "";
  const newTrips: NewTrip[] =
    nt && !ntError ? [{ id: newTrip.id, title: nt, start_date: ntStart as string | null, end_date: ntEnd as string | null, place: newTrip.place.trim() }] : [];

  const lines = [
    ...patches.flatMap(({ id, patch }) => describe(byId.get(id)!, patch)),
    ...added.map((b) => `${byId.get(b.tripId)?.title ?? "Trip"}: add “${b.text}” to ${SHEET_COLUMNS[b.column].label} (to book)`),
    ...newTrips.map((t) => `New trip “${t.title}”${t.start_date ? `, ${dateText(t.start_date, t.end_date ?? null)}` : ""}${t.place ? `, ${t.place}` : ""}`),
  ];
  const blocked = Object.keys(errors).length > 0 || !!ntError;

  const reset = () => {
    setEditing(false);
    setDrafts({});
    setAdded([]);
    setNewTrip(blankTrip());
  };
  const edit = (t: Trip, k: keyof Draft, v: string) => {
    setDrafts((ds) => ({ ...ds, [t.id]: { ...(ds[t.id] ?? draftOf(t)), [k]: v } }));
  };
  const confirm = async () => {
    if (await onApply({ patches, bookings: added, trips: newTrips })) reset();
  };

  const editable = (id: string) => editing && !readOnly(id);
  const dirty = (t: Trip, k: keyof Draft) => {
    const d = drafts[t.id];
    return !!d && d[k] !== draftOf(t)[k];
  };

  return (
    <section className={`panel psheet-panel ${editing ? "editing" : ""}`}>
      <div className="psheet-head">
        <h3>Plan</h3>
        {!editing && (
          <div className="tabs seg" role="group" aria-label="One row per">
            <button aria-pressed={mode === "trips"} onClick={() => setMode("trips")}>Trips</button>
            <button aria-pressed={mode === "days"} onClick={() => setMode("days")}>Days</button>
          </div>
        )}
        {editing ? (
          <span className="hint">Editing. Nothing is saved until you confirm. Dates are month/day, like 1/14.</span>
        ) : (
          <span className="hint">Green dot booked, hollow walk-in, amber to book.</span>
        )}
        {canEdit && !editing && mode === "trips" && (
          <button className="btn small pencil" onClick={() => setEditing(true)} aria-label="Edit the plan" title="Edit the plan">
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            Edit
          </button>
        )}
      </div>

      {mode === "days" && !editing ? (
        <DaysTable trips={trips} bookings={bookings} today={today} range={range} onTrip={onTrip} onBooking={onBooking} onBookings={onBookings} />
      ) : (
      <div className="psheet-scroll">
        <table className="psheet">
          <colgroup>
            <col className="w-trip" />
            <col className="w-dates" />
            <col className="w-where" />
            <col className="w-status" />
            {COLS.map((c) => (
              <col key={c} className="w-book" />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="c-trip">Trip</th>
              <th className="c-dates">Dates</th>
              <th className="c-where">Where</th>
              <th className="c-status">Status</th>
              {COLS.map((c) => (
                <th key={c} className="c-book">{SHEET_COLUMNS[c].label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const d = drafts[t.id] ?? draftOf(t);
              const on = editable(t.id);
              return (
                <tr
                  key={t.id}
                  className={`${!!tripEnd(t) && tripEnd(t)! < today && !editing ? "past" : ""} ${editing ? "" : "hoverable"}`}
                  // Anywhere on the row opens the trip, except the bookings in it, which open themselves.
                  onClick={editing ? undefined : (e) => !(e.target as HTMLElement).closest("button, a, input, select") && onTrip(t.id)}
                >
                  <td className="c-trip">
                    <div className="tcell">
                      {on ? (
                        <input aria-label="Trip" className={dirty(t, "title") ? "dirty" : ""} value={d.title} maxLength={80} onChange={(e) => edit(t, "title", e.target.value)} />
                      ) : (
                        <button className="ro name" title={`Open ${t.title}`} onClick={() => onTrip(t.id)}>
                          {t.title}
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="c-dates">
                    {on ? (
                      <div className="dates">
                        <input aria-label="Start, month/day" placeholder="m/d" className={dirty(t, "start") ? "dirty" : ""} value={d.start} onChange={(e) => edit(t, "start", e.target.value)} />
                        <span aria-hidden>–</span>
                        <input aria-label="End, month/day" placeholder="m/d" className={dirty(t, "end") ? "dirty" : ""} value={d.end} onChange={(e) => edit(t, "end", e.target.value)} />
                      </div>
                    ) : (
                      <span className="ro">{t.start_date ? dateText(t.start_date, t.end_date) : ""}</span>
                    )}
                    {errors[t.id] && <span className="bad">{errors[t.id]}</span>}
                  </td>
                  <td className="c-where">
                    {on ? (
                      <input aria-label="Where" placeholder="City, country" className={dirty(t, "place") ? "dirty" : ""} value={d.place} maxLength={100} onChange={(e) => edit(t, "place", e.target.value)} />
                    ) : (
                      <span className="ro" title={t.place}>{t.place}</span>
                    )}
                  </td>
                  <td className="c-status">
                    {on ? (
                      <select aria-label="Status" className={`state ${dirty(t, "status") ? "dirty" : ""}`} value={d.status} onChange={(e) => edit(t, "status", e.target.value)}>
                        <option value="idea">Idea</option>
                        <option value="planned">Planned</option>
                        <option value="booked">Booked</option>
                      </select>
                    ) : (
                      <span className={`state ${t.status}`}>{t.status}</span>
                    )}
                  </td>
                  {COLS.map((c) => (
                    <BookingCell
                      key={c}
                      column={c}
                      bookings={bookings.filter((b) => b.trip_id === t.id && SHEET_COLUMNS[c].types.includes(b.type))}
                      pending={added.filter((b) => b.tripId === t.id && b.column === c)}
                      editable={on}
                      onAdd={(text) => {
                        setAdded((a) => [...a, { tripId: t.id, column: c, text, id: crypto.randomUUID() }]);
                      }}
                      onUnadd={(id) => setAdded((a) => a.filter((b) => b.id !== id))}
                      onBooking={onBooking}
                      onBookings={(ids) => onBookings(`${t.title}: ${SHEET_COLUMNS[c].label.toLowerCase()}`, ids)}
                    />
                  ))}
                </tr>
              );
            })}
            {editing && (
              <tr className="new">
                <td className="c-trip">
                  <div className="tcell">
                    <input aria-label="New trip" placeholder="+ New trip" className={nt ? "dirty" : ""} value={newTrip.title} maxLength={80} onChange={(e) => setNewTrip({ ...newTrip, title: e.target.value })} />
                  </div>
                </td>
                <td className="c-dates">
                  <div className="dates">
                    <input aria-label="New trip start, month/day" placeholder="m/d" value={newTrip.start} onChange={(e) => setNewTrip({ ...newTrip, start: e.target.value })} />
                    <span aria-hidden>–</span>
                    <input aria-label="New trip end, month/day" placeholder="m/d" value={newTrip.end} onChange={(e) => setNewTrip({ ...newTrip, end: e.target.value })} />
                  </div>
                  {ntError && <span className="bad">{ntError}</span>}
                </td>
                <td className="c-where">
                  <input aria-label="New trip place" placeholder="City, country" value={newTrip.place} maxLength={100} onChange={(e) => setNewTrip({ ...newTrip, place: e.target.value })} />
                </td>
                <td colSpan={1 + COLS.length} className="hint">A new trip starts as an idea. Add its bookings after it's saved.</td>
              </tr>
            )}
            {rows.length === 0 && !editing && (
              <tr>
                <td colSpan={4 + COLS.length} className="empty">{loaded ? "No trips yet." : <Skeleton rows={5} />}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {editing && (
        <div className="psheet-bar" role="region" aria-label="Unsaved changes">
          <span className="count" title={lines.join("\n")}>
            {blocked ? "Fix the marked cells first" : lines.length ? `${lines.length} unsaved ${lines.length === 1 ? "change" : "changes"}` : "No changes yet"}
          </span>
          <div className="acts">
            <button className="btn" onClick={reset} disabled={saving}>
              {lines.length ? "Discard" : "Done"}
            </button>
            <button className="btn primary" onClick={confirm} disabled={saving || !lines.length || blocked}>
              {saving ? "Saving…" : "Confirm"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Several bookings as one button that opens them all as a list. Green only once none is left to book. */
function BookingGroup({ bookings, onOpen }: { bookings: Booking[]; onOpen: () => void }) {
  const booked = bookings.every(isSettled);
  return (
    <button
      className={`bk ${booked ? "booked" : ""}`}
      title={bookings.map((b) => titleWithStatus(b)).join("\n")}
      onClick={onOpen}
    >
      {bookings.length} bookings
    </button>
  );
}

function BookingCell({
  column,
  bookings,
  pending,
  editable,
  onAdd,
  onUnadd,
  onBooking,
  onBookings,
}: {
  column: SheetColumn;
  bookings: Booking[];
  pending: NewBooking[];
  editable: boolean;
  onAdd: (text: string) => void;
  onUnadd: (id: string) => void;
  onBooking: (id: string) => void;
  onBookings: (ids: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const text = draft.trim();
    if (!text) return;
    onAdd(text);
    setDraft("");
  };
  const sorted = [...bookings].sort((a, b) => (a.date || "9").localeCompare(b.date || "9"));
  const some = sorted.length + pending.length > 0;
  return (
    <td className="c-book">
      <div className="cellrow">
        {column === "food" && sorted.length > 1 ? (
          <BookingGroup bookings={sorted} onOpen={() => onBookings(sorted.map((b) => b.id))} />
        ) : (
          sorted.map((b) => (
            <button key={b.id} className={`bk ${b.status}`} title={titleWithStatus(b)} onClick={() => onBooking(b.id)}>
              {b.title}
            </button>
          ))
        )}
        {pending.map((b) => (
          <span key={b.id} className="bk new" title={`${b.text} (not saved yet)`}>
            <span className="t">{b.text}</span>
            <button aria-label={`Remove ${b.text}`} onClick={() => onUnadd(b.id)}>
              ×
            </button>
          </span>
        ))}
        {editable && (
          <input
            className={some ? "add more" : "add"}
            aria-label={`Add to ${SHEET_COLUMNS[column].label}`}
            title={`Add to ${SHEET_COLUMNS[column].label}`}
            placeholder={some ? "+" : "+ Add"}
            value={draft}
            maxLength={120}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={add}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              if (e.key === "Enter") add();
              if (e.key === "Escape") setDraft("");
            }}
          />
        )}
      </div>
    </td>
  );
}

/**
 * A colour per trip, so a stretch of days on one trip reads as one band: the base always in the
 * base green, every other trip taking the next of the remaining hues in date order, so two trips
 * side by side never match. Tokens only, as a wash over the surface so --ink stays readable.
 */
const HUES = ["--k-travel", "--k-weekend", "--k-event", "--k-other"];
function tripColours(trips: Trip[]): Map<string, string> {
  const out = new Map<string, string>();
  const wash = (v: string) => `color-mix(in srgb, var(${v}) var(--band-mix), var(--surface))`;
  let i = 0;
  for (const t of [...trips].filter((t) => t.start_date).sort((a, b) => a.start_date!.localeCompare(b.start_date!) || a.title.localeCompare(b.title)))
    out.set(t.id, wash(t.kind === "base" ? "--k-base" : HUES[i++ % HUES.length]));
  return out;
}

/** One block per stop, side by side: London | Paris on the day you go from one to the other. */
function bands(stops: Trip[][], colours: Map<string, string>) {
  if (!stops.length) return undefined;
  const n = stops.length;
  const c = stops.map((alts) => colours.get(alts[0].id) ?? "transparent");
  if (n === 1) return { background: c[0] };
  return { background: `linear-gradient(90deg, ${c.map((x, i) => `${x} ${(i / n) * 100}% ${((i + 1) / n) * 100}%`).join(", ")})` };
}

/**
 * The plan one day per row. Read-only: a row opens the trip you're on, a booking opens itself.
 * Days at the base are left blank — the base is the default, so naming it every day was noise.
 * Days in a row on the same trip share one merged Trip cell in that trip's colour (and one merged
 * Where cell, uncoloured); a day you move from one trip to another gets its own cell, split into
 * each trip's colour.
 */
function DaysTable({
  trips,
  bookings,
  today,
  range,
  onTrip,
  onBooking,
  onBookings,
}: {
  trips: Trip[];
  bookings: Booking[];
  today: string;
  range: PlanRange;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
  onBookings: OpenBookings;
}) {
  // The base is never named here: a blank Trip cell means you're at base, so a day you leave it for
  // a weekend reads just "Rome" rather than "Florence / Rome".
  const rows = scheduleDays(trips, bookings, range).map((d) => ({
    ...d,
    stops: d.stops.map((alts) => alts.filter((t) => t.kind !== "base")).filter((alts) => alts.length > 0),
  }));
  const colours = tripColours(trips);
  // How many rows each merged cell spans, keyed by its first row; 0 for rows a cell above covers.
  const span: number[] = [];
  const key = (i: number) => (rows[i].stops.length > 1 ? `move-${i}` : rows[i].stops.map((alts) => alts.map((t) => t.id).join("+")).join("|"));
  for (let i = 0; i < rows.length; ) {
    let j = i + 1;
    while (j < rows.length && key(j) === key(i)) j++;
    span[i] = j - i;
    for (let k = i + 1; k < j; k++) span[k] = 0;
    i = j;
  }
  const todayRef = useRef<HTMLTableRowElement>(null);
  // Start at today rather than the first day of the plan, without moving the page itself.
  useEffect(() => {
    const row = todayRef.current;
    const box = row?.closest(".psheet-days");
    if (row && box) box.scrollTop = row.offsetTop - row.offsetHeight - 40;
  }, []);
  const cell = (list: Booking[], time = false) => (
    <td className="c-book">
      <div className="cellrow">
        {list.map((b) => (
          <button key={b.id} className={`bk ${b.status}`} title={titleWithStatus(b)} onClick={() => onBooking(b.id)}>
            {time && b.time ? `${b.time} ` : ""}
            {b.title}
          </button>
        ))}
      </div>
    </td>
  );
  const places = (alts: Trip[]) => [...new Set(alts.map((t) => t.place).filter(Boolean))].join(" or ");
  return (
    <div className="psheet-scroll psheet-days">
      <table className="psheet days">
        <colgroup>
          <col className="w-day" />
          <col className="w-trip" />
          <col className="w-where" />
          <col className="w-book" />
          <col className="w-book" />
          <col className="w-book" />
        </colgroup>
        <thead>
          <tr>
            <th>Day</th>
            <th>Trip</th>
            <th>Where</th>
            <th>{SHEET_COLUMNS.transport.label}</th>
            <th>{SHEET_COLUMNS.stay.label}</th>
            <th>{SHEET_COLUMNS.food.label}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d, i) => {
            const main = d.stops.at(-1)?.[0];
            const wd = weekday(d.day);
            const first = d.day.endsWith("-01") || d.day === range.start;
            const n = span[i];
            const style = bands(d.stops, colours);
            const split = d.stops.length > 1;
            const gone = n > 0 && rows[i + n - 1].day < today; // a merged cell fades once its last day has passed
            return (
              <tr
                key={d.day}
                ref={d.day === today ? todayRef : undefined}
                className={`${main ? "hoverable" : ""} ${d.day < today ? "past" : ""} ${d.day === today ? "today" : ""} ${wd >= 5 ? "wkend" : ""} ${first ? "month" : ""}`}
                onClick={main ? (e) => !(e.target as HTMLElement).closest("button, a") && onTrip(main.id) : undefined}
              >
                <td className="c-day">
                  <span className="wd">{DOWS[wd]}</span> {fmtMonthDay(d.day)}
                </td>
                {n > 0 && (
                  <td rowSpan={n} className={`c-trip band ${style ? "on" : ""} ${split ? "moving" : ""} ${gone ? "gone" : ""}`} style={style}>
                    <div className="stops" style={{ gridTemplateColumns: `repeat(${Math.max(1, d.stops.length)}, minmax(0, 1fr))` }}>
                      {d.stops.map((alts, k) => (
                        <div key={k} className="stop">
                          {alts.map((t, a) => (
                            <span key={t.id}>
                              {a > 0 && <span className="or"> or </span>}
                              <button className="ro name" title={`Open ${t.title}`} onClick={() => onTrip(t.id)}>
                                {t.title}
                              </button>
                            </span>
                          ))}
                          {split && k < d.stops.length - 1 && <span className="slash" aria-hidden>/</span>}
                        </div>
                      ))}
                    </div>
                  </td>
                )}
                {n > 0 && (
                  <td rowSpan={n} className={`c-where band ${split ? "moving" : ""} ${gone ? "gone" : ""}`}>
                    <div className="stops">
                      <span className="ro stop" title={d.stops.map(places).filter(Boolean).join(" / ")}>
                        {d.stops.map(places).filter(Boolean).join(" / ")}
                      </span>
                    </div>
                  </td>
                )}
                {cell(d.transport, true)}
                {cell(d.stay)}
                {d.food.length + d.other.length > 1 ? (
                  <td className="c-book">
                    <div className="cellrow">
                      <BookingGroup
                        bookings={[...d.food, ...d.other]}
                        onOpen={() => onBookings(`${DOWS[wd]} ${fmtMonthDay(d.day)}: ${SHEET_COLUMNS.food.label.toLowerCase()}`, [...d.food, ...d.other].map((b) => b.id))}
                      />
                    </div>
                  </td>
                ) : (
                  cell([...d.food, ...d.other], true)
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
