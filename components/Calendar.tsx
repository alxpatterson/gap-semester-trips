"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type RefObject } from "react";

import {
  BOOKING_TYPES,
  categoryOf,
  bookingsOn,
  mustBook,
  titleWithStatus,
  daySchedule,
  blockTime,
  timeWindow,
  mergeStays,
  runOf,
  stayLanes,
  dayStops,
  addDays,
  DOWS_LONG,
  hhmm,
  CAL_VIEWS,
  dayNum,
  DOWS,
  fmtDate,
  fmtRange,
  fromDayNum,
  inPlanRange,
  KINDS,
  money,
  MONTHS_LONG,
  nights,
  rangeMonths,
  shiftAnchor,
  shortStay,
  clockRange,
  tripsOn,
  tripEnd,
  viewDays,
  viewTitle,
  weekday,
  type CalView,
  type PlanRange,
} from "@/lib/logic";
import type { Booking, Trip } from "@/lib/types";
import { SmallIcon, StatusMark, TypeTile } from "./ui";


/**
 * Click (or tap) a day to open it hour by hour. Drag across several, or right-click one, to start
 * something on those dates. A mouse or pen drags straight away; a finger has to press and hold
 * first, because a swipe on a phone is how you scroll. Anything already on a day (a trip bar, a
 * booking) keeps its own click.
 */
function useDayPick(onOpen: (day: string) => void, onPick?: (start: string, end: string) => void) {
  const [sel, setSel] = useState<{ a: string; b: string } | null>(null);
  const st = useRef<{ id: number; a: string; touch: boolean; armed: boolean; x: number; y: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const lastType = useRef("mouse");
  const box = useRef<HTMLElement | null>(null);
  const dayAt = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-day]")?.dataset.day ?? null;
  const canPick = !!onPick;

  // Once a finger has been held, the browser must not take the gesture over as a scroll.
  useEffect(() => {
    const el = box.current;
    if (!el || !canPick) return;
    const stop = (e: TouchEvent) => st.current?.armed && e.cancelable && e.preventDefault();
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, [canPick]);

  const end = () => {
    if (st.current?.timer) clearTimeout(st.current.timer);
    st.current = null;
    setSel(null);
  };

  const bind = {
    onPointerDown: (e: RPointerEvent<HTMLElement>) => {
      lastType.current = e.pointerType;
      if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, input")) return;
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day;
      if (!a) return;
      const touch = e.pointerType === "touch";
      st.current = { id: e.pointerId, a, touch, armed: !touch && canPick, x: e.clientX, y: e.clientY };
      if (touch) {
        if (canPick)
          st.current.timer = setTimeout(() => {
            if (!st.current) return;
            st.current.armed = true;
            setSel({ a, b: a });
            try { navigator.vibrate?.(8); } catch {}
          }, 350);
      } else if (canPick) {
        setSel({ a, b: a });
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      }
    },
    onPointerMove: (e: RPointerEvent<HTMLElement>) => {
      const c = st.current;
      if (!c || e.pointerId !== c.id) return;
      if (!c.armed) {
        // A finger that moved before the hold finished is scrolling, so leave it to it.
        if (c.touch && Math.hypot(e.clientX - c.x, e.clientY - c.y) > 8) end();
        return;
      }
      const d = dayAt(e.clientX, e.clientY);
      if (d) setSel((cur) => (cur && cur.b !== d ? { a: c.a, b: d } : cur));
    },
    onPointerUp: (e: RPointerEvent<HTMLElement>) => {
      const c = st.current;
      if (!c || e.pointerId !== c.id) return;
      const a = c.a;
      // A tap, or a click that never left its day, opens the day.
      if (!c.armed) {
        end();
        if (!c.touch || Math.hypot(e.clientX - c.x, e.clientY - c.y) <= 8) onOpen(a);
        return;
      }
      const d = dayAt(e.clientX, e.clientY) || sel?.b || a;
      end();
      if (d === a && !c.touch) return onOpen(a);
      onPick?.(a <= d ? a : d, a <= d ? d : a);
    },
    onPointerCancel: end,
    onContextMenu: (e: RMouseEvent<HTMLElement>) => {
      // A held finger fires this too on Android; that gesture belongs to the drag above.
      if (!onPick || lastType.current === "touch") return;
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day;
      if (!a) return;
      e.preventDefault();
      end();
      onPick(a, a);
    },
  };
  return { sel, bind, ref: box };
}

/**
 * Hovering a day with a mouse, after a moment, zooms a card out of it with everything on that day.
 * Once one is showing, moving to the next day swaps it straight away. Touch never sees it: a tap
 * opens the day instead.
 */
function useDayPeek() {
  const [peek, setPeek] = useState<{ day: string; rect: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showing = useRef<string | null>(null);
  const hide = () => {
    clearTimeout(timer.current);
    showing.current = null;
    setPeek(null);
  };
  useEffect(() => {
    if (!peek) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [peek]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const bind = {
    onPointerOver: (e: RPointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse" || e.buttons) return;
      const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-peek]");
      const day = cell?.dataset.peek;
      if (!cell || !day || day === showing.current) return;
      clearTimeout(timer.current);
      const show = () => {
        showing.current = day;
        setPeek({ day, rect: cell.getBoundingClientRect() });
      };
      if (showing.current) show();
      else timer.current = setTimeout(show, 280);
    },
    onPointerLeave: hide,
    onPointerDownCapture: hide,
  };
  return { peek, bind };
}

/**
 * How tall the space under `inner`'s top edge is inside `box`, so the hours or weeks drawn there can be
 * sized to fill it exactly. The Calendar tab is as tall as the screen (`.wrap.fit`), so nothing scrolls.
 */
function useRoom(box: RefObject<HTMLElement | null>, inner: RefObject<HTMLElement | null>, on = true) {
  const [room, setRoom] = useState(0);
  const measure = () => {
    if (!on || !box.current || !inner.current) return;
    const b = box.current.getBoundingClientRect();
    setRoom(Math.max(0, Math.floor(b.bottom - inner.current.getBoundingClientRect().top - box.current.scrollTop) - 1));
  };
  // Every render, because a row above (a stay, a trip) can come or go; the same number again changes nothing.
  useLayoutEffect(measure);
  useEffect(() => {
    if (!on || !box.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [on]);
  return room;
}

/** Too narrow for the full week's columns, so it takes the small ones Home uses rather than scrolling sideways. */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 680px)");
    const set = () => setNarrow(mq.matches);
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);
  return narrow;
}

/** A stay's name in a narrow space: all of it if it fits, else without the "Hôtel" in front, so the part that gets cut isn't the part that matters. */
function StayName({ title }: { title: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const lbl = el.current;
    const box = lbl?.closest(".srun, .mstay");
    if (!lbl || !box) return;
    const ghost = lbl.querySelector<HTMLElement>(".ghost")!;
    const fit = () => {
      const icon = box.querySelector<SVGElement>(".bed")?.getBoundingClientRect().width ?? 0;
      const css = getComputedStyle(box);
      const room = box.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - (icon ? icon + 4 : 0);
      const tag = box.querySelector(".tag, .done")?.getBoundingClientRect().width ?? 0;
      setCut(ghost.offsetWidth > room - (tag ? tag + 4 : 0));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    ro.observe(ghost);
    return () => ro.disconnect();
  }, [title]);
  return (
    <span className="lbl" ref={el}>
      <span className="ghost" aria-hidden="true">{title}</span>
      {cut ? shortStay(title) : title}
    </span>
  );
}

const inSel = (sel: { a: string; b: string } | null, d: string) => !!sel && d >= (sel.a < sel.b ? sel.a : sel.b) && d <= (sel.a < sel.b ? sel.b : sel.a);

export function CalendarPanel({
  view,
  anchor,
  range,
  currency,
  trips,
  bookings: booked,
  loaded,
  today,
  onView,
  onAnchor,
  onTrip,
  onBooking,
  onPickDays,
  onAdd,
}: {
  view: CalView;
  anchor: string;
  range: PlanRange;
  currency: string;
  trips: Trip[];
  bookings: Booking[];
  loaded: boolean;
  today: string;
  onView: (v: CalView) => void;
  onAnchor: (d: string) => void;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
  /** Set when the person can edit: a drag over days, or a right-click on one, asks to add something on them. */
  onPickDays?: (start: string, end: string) => void;
  /** Set when the person can edit: the day view's right-click menu. */
  onAdd?: (what: "trip" | "booking", date: string, time?: string) => void;
}) {
  // Back-to-back nights at one hotel draw as one stay; the bookings list still shows each.
  const bookings = useMemo(() => mergeStays(booked), [booked]);
  const all = view === "all";
  const openDay = (d: string) => {
    onAnchor(d);
    onView("day");
  };
  const step = view === "month" || all ? "month" : view === "week" ? "week" : "day";
  return (
    <div className={`panel cal ${all ? "" : "fit"} v-${view}`}>
      <div className="monthbar">
        <h2>{all ? fmtRange(range.start, range.end) : viewTitle(view, anchor)}</h2>
        <div className="navs">
          <button className="btn" aria-label={`Previous ${step}`} disabled={all || !inPlanRange(view, shiftAnchor(view, anchor, -1), range)} onClick={() => onAnchor(shiftAnchor(view, anchor, -1))}>
            ‹
          </button>
          <button className="btn" aria-label={`Next ${step}`} disabled={all || !inPlanRange(view, shiftAnchor(view, anchor, 1), range)} onClick={() => onAnchor(shiftAnchor(view, anchor, 1))}>
            ›
          </button>
          <div className="tabs seg" role="group" aria-label="Calendar view">
            {CAL_VIEWS.map(([v, label]) => (
              <button key={v} aria-pressed={view === v} onClick={() => onView(v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {all ? (
        <div className="allview">
          {rangeMonths(range).map((m) => (
            <section key={m} className="allmonth">
              <button className="allhead" onClick={() => { onAnchor(`${m}-01` < range.start ? range.start : `${m}-01`); onView("month"); }}>
                {MONTHS_LONG[+m.slice(5) - 1]} {m.slice(0, 4)}
              </button>
              <MonthGrid month={m} trips={awayFromBase(trips)} bookings={bookings} today={today} onTrip={onTrip} onOpenDay={openDay} onPickDays={onPickDays} />
            </section>
          ))}
        </div>
      ) : view === "month" ? (
        <MonthGrid fit month={anchor.slice(0, 7)} trips={awayFromBase(trips)} bookings={bookings} today={today} onTrip={onTrip} onOpenDay={openDay} onPickDays={onPickDays} />
      ) : view === "week" ? (
        <WeekGrid anchor={anchor} trips={awayFromBase(trips)} bookings={bookings} today={today} onTrip={onTrip} onBooking={onBooking} onOpenDay={openDay} onPickDays={onPickDays} />
      ) : (
        <DayView anchor={anchor} currency={currency} trips={awayFromBase(trips)} bookings={bookings} loaded={loaded} today={today} onTrip={onTrip} onBooking={onBooking} onAdd={onAdd} />
      )}

      <div className="legend">
        <span className="k-trip"><i><SmallIcon of="trip" /></i>Trip</span>
        <span className="c-stays"><i><SmallIcon of="stay" /></i>Stay</span>
        {/* Month and All draw only trips and stays. */}
        {view === "week" && (
          <>
            <span className="c-transport"><i><SmallIcon of="flight" /></i>Transport</span>
            <span className="c-food"><i><SmallIcon of="food" /></i>Food</span>
            <span className="c-bars"><i><SmallIcon of="bar" /></i>Bar</span>
            <span className="c-events"><i><SmallIcon of="activity" /></i>Event</span>
          </>
        )}
        <span className="note">Striped = still an idea</span>
      </div>
    </div>
  );
}

/**
 * The calendar draws only the trips away from base: the base is where you are whenever nothing else
 * is, so drawing it under every day was just background. It still counts everywhere else (Schengen,
 * the trip list, the sheet feed).
 */
const awayFromBase = (trips: Trip[]) => trips.filter((t) => t.kind !== "base");

/** The card a hovered day zooms out into: where you are, then everything on it in time order. */
function DayPeek({ day, rect, trips, bookings }: { day: string; rect: DOMRect; trips: Trip[]; bookings: Booking[] }) {
  const box = useRef<HTMLDivElement>(null);
  const W = 280;
  const right = rect.right + 10 + W <= window.innerWidth - 8;
  const left = right ? rect.right + 10 : Math.max(8, rect.left - 10 - W);
  const [top, setTop] = useState(rect.top);
  // Keep the whole card on screen once its height is known.
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(rect.top, window.innerHeight - h - 8)));
  }, [rect, day]);
  const here = tripsOn(trips, day);
  const { stays } = daySchedule(bookings, day);
  const items = bookingsOn(bookings, day).filter((b) => b.type !== "stay");
  return (
    <div
      ref={box}
      className="peek"
      role="tooltip"
      style={{ left, top, width: W, transformOrigin: `${right ? "left" : "right"} ${Math.max(0, rect.top + rect.height / 2 - top)}px` }}
    >
      <div className="peek-h">
        <span>{DOWS_LONG[weekday(day)]}</span>
        <b>{fmtDate(day)}</b>
      </div>
      {here.map((t) => (
        <div key={t.id} className={`peek-trip k-trip ${t.status === "idea" ? "idea" : ""}`}>
          <span className="t">{t.title}</span>
          <span className="d">{[t.place, fmtRange(t.start_date, t.end_date)].filter(Boolean).join(" · ")}</span>
        </div>
      ))}
      {stays.length > 0 && (
        <div className="peek-stays">
          {stays.map(({ b, phase, night }) => (
            <div key={b.id} className={`peek-bk ${phase}`}>
              <TypeTile type="stay" />
              <span className="n">
                <span className="ttl">{b.title}</span>
                <span className="sub">
                  {[phase === "in" ? (b.time ? `Check in ${b.time}` : "Check in") : phase === "out" ? "Check out" : `Night ${night} of ${nights(b)}`, b.provider]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <StatusMark b={b} small />
            </div>
          ))}
        </div>
      )}
      {items.map((b) => (
        <div key={b.id} className="peek-bk">
          <TypeTile type={b.type} />
          <span className="n">
            <span className="ttl">{b.title}</span>
            <span className="sub">{[clockRange(b) || BOOKING_TYPES[b.type], b.provider].filter(Boolean).join(" · ")}</span>
          </span>
          <StatusMark b={b} small />
        </div>
      ))}
      {!here.length && !items.length && !stays.length && <p className="anone">Nothing planned yet.</p>}
      <p className="peek-hint">Click for the hour-by-hour</p>
    </div>
  );
}

const MIN_HOUR = 15; // px per hour: only a very short window goes below this, and then the timeline scrolls
// Line heights in px, matched in globals.css: a block shows only as many whole lines as its height holds.
const WEEK_TIME = 12;
const WEEK_CHECK = 11;
const WEEK_TAG = 15; // the tag, or the line it shares with the time
const DAY_TITLE = 16;
const DAY_SUB = 15;

/**
 * Day view: where you are and anything without a time across the top, then the day hour by hour,
 * each booking a block from when it starts to when it lands or ends. Right-click (or press and hold
 * on a phone) anywhere on it to add a booking at that time or a trip from that day.
 */
function DayView({
  anchor,
  currency,
  trips,
  bookings,
  loaded,
  today,
  onTrip,
  onBooking,
  onAdd,
}: {
  anchor: string;
  currency: string;
  trips: Trip[];
  bookings: Booking[];
  loaded: boolean;
  today: string;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
  onAdd?: (what: "trip" | "booking", date: string, time?: string) => void;
}) {
  const here = tripsOn(trips, anchor);
  const { stays, timed } = daySchedule(bookings, anchor);
  // The same waking hours as the week, widened by anything earlier or later, stretched to fill the screen.
  const { lo, hi } = timeWindow(timed);
  const scroller = useRef<HTMLDivElement>(null);
  const hours = useRef<HTMLDivElement>(null);
  const HOUR = Math.max(MIN_HOUR, useRoom(scroller, hours) / ((hi - lo) / 60));
  const at = (min: number) => ((Math.min(hi, Math.max(lo, min)) - lo) / 60) * HOUR;
  const [menu, setMenu] = useState<{ x: number; y: number; time?: string } | null>(null);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (anchor !== today) return;
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, [anchor, today]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && (e.target as HTMLElement).closest(".ctx-menu")) return;
      setMenu(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  /** The half hour under a point on the timeline, or none when the point is above it. */
  const timeAt = (clientY: number) => {
    const el = hours.current;
    if (!el) return undefined;
    const y = clientY - el.getBoundingClientRect().top;
    if (y < 0) return undefined;
    return hhmm(Math.min(hi - 30, lo + Math.floor(((y / HOUR) * 60) / 30) * 30));
  };
  const openMenu = (x: number, y: number) => onAdd && setMenu({ x: Math.min(x, window.innerWidth - 228), y: Math.min(y, window.innerHeight - 110), time: timeAt(y) });
  const add = (what: "trip" | "booking") => {
    const t = menu?.time;
    setMenu(null);
    onAdd?.(what, anchor, what === "booking" ? t : undefined);
  };

  const touchBind = onAdd
    ? {
        onContextMenu: (e: RMouseEvent) => {
          if ((e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          openMenu(e.clientX, e.clientY);
        },
        // iOS never fires contextmenu, so a held finger opens the same menu.
        onPointerDown: (e: RPointerEvent) => {
          if (e.pointerType !== "touch" || (e.target as HTMLElement).closest("button")) return;
          const { clientX: x, clientY: y } = e;
          hold.current = { x, y, timer: setTimeout(() => { hold.current = null; openMenu(x, y); }, 500) };
        },
        onPointerMove: (e: RPointerEvent) => {
          const h = hold.current;
          if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 8) {
            clearTimeout(h.timer);
            hold.current = null;
          }
        },
        onPointerUp: () => {
          if (hold.current) clearTimeout(hold.current.timer);
          hold.current = null;
        },
      }
    : {};
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div className={`dayv ${anchor === today ? "today" : ""}`} {...touchBind}>
      <div className="dayv-top">
        {here.length > 0 && (
          <div className="dtabs">
            {here.map((t) => (
              <button key={t.id} className={`atrip k-trip ${t.status === "idea" ? "idea" : ""}`} onClick={() => onTrip(t.id)}>
                <span className="t"><SmallIcon of="trip" />{t.start_date === anchor ? `Arrive in ${t.place || t.title}` : t.title}</span>
                <span className="d">{[t.place || KINDS[t.kind], fmtRange(t.start_date, t.end_date)].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        )}
        {loaded && !here.length && <p className="anone">At base.</p>}
        {stays.length > 0 && <div className={`dstays ${stays.length > 1 ? "many" : ""}`}>{stays.map(({ b, phase, night }) => {
          const n = nights(b);
          const when =
            phase === "in"
              ? [b.time ? `Check in ${b.time}` : "Check in", n ? `${n} night${n > 1 ? "s" : ""}` : ""]
              : phase === "out"
                ? ["Check out today"]
                : [`Night ${night} of ${n}`, `out ${fmtDate(b.end_date!)}`];
          return (
            <button key={b.id} title={titleWithStatus(b)} className={`dstay c-stays ${phase}`} onClick={() => onBooking(b.id)}>
              <TypeTile type="stay" />
              <span className="n">
                <span className="ttl">{b.title}</span>
                <span className="sub">{[...when, b.provider].filter(Boolean).join(" · ")}</span>
              </span>
              <StatusMark b={b} small />
            </button>
          );
        })}</div>}
      </div>

      <div className="hours-scroll" ref={scroller}>
        <div className="hours" ref={hours} style={{ height: at(hi) }}>
          {Array.from({ length: (hi - lo) / 60 }, (_, h) => (
            <div key={h} className="hour" style={{ top: h * HOUR, height: HOUR }}>
              <span className="hl">{h === 0 ? "" : hhmm(lo + h * 60)}</span>
            </div>
          ))}
          {anchor === today && nowMin >= lo && nowMin <= hi && <div className="now-line" style={{ top: at(nowMin) }} aria-hidden="true" />}
          <div className="blocks">
            {timed.map((blk) => {
              const { b, start, end, col, cols, fromBefore, intoAfter, guessed } = blk;
              const when = blockTime(blk);
              const height = Math.max(at(end) - at(start) - 2, DAY_TITLE + 2);
              const top = Math.min(at(start) + 1, at(hi) - height);
              const short = height - 8 < DAY_TITLE + DAY_SUB;
              const sub = [b.provider, Number(b.cost) > 0 ? money(b.cost, currency) : ""].filter(Boolean).join(" · ");
              const room = height - 8 - DAY_SUB; // less the padding and the time
              const showSub = !!sub && room >= 2 * DAY_TITLE + DAY_SUB;
              const lines = Math.max(1, Math.floor((room - (showSub ? DAY_SUB : 0)) / DAY_TITLE));
              return (
                <button
                  key={b.id}
                  className={`hblock ${cols > 1 ? "pair" : ""} c-${categoryOf(b.type)} ${guessed ? "guessed" : ""} ${short ? "short" : ""} ${fromBefore ? "cut-top" : ""} ${intoAfter ? "cut-bot" : ""}`}
                  style={{ top, height, left: `${(col / cols) * 100}%`, width: `calc(${100 / cols}% - 4px)`, "--lines": lines } as CSSProperties}
                  onClick={() => onBooking(b.id)}
                  title={[`${titleWithStatus(b)} · ${when}${guessed ? " (no time set)" : ""}`, sub].filter(Boolean).join(" · ")}
                >
                  <span className="ttl">
                    <SmallIcon of={b.type} />
                    {b.title}
                    {short && <span className="tm">, {when}</span>}
                  </span>
                  {short ? (
                    <StatusMark b={b} small />
                  ) : (
                    <span className="tmrow">
                      <span className="tm">{when}</span>
                      <StatusMark b={b} small />
                    </span>
                  )}
                  {!short && showSub && <span className="sub">{sub}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {onAdd && (
        <p className="dayv-hint">
          <span className="mouse">Right-click a time to add something.</span>
          <span className="finger">Press and hold a time to add something.</span>
        </p>
      )}

      {menu && (
        <div className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button role="menuitem" onClick={() => add("booking")}>
            Add a booking{menu.time ? ` at ${menu.time}` : ""}
          </button>
          <button role="menuitem" onClick={() => add("trip")}>
            Add a trip from {fmtDate(anchor)}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Week: seven columns side by side. Trips stand on the dates as folder tabs, each running across the
 * days it covers; under the dates come the stays, then each day's bookings by the hour.
 */
function WeekGrid({
  anchor,
  trips,
  bookings,
  today,
  onTrip,
  onBooking,
  onOpenDay,
  onPickDays,
  mini = false,
}: {
  anchor: string;
  trips: Trip[];
  bookings: Booking[];
  today: string;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
  onOpenDay: (day: string) => void;
  onPickDays?: (start: string, end: string) => void;
  /** The small copy on Home, at a set height; the Calendar tab's fills the screen. */
  mini?: boolean;
}) {
  const narrow = useNarrow();
  const small = mini || narrow;
  const pick = useDayPick(onOpenDay, onPickDays);
  const peek = useDayPeek();
  const days = viewDays("week", anchor);
  const scroller = useRef<HTMLDivElement>(null);
  // Where you are, one line a day: trips that share a day split it side by side, in the order you're in them.
  const stopsOn = (d: string) => dayStops(trips, d).flat();
  const stops = [addDays(days[0], -1), ...days, addDays(days[6], 1)].map(stopsOn);
  const sched = days.map((d) => daySchedule(bookings, d));
  const sleep = sched.map((x) => x.stays);
  const stopIds = stops.slice(1, 8).map((x) => x.map((t) => t.id));
  // Stays that overlap (a weekend hotel while the flat is still yours) get a line each; back-to-back ones share one.
  const laneOf = stayLanes(sleep.flat().map(({ b }) => b));
  const lanes = Array.from({ length: Math.max(0, ...laneOf.values()) + 1 }, (_, l) => sleep.map((x) => x.filter(({ b }) => laneOf.get(b.id) === l)));
  // Each day is a timeline, like Google Calendar's week: a booking sits at its hour. Untimed ones go in an all-day row.
  const { lo, hi } = timeWindow(sched.flatMap((x) => x.timed));
  const times = useRef<HTMLDivElement>(null);
  const room = useRoom(scroller, times, !mini);
  const PX = mini ? 26 : Math.max(MIN_HOUR, room / ((hi - lo) / 60)); // per hour
  const at = (min: number) => ((Math.min(hi, Math.max(lo, min)) - lo) / 60) * PX;
  const hourMarks = Array.from({ length: (hi - lo) / 60 }, (_, i) => lo + i * 60);
  const gutter = (key: string, cls = "") => <div key={key} className={`wgut ${cls}`} aria-hidden="true" />;

  return (
    <div className="scroller" ref={scroller}>
      <div className={`wgrid ${small ? "mini" : ""}`} ref={pick.ref as React.RefObject<HTMLDivElement>} {...pick.bind} {...peek.bind}>
        {/* Where you are: folder tabs standing on the dates, so a place never looks like the stay under them. */}
        {stops.some((x) => x.length) && gutter("g-p", "place")}
        {stops.some((x) => x.length) &&
          days.map((d, col) => (
            <div key={`p-${d}`} data-day={d} className={`wplace ${d === today ? "today" : ""} ${inSel(pick.sel, d) ? "sel" : ""}`}>
              {stops[col + 1].map((t) => {
                const first = !stops[col].includes(t);
                const last = !stops[col + 2].includes(t);
                const opens = first || col === 0;
                return (
                  <button
                    key={t.id}
                    className={`bar k-trip ${t.status === "idea" ? "idea" : ""} ${first ? "s" : ""} ${last || col === 6 ? "e" : ""} ${opens ? "" : "cont"}`}
                    style={opens ? ({ "--run": runOf(stopIds, t.id, col).days * stops[col + 1].length } as CSSProperties) : undefined}
                    title={`${t.title} · ${fmtRange(t.start_date, t.end_date)}`}
                    onClick={() => onTrip(t.id)}
                  >
                    {/* Repeated per column so a scrolled phone still names the tab; once the whole week fits, one name runs along it. */}
                    <span className="lbl">{(!narrow || runOf(stopIds, t.id, col).days >= 2) && <SmallIcon of="trip" />}{t.title}</span>
                  </button>
                );
              })}
            </div>
          ))}
        {gutter("g-h", "head")}
        {days.map((d) => (
          <div key={`h-${d}`} data-day={d} data-peek={d} className={`wdow ${d === today ? "today" : ""} ${inSel(pick.sel, d) ? "sel" : ""}`}>
            <span>{DOWS[weekday(d)]}</span>
            <b>{+d.slice(8)}</b>
          </div>
        ))}
        {/* Where you sleep: one line at the top of every day. A changeover day splits it, the stay you leave on the left. */}
        {sleep.some((x) => x.length) && gutter("g-s")}
        {sleep.some((x) => x.length) &&
          days.map((d, col) => (
            <div key={`s-${d}`} data-day={d} data-peek={d} className={`wstay ${d === today ? "today" : ""} ${inSel(pick.sel, d) ? "sel" : ""}`}>
              {lanes.map((lane, l) => {
                const ids = lane.map((x) => x.map(({ b }) => b.id));
                return (
                  <div key={l} className="slane">
                    {lane[col].map(({ b, phase }) => {
                      const out = phase === "out";
                      const first = phase === "in" || (out && b.date === d);
                      return (
                        <button
                          key={b.id}
                          className={`bar sbar c-stays ${first ? "s" : ""} ${out || col === 6 ? "e" : ""}`}
                          title={`${titleWithStatus(b)} · ${fmtRange(b.date, b.end_date)}`}
                          aria-label={titleWithStatus(b)}
                          onClick={() => onBooking(b.id)}
                        />
                      );
                    })}
                    {/* The name, in the middle of the days it covers rather than on the first; clicks go through to the bar. */}
                    {lane[col].map(({ b }, i) => {
                      const { opens, days: n } = runOf(ids, b.id, col);
                      if (!opens) return null;
                      const cell = 100 / lane[col].length;
                      return (
                        <span key={`n-${b.id}`} className={`srun ${n < 1.6 ? "tight" : ""}`} style={{ left: `${i * cell}%`, width: `${n * 100}%` }} aria-hidden="true">
                          <span className="slbl">
                            <SmallIcon of="stay" />
                            <StayName title={b.title} />
                            {(b.status === "booked" ? n >= 1 : n >= (narrow ? 2.5 : 1)) && <StatusMark b={b} small />}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ))}
        <div ref={times} className="wgut wtimes" style={{ height: at(hi) }} aria-hidden="true">
          {hourMarks.map((m) => (
            <span key={m} style={{ top: at(m) }}>
              {m === lo ? "" : clockRange({ time: hhmm(m), arrive_time: "" })}
            </span>
          ))}
        </div>
        {days.map((d, col) => (
          <div
            key={d}
            data-day={d}
            data-peek={d}
            className={`wcell ${d === today ? "today" : ""} ${inSel(pick.sel, d) ? "sel" : ""}`}
            style={{ height: at(hi), backgroundSize: `100% ${PX}px` }}
          >
            {sched[col].timed.map((blk) => {
              const { b, start, end, col: c, cols, guessed } = blk;
              const line = small ? 13 : 14; // the title's line height, set here so only whole lines ever show
              const h = Math.max(at(end) - at(start), line + 3);
              const top = Math.min(at(start), at(hi) - h); // something just before midnight stays inside the grid
              const when = blockTime(blk);
              // Home's columns on a phone are too narrow for a start and an end.
              const starts = blk.fromBefore ? when : (guessed ? "≈ " : "") + clockRange({ time: hhmm(start), arrive_time: "" });
              const room = h - 6; // less the gap below the block and its padding
              const due = mustBook(b);
              const short = room < line + (due && !narrow ? WEEK_TAG : WEEK_TIME);
              // The tag shares the time's line where the column is wide enough. On a phone, or beside another
              // booking, it takes a line of its own if there's one to spare; if not, it takes the time's,
              // since where the block stands says the time already. Side by side on a phone, or three
              // abreast, there's no width for one at all.
              const own = due && (narrow ? cols === 1 : cols === 2) && !short;
              const fits = own && room >= line + WEEK_TIME + WEEK_TAG;
              const swap = own && !fits && room >= line + WEEK_TAG;
              const beside = due && !narrow && cols === 1;
              const showTime = !!when && !short && !swap;
              const under = short ? 0 : beside ? WEEK_TAG : (showTime ? WEEK_TIME : 0) + (fits || swap ? WEEK_TAG : 0);
              // A check is small enough to follow the time, but on a phone it goes under it when there's room.
              const booked = b.status === "booked";
              const checkUnder = booked && narrow && !short && room >= line + WEEK_TIME + WEEK_CHECK;
              const lines = Math.max(1, Math.floor((room - under - (checkUnder ? WEEK_CHECK : 0)) / line));
              const tag = <StatusMark b={b} small />;
              return (
                <button
                  key={b.id}
                  className={`wbk tblk ${cols > 1 ? "pair" : ""} c-${categoryOf(b.type)} ${guessed ? "guessed" : ""} ${short ? "short" : ""}`}
                  style={{ top, height: h - 2, left: `calc(${(c / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)`, "--line-h": `${line}px`, "--lines": lines } as CSSProperties}
                  title={`${titleWithStatus(b)} · ${when}${guessed ? " (no time set)" : ""}`}
                  onClick={() => onBooking(b.id)}
                >
                  <span className="n">
                    {/* In a phone's column the name comes first; the colour says the category already. */}
                    {(!narrow || lines >= 4) && <SmallIcon of={b.type} />}
                    {b.title}
                    {short && when && <span className="tm">, {when}</span>}
                  </span>
                  {!short && (
                    <span className="tmrow">
                      {showTime && (
                        <span className="tm">
                          <span className="tm-all">{when}</span>
                          <span className="tm-start">{starts}</span>
                        </span>
                      )}
                      {(beside || (booked && !checkUnder)) && tag}
                    </span>
                  )}
                  {(fits || swap || checkUnder || (short && (beside || booked))) && tag}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {peek.peek && <DayPeek key={peek.peek.day} {...peek.peek} trips={trips} bookings={bookings} />}
    </div>
  );
}

/**
 * Home's calendar: the week around the calendar's own anchor, smaller, so paging it here moves the
 * Calendar tab too. A day opens hour by hour on the Calendar tab; the title opens the full week.
 */
export function HomeWeek({
  anchor,
  range,
  trips,
  bookings: booked,
  today,
  onAnchor,
  onOpenDay,
  onOpenWeek,
  onTrip,
  onBooking,
  onPickDays,
}: {
  anchor: string;
  range: PlanRange;
  trips: Trip[];
  bookings: Booking[];
  today: string;
  onAnchor: (d: string) => void;
  onOpenDay: (d: string) => void;
  onOpenWeek: () => void;
  onTrip: (id: string) => void;
  onBooking: (id: string) => void;
  onPickDays?: (start: string, end: string) => void;
}) {
  // Back-to-back nights at one hotel draw as one stay; the bookings list still shows each.
  const bookings = useMemo(() => mergeStays(booked), [booked]);
  const prev = shiftAnchor("week", anchor, -1);
  const next = shiftAnchor("week", anchor, 1);
  const thisWeek = viewDays("week", anchor).includes(today);
  const canToday = !thisWeek && today >= range.start && today <= range.end;
  return (
    <div className="panel home-week">
      <div className="monthbar">
        <h2>{viewTitle("week", anchor)}</h2>
        <div className="navs">
          {canToday && (
            <button className="btn" onClick={() => onAnchor(today)}>
              Today
            </button>
          )}
          <button className="btn" aria-label="Previous week" disabled={!inPlanRange("week", prev, range)} onClick={() => onAnchor(prev)}>
            ‹
          </button>
          <button className="btn" aria-label="Next week" disabled={!inPlanRange("week", next, range)} onClick={() => onAnchor(next)}>
            ›
          </button>
          <button className="btn" onClick={onOpenWeek}>
            Calendar
          </button>
        </div>
      </div>
      <WeekGrid mini anchor={anchor} trips={awayFromBase(trips)} bookings={bookings} today={today} onTrip={onTrip} onBooking={onBooking} onOpenDay={onOpenDay} onPickDays={onPickDays} />
    </div>
  );
}

function MonthGrid({
  month,
  trips,
  bookings,
  today,
  onTrip,
  onOpenDay,
  onPickDays,
  fit = false,
}: {
  month: string;
  trips: Trip[];
  bookings: Booking[];
  today: string;
  onTrip: (id: string) => void;
  onOpenDay: (day: string) => void;
  onPickDays?: (start: string, end: string) => void;
  /** Fill the screen rather than taking a set height a week. */
  fit?: boolean;
}) {
  const pick = useDayPick(onOpenDay, onPickDays);
  const peek = useDayPeek();
  const [y, m] = month.split("-").map(Number);
  const first = dayNum(`${month}-01`);
  const weekdayOfFirst = (new Date(first * 864e5).getUTCDay() + 6) % 7; // Monday = 0
  const start = first - weekdayOfFirst;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Math.ceil((weekdayOfFirst + daysInMonth) / 7) * 7;
  const box = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const firstCell = useRef<HTMLDivElement>(null);
  const weekH = Math.max(60, useRoom(box, firstCell, fit) / (cells / 7));
  /** How many trip bars a day has room for, under its number and any stay; the rest are counted in "+n more". */
  const barsIn = (n: number, stay: boolean) => {
    if (!fit) return Math.min(n, 3);
    const bar = narrow ? 19 : 22;
    const room = weekH - (narrow ? 25 : 28) - (stay ? 19 : 0);
    if (n * bar <= room + 3) return n;
    return Math.max(0, Math.floor((room - 15) / bar));
  };

  return (
    <div className="scroller" ref={box}>
      <div className="grid" style={fit ? { gridTemplateRows: `auto repeat(${cells / 7}, ${weekH}px)` } : undefined} ref={pick.ref as React.RefObject<HTMLDivElement>} {...pick.bind} {...peek.bind}>
        {DOWS.map((d) => (
          <div key={d} className="dow">
            {d}
          </div>
        ))}
        {Array.from({ length: cells }, (_, i) => {
          const n = start + i;
          const ds = fromDayNum(n);
          const col = i % 7;
          const here = tripsOn(trips, ds).map((t) => ({ t, a: dayNum(t.start_date!), b: dayNum(tripEnd(t)!) }));
          const beds = bookings
            .filter((b) => b.type === "stay" && b.date && b.date <= ds && (b.end_date && b.end_date > b.date ? ds < b.end_date : ds === b.date))
            .slice(0, 1);
          const shown = barsIn(here.length, beds.length > 0);
          return (
            <div key={ds} ref={i === 0 ? firstCell : undefined} data-day={ds} data-peek={ds} className={`cell ${ds.slice(0, 7) !== month ? "out" : ""} ${ds === today ? "today" : ""} ${inSel(pick.sel, ds) ? "sel" : ""}`}>
              <span className="dnum">{+ds.slice(8)}</span>
              {/* The night's bed, under the date: a stay you check in to, or are still in, that day. */}
              {beds.map((b) => (
                <span key={b.id} className="mstay" title={b.title}>
                  <SmallIcon of="stay" />
                  <StayName title={b.title} />
                </span>
              ))}
              {here.slice(0, shown).map(({ t, a, b }) => {
                const showLabel = n === a || col === 0 || ds.endsWith("-01");
                return (
                  <button
                    key={t.id}
                    className={`bar k-trip ${t.status === "idea" ? "idea" : ""} ${n === a ? "s" : ""} ${n === b || col === 6 ? "e" : ""}`}
                    title={`${t.title} · ${fmtRange(t.start_date, t.end_date)}`}
                    onClick={() => onTrip(t.id)}
                  >
                    {showLabel && !narrow && <SmallIcon of="trip" />}
                    {showLabel ? t.title : " "}
                  </button>
                );
              })}
              {here.length > shown && <span className="more">{shown ? `+${here.length - shown} more` : `${here.length} trip${here.length > 1 ? "s" : ""}`}</span>}
            </div>
          );
        })}
      </div>
      {peek.peek && <DayPeek key={peek.peek.day} {...peek.peek} trips={trips} bookings={bookings} />}
    </div>
  );
}

export function TripRail({
  trips,
  bookings,
  loaded,
  today,
  onTrip,
  sharedIn,
}: {
  trips: Trip[];
  bookings: Booking[];
  loaded: boolean;
  today: string;
  onTrip: (id: string) => void;
  /** Trips from a shared (group) plan, by id → that plan's name, labelled so they read as shared. */
  sharedIn?: Record<string, string>;
}) {
  const list = [...trips].sort((a, b) => (a.start_date || "9").localeCompare(b.start_date || "9"));
  return (
    <aside className="panel rail">
      <h3>All trips</h3>
      <ul className="trip-list">
        {!loaded && <li className="empty">Loading your trips…</li>}
        {loaded && list.length === 0 && (
          <li className="empty">
            <strong>No trips yet.</strong> Add your base and weekend trips with <strong>+ Trip</strong>.
          </li>
        )}
        {list.map((t) => {
          const n = bookings.filter((b) => b.trip_id === t.id).length;
          const past = !!tripEnd(t) && tripEnd(t)! < today;
          return (
            <li key={t.id}>
              <button className={`trip-item k-trip ${past ? "past" : ""}`} onClick={() => onTrip(t.id)}>
                <span className="sw" />
                <span className="t">{t.title}</span>
                <span className={`pill ${t.status}`}>{t.status}</span>
                <span className="d">
                  {sharedIn?.[t.id] && "Shared · "}
                  {t.start_date ? fmtRange(t.start_date, t.end_date) : "No dates yet"}
                  {n > 0 && ` · ${n} booking${n > 1 ? "s" : ""}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
