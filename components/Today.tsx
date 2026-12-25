"use client";

import { useEffect, useState } from "react";
import { clockRange, dayStops, fmtDate, DOWS_LONG, weekday } from "@/lib/logic";
import { countdown, dayLabel, directionsUrl, nowOf, todayPlan, whereTo, type TodayItem } from "@/lib/today";
import type { Booking, Trip } from "@/lib/types";
import { CopyCode, Skeleton, StatusMark, TypeTile } from "./ui";

const capital = (s: string) => s.replace(/^c(?=heck )/, "C");

/** The phone's clock, kept current: this tab is left open, and the phone sleeps, for hours. */
function useNow() {
  const [now, setNow] = useState(() => nowOf());
  useEffect(() => {
    const tick = () =>
      setNow((was) => {
        const is = nowOf();
        return is.day === was.day && is.min === was.min ? was : is;
      });
    const timer = setInterval(tick, 10_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

/**
 * What you need while out: the next booking with its address, code and directions, then the rest of
 * today, tonight's bed and tomorrow. Everything but the map itself comes from the saved copy, so
 * it all reads without signal.
 */
export default function Today({
  trips,
  bookings,
  loaded,
  canEdit,
  onBooking,
  toast,
}: {
  trips: Trip[];
  bookings: Booking[];
  loaded: boolean;
  canEdit: boolean;
  onBooking: (id: string) => void;
  toast: (m: string) => void;
}) {
  const now = useNow();
  const { next, later, tonight, tomorrow } = todayPlan(bookings, now);
  const here = dayStops(trips.filter((t) => t.status !== "idea"), now.day).flat();
  const card = (b: Booking, when: string[], lead = false) => (
    <Card key={b.id} b={b} trip={trips.find((t) => t.id === b.trip_id)} when={when} lead={lead} canEdit={canEdit} onOpen={() => onBooking(b.id)} toast={toast} />
  );
  const timeOf = (b: Booking) => {
    const t = clockRange(b);
    return b.type === "stay" ? (t ? `check in from ${t}` : "check in") : t;
  };

  return (
    <div className="td">
      <header className="td-head">
        <h2>
          {DOWS_LONG[weekday(now.day)]}, {fmtDate(now.day)}
        </h2>
        {here.length > 0 && <p>{here.map((t) => t.title).join(", ")}</p>}
      </header>

      {!loaded ? (
        <Skeleton rows={3} tile />
      ) : (
        <>
          <section className="td-sec">
            <h3>Next</h3>
            {next ? card(next.b, [[dayLabel(next.day, now.day), timeOf(next.b)].filter(Boolean).join(", "), countdown(next, now)], true) : <p className="empty">Nothing coming up.</p>}
          </section>
          {later.length > 0 && <Rows title="Also today" items={later} trips={trips} timeOf={timeOf} onBooking={onBooking} />}
          {tonight.length > 0 && (
            <section className="td-sec">
              <h3>Tonight&apos;s stay</h3>
              {tonight.map((b) => card(b, [b.date === now.day ? timeOf(b) : "", b.end_date ? `Check out ${dayLabel(b.end_date, now.day).replace(/^T/, "t")}` : ""]))}
            </section>
          )}
          {tomorrow.length > 0 && <Rows title="Tomorrow" items={tomorrow} trips={trips} timeOf={timeOf} onBooking={onBooking} />}
        </>
      )}
    </div>
  );
}

function Card({
  b,
  trip,
  when,
  lead,
  canEdit,
  onOpen,
  toast,
}: {
  b: Booking;
  trip?: Trip;
  when: string[];
  lead: boolean;
  canEdit: boolean;
  onOpen: () => void;
  toast: (m: string) => void;
}) {
  const where = whereTo(b, trip);
  return (
    <div className={`td-card ${lead ? "next" : ""}`}>
      <button className="td-open" onClick={onOpen}>
        <TypeTile type={b.type} />
        <span className="n">
          <span className="ttl">{b.title}</span>
          <span className="td-when">
            {when.filter(Boolean).map(capital).map((w, i) => (i ? <span key={w}>{w}</span> : <b key={w}>{w}</b>))}
          </span>
        </span>
        <StatusMark b={b} />
      </button>
      {(where?.address || b.confirmation) && (
        <dl className="td-facts">
          {where?.address && (
            <>
              <dt>{b.arrive_time || b.title.includes("→") ? "From" : "Address"}</dt>
              <dd>{where.address}</dd>
            </>
          )}
          {b.confirmation && (
            <>
              <dt>Code</dt>
              <dd>
                <CopyCode code={b.confirmation} toast={toast} />
              </dd>
            </>
          )}
        </dl>
      )}
      {lead && b.notes && <p className="td-notes">{b.notes}</p>}
      {where ? (
        <a className={`btn td-go ${lead ? "primary" : ""}`} href={directionsUrl(where.query)} target="_blank" rel="noopener noreferrer">
          Directions
        </a>
      ) : (
        b.type === "stay" && canEdit && <p className="fine">Add the street address to its notes to get directions.</p>
      )}
    </div>
  );
}

function Rows({
  title,
  items,
  trips,
  timeOf,
  onBooking,
}: {
  title: string;
  items: TodayItem[];
  trips: Trip[];
  timeOf: (b: Booking) => string;
  onBooking: (id: string) => void;
}) {
  return (
    <section className="td-sec">
      <h3>{title}</h3>
      <div className="trip-bk">
        {items.map(({ b, checkOut }) => {
          const when = checkOut ? "Check out" : capital(timeOf(b));
          const address = whereTo(b, trips.find((t) => t.id === b.trip_id))?.address;
          return (
            <button key={b.id} onClick={() => onBooking(b.id)}>
              <TypeTile type={b.type} />
              <span className="n">
                <span className="ttl">{b.title}</span>
                {when && <span className="sub">{when}</span>}
                {address && <span className="sub">{address}</span>}
              </span>
              <StatusMark b={b} />
            </button>
          );
        })}
      </div>
    </section>
  );
}
