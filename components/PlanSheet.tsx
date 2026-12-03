"use client";

/**
 * Home's sheet: every trip as one row you type straight into, like the planning spreadsheet.
 * A cell saves when you leave it (or press Enter); the empty row at the bottom adds a trip; the
 * three booking columns add a booking to that trip from one line of text. Everything written here
 * is an ordinary trip or booking, so it shows on the calendar, the map and Bookings like any other.
 */
import { useState, type KeyboardEvent } from "react";
import { fmtMonthDay, parseMonthDay, SHEET_COLUMNS, tripEnd, type PlanRange, type SheetColumn } from "@/lib/logic";
import type { Booking, Trip } from "@/lib/types";

export type TripPatch = Partial<Pick<Trip, "title" | "start_date" | "end_date" | "place" | "status">>;

const COLS = Object.keys(SHEET_COLUMNS) as SheetColumn[];
const blurOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Enter") e.currentTarget.blur();
  if (e.key === "Escape") {
    e.currentTarget.value = e.currentTarget.defaultValue;
    e.currentTarget.blur();
  }
};

export function PlanSheet({
  trips,
  bookings,
  today,
  range,
  canEdit,
  readOnly,
  onPatch,
  onAddTrip,
  onAddBooking,
  onTrip,
  onBooking,
}: {
  trips: Trip[];
  bookings: Booking[];
  today: string;
  /** The plan's dates, which give a typed "1/14" its year. */
  range: PlanRange;
  canEdit: boolean;
  /** Trips that live in another plan (shared ones): shown, but edited from their own plan. */
  readOnly: (id: string) => boolean;
  onPatch: (id: string, patch: TripPatch) => Promise<boolean>;
  onAddTrip: (t: TripPatch & { title: string }) => Promise<boolean>;
  onAddBooking: (trip: Trip, column: SheetColumn, text: string) => Promise<boolean>;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
}) {
  const rows = [...trips].sort((a, b) => (a.start_date || "9").localeCompare(b.start_date || "9") || a.title.localeCompare(b.title));
  return (
    <section className="panel psheet-panel">
      <div className="psheet-head">
        <h3>Plan</h3>
        {canEdit && <span className="hint">Type in any cell to change it. Dates are month/day, like 1/14. Green dot booked, amber to book.</span>}
      </div>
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
            {rows.map((t) => (
              <Row
                key={`${t.id}:${t.title}:${t.start_date}:${t.end_date}:${t.place}:${t.status}`}
                trip={t}
                bookings={bookings.filter((b) => b.trip_id === t.id)}
                past={!!tripEnd(t) && tripEnd(t)! < today}
                range={range}
                editable={canEdit && !readOnly(t.id)}
                onPatch={onPatch}
                onAddBooking={onAddBooking}
                onTrip={onTrip}
                onBooking={onBooking}
              />
            ))}
            {canEdit && <NewRow range={range} onAdd={onAddTrip} />}
            {!canEdit && rows.length === 0 && (
              <tr>
                <td colSpan={4 + COLS.length} className="empty">No trips yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Row({
  trip,
  bookings,
  past,
  range,
  editable,
  onPatch,
  onAddBooking,
  onTrip,
  onBooking,
}: {
  trip: Trip;
  bookings: Booking[];
  past: boolean;
  range: PlanRange;
  editable: boolean;
  onPatch: (id: string, patch: TripPatch) => Promise<boolean>;
  onAddBooking: (trip: Trip, column: SheetColumn, text: string) => Promise<boolean>;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
}) {
  const [bad, setBad] = useState("");
  const save = (patch: TripPatch) => {
    const start = patch.start_date !== undefined ? patch.start_date : trip.start_date;
    const end = patch.end_date !== undefined ? patch.end_date : trip.end_date;
    if (start && end && end < start) return setBad("Ends before it starts");
    setBad("");
    void onPatch(trip.id, patch);
  };
  const text = (k: "title" | "place") => (v: string) => {
    const next = v.trim();
    if (next === (trip[k] ?? "") || (k === "title" && !next)) return;
    save({ [k]: next });
  };
  const date = (k: "start_date" | "end_date") => (v: string) => {
    const next = parseMonthDay(v, range);
    if (next === "invalid") return setBad("Use month/day, like 1/14");
    if (next !== trip[k]) save({ [k]: next });
    else setBad("");
  };

  return (
    <tr className={past ? "past" : ""}>
      <td className={`c-trip k-${trip.kind}`}>
        <div className="tcell">
          <span className="sw" aria-hidden />
          {editable ? (
            <input aria-label="Trip" defaultValue={trip.title} maxLength={80} onBlur={(e) => text("title")(e.target.value)} onKeyDown={blurOnEnter} />
          ) : (
            <span className="ro">{trip.title}</span>
          )}
          <button className="open" aria-label={`Open ${trip.title}`} title="Open" onClick={() => onTrip(trip.id)}>
            ›
          </button>
        </div>
      </td>
      <td className="c-dates">
        {editable ? (
          <div className="dates">
            <input aria-label="Start, month/day" placeholder="m/d" defaultValue={fmtMonthDay(trip.start_date)} onBlur={(e) => date("start_date")(e.target.value)} onKeyDown={blurOnEnter} />
            <span aria-hidden>–</span>
            <input aria-label="End, month/day" placeholder="m/d" defaultValue={fmtMonthDay(trip.end_date)} onBlur={(e) => date("end_date")(e.target.value)} onKeyDown={blurOnEnter} />
          </div>
        ) : (
          <span className="ro">{trip.start_date ? `${fmtMonthDay(trip.start_date)}${trip.end_date && trip.end_date !== trip.start_date ? ` – ${fmtMonthDay(trip.end_date)}` : ""}` : ""}</span>
        )}
        {bad && <span className="bad">{bad}</span>}
      </td>
      <td className="c-where">
        {editable ? (
          <input aria-label="Where" defaultValue={trip.place} maxLength={100} placeholder="City, country" onBlur={(e) => text("place")(e.target.value)} onKeyDown={blurOnEnter} />
        ) : (
          <span className="ro">{trip.place}</span>
        )}
      </td>
      <td className="c-status">
        {editable ? (
          <select aria-label="Status" className={`pill ${trip.status}`} defaultValue={trip.status} onChange={(e) => save({ status: e.target.value as Trip["status"] })}>
            <option value="idea">Idea</option>
            <option value="planned">Planned</option>
            <option value="booked">Booked</option>
          </select>
        ) : (
          <span className={`pill ${trip.status}`}>{trip.status}</span>
        )}
      </td>
      {COLS.map((c) => (
        <BookingCell
          key={c}
          column={c}
          bookings={bookings.filter((b) => SHEET_COLUMNS[c].types.includes(b.type))}
          editable={editable}
          onAdd={(text) => onAddBooking(trip, c, text)}
          onBooking={onBooking}
        />
      ))}
    </tr>
  );
}

function BookingCell({
  column,
  bookings,
  editable,
  onAdd,
  onBooking,
}: {
  column: SheetColumn;
  bookings: Booking[];
  editable: boolean;
  onAdd: (text: string) => Promise<boolean>;
  onBooking: (id: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    if (await onAdd(text)) setDraft("");
    setBusy(false);
  };
  const sorted = [...bookings].sort((a, b) => (a.date || "9").localeCompare(b.date || "9"));
  return (
    <td className="c-book">
      <div className="cellrow">
      {sorted.map((b) => (
        <button key={b.id} className={`bk ${b.status}`} title={b.status === "booked" ? b.title : `${b.title} (not booked yet)`} onClick={() => onBooking(b.id)}>
          {b.title}
        </button>
      ))}
      {editable && (
        <input
          className={sorted.length ? "add more" : "add"}
          aria-label={`Add to ${SHEET_COLUMNS[column].label}`}
          title={`Add to ${SHEET_COLUMNS[column].label}`}
          placeholder={sorted.length ? "+" : "+ Add"}
          value={draft}
          maxLength={120}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter") void add();
            if (e.key === "Escape") setDraft("");
          }}
        />
      )}
      </div>
    </td>
  );
}

function NewRow({ range, onAdd }: { range: PlanRange; onAdd: (t: TripPatch & { title: string }) => Promise<boolean> }) {
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [place, setPlace] = useState("");
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState("");
  const add = async () => {
    if (!title.trim() || busy) return;
    const s = parseMonthDay(start, range);
    const e = parseMonthDay(end, range);
    if (s === "invalid" || e === "invalid") return setBad("Use month/day, like 1/14");
    if (s && e && e < s) return setBad("Ends before it starts");
    setBad("");
    setBusy(true);
    const ok = await onAdd({ title: title.trim(), start_date: s, end_date: e, place: place.trim() });
    setBusy(false);
    if (ok) {
      setTitle("");
      setStart("");
      setEnd("");
      setPlace("");
    }
  };
  const enter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") void add();
  };
  return (
    <tr className="new">
      <td className="c-trip">
        <div className="tcell">
          <span className="sw" aria-hidden />
          <input aria-label="New trip" placeholder="+ New trip" value={title} maxLength={80} disabled={busy} onChange={(e) => setTitle(e.target.value)} onKeyDown={enter} />
          <span />
        </div>
      </td>
      <td className="c-dates">
        <div className="dates">
          <input aria-label="New trip start, month/day" placeholder="m/d" value={start} onChange={(e) => setStart(e.target.value)} onKeyDown={enter} />
          <span aria-hidden>–</span>
          <input aria-label="New trip end, month/day" placeholder="m/d" value={end} onChange={(e) => setEnd(e.target.value)} onKeyDown={enter} />
        </div>
        {bad && <span className="bad">{bad}</span>}
      </td>
      <td className="c-where">
        <input aria-label="New trip place" placeholder="City, country" value={place} maxLength={100} onChange={(e) => setPlace(e.target.value)} onKeyDown={enter} />
      </td>
      <td className="c-status">
        <button className="btn primary small" disabled={!title.trim() || busy} onClick={add}>
          {busy ? "Adding…" : "Add"}
        </button>
      </td>
      <td colSpan={COLS.length} className="hint">Add the trip, then type its bookings into its row.</td>
    </tr>
  );
}
