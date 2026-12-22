"use client";

import { BOOKING_TYPES, bookingWhen, dayNum, fmtDate, fmtRange, KINDS, money, timeSpan, tripBookingGroups, tripEnd } from "@/lib/logic";
import type { Booking, Trip } from "@/lib/types";
import { AddToCalendar, BookingPill, CopyCode, DeleteButton, TypeTile } from "./ui";

/** Bookings as tappable rows: under a trip, and in the list the Home plan opens for food & events. */
export function BookingRows({ items, onOpen, who }: { items: Booking[]; onOpen: (id: string) => void; who?: (bookingId: string) => string[] }) {
  return (
    <div className="trip-bk">
      {items.map((b) => {
        const people = who?.(b.id);
        return (
          <button key={b.id} onClick={() => onOpen(b.id)}>
            <TypeTile type={b.type} />
            <span className="n">
              <span className="ttl">{b.title}</span>
              <span className="sub">{[b.date ? fmtDate(b.date) : "No date", timeSpan(b), BOOKING_TYPES[b.type]].filter(Boolean).join(" · ")}</span>
              {people && <span className="sub">{people.length ? people.join(", ") : "Nobody marked on it yet"}</span>}
            </span>
            <BookingPill status={b.status} />
          </button>
        );
      })}
    </div>
  );
}

export function TripDetail({
  trip,
  bookings,
  canEdit,
  onOpenBooking,
  onAddBooking,
  onEdit,
  onDelete,
  external,
  who,
}: {
  trip: Trip;
  bookings: Booking[];
  canEdit: boolean;
  onOpenBooking: (id: string) => void;
  onAddBooking: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Set when this is a shared trip from another plan, shown here on your own calendar. */
  external?: { name: string; onOpen: () => void };
  /** On a trip shared with friends: who is on each booking, by name. */
  who?: (bookingId: string) => string[];
}) {
  const days = trip.start_date ? dayNum(tripEnd(trip)!) - dayNum(trip.start_date) + 1 : 0;
  const groups = tripBookingGroups(bookings.filter((b) => b.trip_id === trip.id));
  return (
    <>
      <dl className="facts">
        <dt>Type</dt>
        <dd>{KINDS[trip.kind]}</dd>
        <dt>Dates</dt>
        <dd className="mono">{trip.start_date ? `${fmtRange(trip.start_date, trip.end_date)} · ${days} day${days > 1 ? "s" : ""}` : "Not set"}</dd>
        {trip.place && (
          <>
            <dt>Where</dt>
            <dd>{trip.place}</dd>
          </>
        )}
        <dt>Schengen</dt>
        <dd>{trip.schengen ? "Yes, counts toward 90 days" : "No"}</dd>
        <dt>Status</dt>
        <dd>
          <span className={`pill ${trip.status}`}>{trip.status}</span>
        </dd>
        {trip.notes && (
          <>
            <dt>Notes</dt>
            <dd style={{ whiteSpace: "pre-wrap" }}>{trip.notes}</dd>
          </>
        )}
      </dl>
      {external && (
        <div className="row-actions">
          <span className="fine">Shared trip · its bookings, notes and costs live in {external.name}.</span>
          <button className="btn primary small" onClick={external.onOpen}>
            Open shared trip
          </button>
        </div>
      )}
      {!external && <div className="section-t">Bookings</div>}
      {!external && (
        <div className="trip-groups">
          {groups.length === 0 && <p className="empty" style={{ padding: "4px 0" }}>No bookings on this trip yet.</p>}
          {groups.map((g) => (
            <section key={g.key} className="trip-group">
              <div className="trip-group-t">{g.label}</div>
              <BookingRows items={g.items} onOpen={onOpenBooking} who={who} />
            </section>
          ))}
        </div>
      )}
      {canEdit && !external && (
        <div className="row-actions">
          <button className="btn primary small" onClick={onAddBooking}>
            + Booking
          </button>
          <button className="btn small" onClick={onEdit}>
            Edit trip
          </button>
          <DeleteButton onConfirm={onDelete} />
        </div>
      )}
    </>
  );
}

export function BookingDetail({
  booking,
  trip,
  currency,
  canEdit,
  toast,
  onEdit,
  onDelete,
}: {
  booking: Booking;
  trip?: Trip;
  currency: string;
  canEdit: boolean;
  toast: (m: string) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const b = booking;
  const safeLink = /^https?:\/\//i.test(b.link) ? b.link : "";
  return (
    <>
      <dl className="facts">
        <dt>Type</dt>
        <dd>{BOOKING_TYPES[b.type]}</dd>
        <dt>When</dt>
        <dd className="mono">{bookingWhen(b)}</dd>
        {trip && (
          <>
            <dt>Trip</dt>
            <dd>{trip.title}</dd>
          </>
        )}
        {b.provider && (
          <>
            <dt>Provider</dt>
            <dd>{b.provider}</dd>
          </>
        )}
        {b.confirmation && (
          <>
            <dt>Confirmation</dt>
            <dd>
              <CopyCode code={b.confirmation} toast={toast} />
            </dd>
          </>
        )}
        {Number(b.cost) > 0 && (
          <>
            <dt>Cost</dt>
            <dd className="mono">
              {money(b.cost, currency)}
              {!b.counts_in_budget && " · not counted in budget"}
            </dd>
          </>
        )}
        <dt>Status</dt>
        <dd>
          <BookingPill status={b.status} />
        </dd>
        {safeLink && (
          <>
            <dt>Link</dt>
            <dd>
              <a href={safeLink} target="_blank" rel="noopener noreferrer">
                {b.source === "gmail" ? "Open email" : "Open link"}
              </a>
            </dd>
          </>
        )}
        {b.notes && (
          <>
            <dt>Notes</dt>
            <dd style={{ whiteSpace: "pre-wrap" }}>{b.notes}</dd>
          </>
        )}
      </dl>
      {(b.date || canEdit) && (
        <div className="row-actions">
          <AddToCalendar booking={b} trip={trip} toast={toast} />
          {canEdit && (
            <>
              <button className="btn small" onClick={onEdit}>
                Edit
              </button>
              <DeleteButton onConfirm={onDelete} />
            </>
          )}
        </div>
      )}
    </>
  );
}
