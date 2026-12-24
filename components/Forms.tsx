"use client";

import { useState, type FormEvent } from "react";
import { BOOKING_TYPES, JOURNEY_TYPES, KINDS, returnTitle, tripEnd } from "@/lib/logic";
import type { Booking, Trip } from "@/lib/types";

export type TripInput = Pick<Trip, "title" | "kind" | "status" | "start_date" | "end_date" | "place" | "schengen" | "notes">;
export type BookingInput = Pick<
  Booking,
  | "title"
  | "type"
  | "status"
  | "trip_id"
  | "date"
  | "end_date"
  | "time"
  | "arrive_time"
  | "provider"
  | "cost"
  | "confirmation"
  | "link"
  | "notes"
  | "counts_in_budget"
>;

const orNull = (v: string) => (v.trim() ? v.trim() : null);

export function TripForm({
  trip,
  saving,
  onSave,
  onCancel,
}: {
  trip?: Partial<Trip>;
  saving: boolean;
  onSave: (t: TripInput) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState("");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const s = (k: string) => String(fd.get(k) ?? "");
    const data: TripInput = {
      title: s("title").trim(),
      kind: s("kind") as Trip["kind"],
      status: s("status") as Trip["status"],
      start_date: orNull(s("start_date")),
      end_date: orNull(s("end_date")),
      place: s("place").trim(),
      schengen: fd.get("schengen") === "on",
      notes: s("notes").trim(),
    };
    if (data.start_date && data.end_date && data.end_date < data.start_date) return setError("The end date is before the start date.");
    setError("");
    onSave(data);
  };
  return (
    <form className="f" onSubmit={submit}>
      <label>
        Name
        <input id="tf-title" name="title" required maxLength={80} defaultValue={trip?.title ?? ""} placeholder="Weekend in Rome" />
      </label>
      <div className="two">
        <label>
          Type
          <select id="tf-kind" name="kind" defaultValue={trip?.kind ?? "weekend"}>
            {Object.entries(KINDS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select id="tf-status" name="status" defaultValue={trip?.status ?? "idea"}>
            <option value="idea">Idea</option>
            <option value="planned">Planned</option>
            <option value="booked">Booked</option>
          </select>
        </label>
      </div>
      <div className="two">
        <label>
          Start
          <input id="tf-start" type="date" name="start_date" defaultValue={trip?.start_date ?? ""} />
        </label>
        <label>
          End
          <input id="tf-end" type="date" name="end_date" defaultValue={trip?.end_date ?? ""} />
        </label>
      </div>
      <label>
        Where
        <input id="tf-place" name="place" maxLength={100} defaultValue={trip?.place ?? ""} placeholder="Rome, Italy" />
      </label>
      <label className="check">
        <input id="tf-schengen" type="checkbox" name="schengen" defaultChecked={!!trip?.schengen} />
        Inside the Schengen area (counts toward 90 days)
      </label>
      <label>
        Notes
        <textarea id="tf-notes" name="notes" maxLength={2000} defaultValue={trip?.notes ?? ""} />
      </label>
      {error && <p className="empty" style={{ color: "var(--bad)", padding: 0 }}>{error}</p>}
      <div className="row-actions">
        <button className="btn primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save trip"}
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function BookingForm({
  booking,
  trips,
  saving,
  onSave,
  onCancel,
}: {
  booking?: Partial<Booking>;
  trips: Trip[];
  saving: boolean;
  /** A round trip gives the way back as well, as a booking of its own. */
  onSave: (b: BookingInput, back?: BookingInput) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState("");
  // A journey's dates mean something different from a stay's, so the labels follow the type.
  const [type, setType] = useState<Booking["type"]>(booking?.type ?? "flight");
  const journey = JOURNEY_TYPES.includes(type);
  // Only when adding: once saved, each way is its own booking with its own times.
  const [roundTrip, setRoundTrip] = useState(false);
  const both = roundTrip && journey && !booking?.id;
  const [title, setTitle] = useState(booking?.title ?? "");
  const [tripId, setTripId] = useState(booking?.trip_id ?? "");
  const [backDate, setBackDate] = useState<string | null>(null);
  // Until a day is picked, the way back is the trip's last day. The base's end says nothing about it.
  const trip = trips.find((t) => t.id === tripId);
  const backOn = backDate ?? (trip && trip.kind !== "base" ? tripEnd(trip) ?? "" : "");
  const sortedTrips = [...trips].sort((a, b) => (a.start_date || "9").localeCompare(b.start_date || "9"));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const s = (k: string) => String(fd.get(k) ?? "");
    const data: BookingInput = {
      title: s("title").trim(),
      type: s("type") as Booking["type"],
      status: s("status") as Booking["status"],
      trip_id: orNull(s("trip_id")),
      date: orNull(s("date")),
      end_date: orNull(s("end_date")),
      time: s("time"),
      arrive_time: s("arrive_time"),
      provider: s("provider").trim(),
      cost: Number(s("cost")) || 0,
      confirmation: s("confirmation").trim(),
      link: s("link").trim(),
      notes: s("notes").trim(),
      counts_in_budget: fd.get("counts_in_budget") === "on",
    };
    if (data.date && data.end_date && data.end_date < data.date)
      return setError(journey ? "The arrival date is before the departure." : "Check-out is before the date.");
    if (!both) {
      setError("");
      return onSave(data);
    }
    // The fare goes on the way out only, so the budget counts it once.
    const back: BookingInput = {
      ...data,
      title: s("back_title").trim() || returnTitle(data.title).slice(0, 100),
      date: orNull(backOn),
      end_date: orNull(s("back_end_date")),
      time: s("back_time"),
      arrive_time: s("back_arrive_time"),
      cost: 0,
    };
    if (back.date && data.date && back.date < (data.end_date ?? data.date)) return setError("The return is before the way out.");
    if (back.date && back.end_date && back.end_date < back.date) return setError("The return's arrival date is before its departure.");
    setError("");
    onSave(data, back);
  };
  return (
    <form className="f" onSubmit={submit}>
      <label>
        What
        <input id="bf-title" name="title" required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Florence → Rome, Frecciarossa" />
      </label>
      <div className="two">
        <label>
          Type
          <select id="bf-type" name="type" value={type} onChange={(e) => setType(e.target.value as Booking["type"])}>
            {Object.entries(BOOKING_TYPES).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select id="bf-status" name="status" defaultValue={booking?.status ?? "todo"}>
            <option value="todo">Need to book</option>
            <option value="booked">Booked</option>
            <option value="walkin">Walk-in</option>
            <option value="review">Needs review</option>
          </select>
        </label>
      </div>
      <label>
        Trip
        <select id="bf-trip" name="trip_id" value={tripId} onChange={(e) => setTripId(e.target.value)}>
          <option value="">No trip</option>
          {sortedTrips.map((t) => (
            <option key={t.id} value={t.id}>{t.title}</option>
          ))}
        </select>
      </label>
      {journey && !booking?.id && (
        <label className="check">
          <input id="bf-round" type="checkbox" checked={roundTrip} onChange={(e) => setRoundTrip(e.target.checked)} />
          Round trip
        </label>
      )}
      <div className="two">
        <label>
          {journey ? "Departs" : type === "stay" ? "Check-in" : "Date"}
          <input id="bf-date" type="date" name="date" defaultValue={booking?.date ?? ""} />
        </label>
        <label>
          {journey ? "Departure time" : "Time"}
          <input id="bf-time" type="time" name="time" defaultValue={booking?.time ?? ""} />
        </label>
      </div>
      {journey ? (
        <div className="two">
          <label>
            Arrives
            <input id="bf-arrive" type="time" name="arrive_time" defaultValue={booking?.arrive_time ?? ""} />
          </label>
          <label>
            Lands next day?
            <input id="bf-end" type="date" name="end_date" defaultValue={booking?.end_date ?? ""} />
          </label>
        </div>
      ) : (
        <label>
          {type === "stay" ? "Until (check-out, optional)" : "Until (optional)"}
          <input id="bf-end" type="date" name="end_date" defaultValue={booking?.end_date ?? ""} />
        </label>
      )}
      {both && (
        <>
          <div className="section-t">Return</div>
          <label>
            What
            <input id="bf-back-title" name="back_title" maxLength={100} placeholder={returnTitle(title) || "Rome → Florence, Frecciarossa"} />
          </label>
          <div className="two">
            <label>
              Departs
              <input id="bf-back-date" type="date" value={backOn} onChange={(e) => setBackDate(e.target.value)} />
            </label>
            <label>
              Departure time
              <input id="bf-back-time" type="time" name="back_time" />
            </label>
          </div>
          <div className="two">
            <label>
              Arrives
              <input id="bf-back-arrive" type="time" name="back_arrive_time" />
            </label>
            <label>
              Lands next day?
              <input id="bf-back-end" type="date" name="back_end_date" />
            </label>
          </div>
          <div className="section-t">Both ways</div>
          <p className="fine">Saved as two bookings, one each way. The cost goes on the first, so it&apos;s counted once.</p>
        </>
      )}
      <div className="two">
        <label>
          Provider
          <input id="bf-provider" name="provider" maxLength={60} defaultValue={booking?.provider ?? ""} placeholder="Trenitalia" />
        </label>
        <label>
          {both ? "Your total cost (USD)" : "Your cost (USD)"}
          <input id="bf-cost" type="number" min={0} step="0.01" inputMode="decimal" name="cost" defaultValue={booking?.cost ? String(booking.cost) : ""} />
        </label>
      </div>
      <label>
        Confirmation code
        <input id="bf-conf" name="confirmation" maxLength={40} defaultValue={booking?.confirmation ?? ""} placeholder="PNR or booking ref" />
      </label>
      <label>
        Link
        <input id="bf-link" type="url" name="link" maxLength={500} defaultValue={booking?.link ?? ""} placeholder="https://" />
      </label>
      <label className="check">
        <input id="bf-budget" type="checkbox" name="counts_in_budget" defaultChecked={booking?.counts_in_budget ?? true} />
        Counts toward the budget
      </label>
      <label>
        Notes
        <textarea id="bf-notes" name="notes" maxLength={2000} defaultValue={booking?.notes ?? ""} />
      </label>
      {error && <p className="empty" style={{ color: "var(--bad)", padding: 0 }}>{error}</p>}
      <div className="row-actions">
        <button className="btn primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : both ? "Save both" : "Save booking"}
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export type PlanInput = { plan_name: string; starts: string | null; ends: string | null; budget: number; curr: string; schengen: boolean };

/**
 * A whole new trip — the Winter 2027s of the app, not the weekends inside one. Everything but
 * the name is optional, because the point of a new trip is usually to start putting things in
 * it, and `planRange()` copes with a trip that has no dates yet.
 */
export function PlanForm({ saving, onSave, onCancel }: { saving: boolean; onSave: (d: PlanInput) => void; onCancel: () => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? "").trim();
    onSave({
      plan_name: s("plan_name"),
      starts: s("starts") || null,
      ends: s("ends") || null,
      budget: Number(s("budget")) || 0,
      curr: s("curr") || "USD",
      schengen: f.get("schengen") === "on",
    });
  };
  return (
    <form className="f" onSubmit={submit}>
      <label>
        What are you calling it?
        <input id="pf-name" name="plan_name" required maxLength={60} placeholder="Summer in Japan" autoFocus />
      </label>
      <div className="two">
        <label>
          Starts
          <input id="pf-start" name="starts" type="date" />
        </label>
        <label>
          Ends
          <input id="pf-end" name="ends" type="date" />
        </label>
      </div>
      <div className="two">
        <label>
          Budget
          <input id="pf-budget" name="budget" type="number" min={0} step={100} placeholder="5000" />
        </label>
        <label>
          Currency
          <select id="pf-currency" name="curr" defaultValue="USD">
            {["USD", "EUR", "GBP", "AUD", "CAD", "JPY", "CHF", "SEK", "NZD", "SGD", "THB"].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="check">
        <input id="pf-schengen" name="schengen" type="checkbox" defaultChecked />
        Somewhere in Europe — count Schengen days
      </label>
      <p className="fine">You can change any of this later under Trip settings.</p>
      <div className="row-actions">
        <button className="btn primary" type="submit" disabled={saving}>
          {saving ? "Creating…" : "Create trip"}
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
