"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { COUNTRIES, MAP_HEIGHT, MAP_WIDTH, projectLonLat, type Country } from "@/lib/countries";
import { COUNTRY_PATHS } from "@/lib/world-map";
import type { CountryVisit } from "@/lib/places";

/**
 * The world, drawn once and then panned and zoomed by moving its viewBox around. Everything in
 * here is geometry and gestures; which countries count as visited is worked out in lib/places.ts.
 *
 * This file pulls in the outlines, which are the better part of 64KB, so MapTab loads it on
 * demand rather than it riding along on the way to the calendar.
 *
 * On how fast it feels: the drawing itself runs at 60fps in a production build even on a
 * throttled phone, so nothing here tries to dodge React. What makes a map feel slow is the input
 * mapping — a wheel notch that barely zooms, a drag that stops dead, a button that teleports —
 * so that is what the wheel normalising, the flick, the zoom glide and the tweens below are for.
 */

/** How far in the map goes: the whole world across, down to a country or two. */
const MAX_ZOOM = 14;
/** Smaller than this on the map and a country gets a dot, because its outline can't be tapped. */
const DOT_BELOW = 650;
/** Where the map opens: western Europe out to Istanbul, with the Alps in the middle. */
const EUROPE = { west: -12, east: 42, north: 62, south: 33 };
/** How many square pixels a country has to cover before its name is even considered. */
const LABEL_ABOVE_PX = 600;
/** A country with a trip on it earns its name sooner — that's what the map is for. */
const LABEL_VISITED_ABOVE_PX = 150;
/** Breathing room around a label, as a fraction of its size, so two never read as one word. */
const LABEL_GAP = 1.14;
/** The strip along the bottom the Europe / My trips / World buttons sit in, in CSS pixels. */
const TOOLBAR_PX = 50;
/** Labels drawn at once. A cap keeps a wide zoom from putting a hundred names on screen. */
const MAX_LABELS = 70;
/** Hanken Grotesk bold, as a fraction of the font size — close enough to reserve space with. */
const CHAR_WIDTH = 0.56;
/** A tap that travelled further than this was a drag, and must not open the country under it. */
const TAP_SLOP = 8;

// ---------- Feel ----------
/**
 * A wheel event's deltaY is in whatever unit the browser fancies: pixels in Chrome, lines in
 * Firefox, pages rarely. Reading it raw meant a Firefox notch zoomed half a percent.
 */
const WHEEL_UNIT = [1, 16, 400];
/** Zoom per pixel of wheel. A 100px mouse notch comes out at about 35%. */
const WHEEL_ZOOM = 0.003;
/** A trackpad pinch arrives as a wheel event with ctrl held and very small deltas. */
const PINCH_BOOST = 4;
/** No single event may zoom more than this, so a flung wheel can't jump the map. */
const WHEEL_MAX_PX = 200;
/** Below this speed a lifted finger isn't a flick, it's a stop. Pixels per millisecond. */
const FLICK_MIN = 0.25;
/** How quickly a flick runs out: the time constant of the decay, in milliseconds. */
const FLICK_DECAY = 170;
/**
 * Zooming glides rather than steps. Each wheel notch, button press or double tap moves a target,
 * and the map eases toward it every frame, so a run of notches reads as one continuous zoom
 * instead of a staircase of jumps. This is the time constant of that easing, in milliseconds:
 * short enough that a trackpad pinch still feels attached to the fingers.
 */
const GLIDE_MS = 95;
/** How long a tween to somewhere else on the map takes. */
const TWEEN_MS = 420;
/** Two taps closer together than this, and nearer than DOUBLE_SLOP, mean zoom in. */
const DOUBLE_MS = 320;
const DOUBLE_SLOP = 28;
/** The country card floats beside what it describes; below this the panel is too narrow for
 *  that to be anything but in the way, so it sits along the bottom instead. */
const POP_WIDTH = 300;
const POP_DOCK_BELOW = 470;

export type WorldMapProps = {
  visits: CountryVisit[];
  selected: string | null;
  onPick: (code: string) => void;
  /** Bump the count to fly to a country — what the list below the map does when you pick one. */
  focus?: { code: string; n: number };
  /** The country card, placed over the map next to whatever it describes. */
  popup?: ReactNode;
};

type View = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c] as const));
const zoomedWidth = (w: number) => Math.min(Math.max(w, MAP_WIDTH / MAX_ZOOM), MAP_WIDTH);

/**
 * Keep the view inside the world, no wider than it and no closer than MAX_ZOOM, at the shape of
 * the panel it's drawn in. A tall panel showing the whole world ends up taller than the world,
 * which is fine: it sits in the middle with sea above and below, the way an atlas page does.
 */
function clampView(view: View, aspect: number): View {
  const w = zoomedWidth(view.w);
  const h = w / aspect;
  const place = (v: number, size: number, max: number) => (size >= max ? (max - size) / 2 : Math.min(Math.max(v, 0), max - size));
  return { x: place(view.x, w, MAP_WIDTH), y: place(view.y, h, MAP_HEIGHT), w, h };
}

/** The view that holds a box of the world, grown to the shape of the panel it's drawn in. */
function fitBox(box: View, aspect: number): View {
  const w = Math.max(box.w, box.h * aspect);
  return clampView({ x: box.x + box.w / 2 - w / 2, y: box.y + box.h / 2 - w / aspect / 2, w, h: w / aspect }, aspect);
}

function fitRegion(region: typeof EUROPE, aspect: number): View {
  const a = projectLonLat(region.west, region.north);
  const b = projectLonLat(region.east, region.south);
  return fitBox({ x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, aspect);
}

/** Everywhere there's a trip, with room around it. Falls back to Europe when there's nothing yet. */
function fitVisits(visits: CountryVisit[], aspect: number): View {
  const points = visits.map((v) => BY_CODE.get(v.code)).filter((c) => !!c);
  if (!points.length) return fitRegion(EUROPE, aspect);
  const pad = MAP_WIDTH / 22;
  const xs = points.map((c) => c.x);
  const ys = points.map((c) => c.y);
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return fitBox({ x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y }, aspect);
}

/** A country filling a comfortable part of the screen, for flying to one from the list. */
function fitCountry(c: Country, aspect: number): View {
  const w = zoomedWidth(Math.max(Math.sqrt(Math.max(c.area, 60)) * 7, MAP_WIDTH / 11));
  return clampView({ x: c.x - w / 2, y: c.y - w / aspect / 2, w, h: w / aspect }, aspect);
}

/**
 * A step along the way from one view to another. The width moves geometrically and the middle
 * linearly, which is what keeps a long zoom feeling like one even movement rather than a rush
 * at one end — the usual trick for animating a map.
 */
function tween(a: View, b: View, t: number, aspect: number): View {
  const w = a.w * Math.pow(b.w / a.w, t);
  const cx = a.x + a.w / 2 + (b.x + b.w / 2 - (a.x + a.w / 2)) * t;
  const cy = a.y + a.h / 2 + (b.y + b.h / 2 - (a.y + a.h / 2)) * t;
  return clampView({ x: cx - w / 2, y: cy - w / aspect / 2, w, h: w / aspect }, aspect);
}

export default function WorldMap({ visits, selected, onPick, focus, popup }: WorldMapProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>(() => fitRegion(EUROPE, 3 / 2));
  // Until someone drags or zooms, the view keeps re-fitting as the panel settles into its size.
  const touched = useRef(false);

  const aspect = size.w && size.h ? size.w / size.h : 3 / 2;
  // Gestures run from callbacks that outlive the render they were made in, so they read the shape
  // of the panel, and where the map is, from here rather than closing over them.
  const aspectRef = useRef(aspect);
  aspectRef.current = aspect;
  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ w: width, h: height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!touched.current && size.w > 0) setView(fitRegion(EUROPE, size.w / size.h));
  }, [size]);

  // Anything still moving the map: a flick running out, or a tween on its way somewhere.
  const motion = useRef<number | null>(null);
  /**
   * A zoom in progress: the width it is heading for, and the point of the world that stays put
   * under the cursor (or the middle of the map) while it gets there.
   */
  const glide = useRef<{ w: number; anchor: Point; f: Point } | null>(null);
  const stop = useCallback(() => {
    if (motion.current !== null) cancelAnimationFrame(motion.current);
    motion.current = null;
    glide.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  /**
   * Every move goes through here, and always as "from where we are, go there". Two wheel notches
   * in one frame then compound properly instead of the second undoing the first.
   */
  const move = useCallback((next: View | ((from: View) => View)) => {
    touched.current = true;
    setView((from) => clampView(typeof next === "function" ? next(from) : next, aspectRef.current));
  }, []);

  /** Go somewhere else on the map over time rather than cutting to it. */
  const flyTo = useCallback(
    (to: View, ms = TWEEN_MS) => {
      stop();
      touched.current = true;
      const from = viewRef.current;
      const start = performance.now();
      const step = () => {
        const p = Math.min(1, (performance.now() - start) / ms);
        // Ease out: quick off the mark, settling rather than stopping.
        setView(tween(from, to, 1 - Math.pow(1 - p, 3), aspectRef.current));
        motion.current = p < 1 ? requestAnimationFrame(step) : null;
      };
      motion.current = requestAnimationFrame(step);
    },
    [stop],
  );

  // Flying to a country the list picked. The count, not the code, is what re-triggers it, so
  // picking the same country twice still brings the map back to it.
  const flownTo = useRef(-1);
  useEffect(() => {
    if (!focus || !size.w || focus.n === flownTo.current) return;
    flownTo.current = focus.n;
    const c = BY_CODE.get(focus.code);
    if (c) flyTo(fitCountry(c, size.w / size.h));
  }, [focus, size, flyTo]);

  /**
   * Zoom about a point on screen, the anchor staying under it. The factor is applied to where the
   * zoom is heading rather than to where the map is right now, so notches arriving faster than
   * the map can follow add up instead of being lost, and the map then eases there continuously.
   */
  const zoomAt = useCallback(
    (factor: number, client: Point) => {
      const el = boxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const f = { x: (client.x - rect.left) / rect.width, y: (client.y - rect.top) / rect.height };
      const from = viewRef.current;
      const running = glide.current;
      // A flick or a tween still under way gives up to the zoom; a zoom already gliding keeps going.
      if (!running) stop();
      touched.current = true;
      // Whatever is under the pointer now is what stays under it. Taking it from the map as drawn
      // (not from the target) means moving the pointer mid-glide never makes the map jump.
      const anchor = { x: from.x + f.x * from.w, y: from.y + f.y * from.h };
      glide.current = { w: zoomedWidth((running?.w ?? from.w) * factor), anchor, f };
      if (running) return;

      let previous = performance.now();
      const step = () => {
        const g = glide.current;
        if (!g) return;
        const now = performance.now();
        const dt = Math.min(now - previous, 48);
        previous = now;
        const v = viewRef.current;
        // Ease the width geometrically, so zooming in and out feel the same speed.
        const left = Math.log(g.w / v.w);
        const done = Math.abs(left) < 0.002;
        const w = done ? g.w : v.w * Math.exp(left * (1 - Math.exp(-dt / GLIDE_MS)));
        const h = w / aspectRef.current;
        const next = clampView({ x: g.anchor.x - g.f.x * w, y: g.anchor.y - g.f.y * h, w, h }, aspectRef.current);
        viewRef.current = next;
        setView(next);
        if (done) {
          glide.current = null;
          motion.current = null;
        } else motion.current = requestAnimationFrame(step);
      };
      motion.current = requestAnimationFrame(step);
    },
    [stop],
  );

  // ---------- Pan, pinch and flick ----------
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<{ dist: number; mid: Point } | null>(null);
  // How far the fingers travelled, so a drag that ends on a country doesn't count as tapping it.
  const travelled = useRef(0);
  // The last moments of a drag, which is all a flick needs to know how fast it was going.
  const trail = useRef<{ t: number; x: number; y: number }[]>([]);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);

  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    stop();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // Capture keeps a drag alive when the finger leaves the map, but it throws for a pointer the
    // browser isn't tracking, and losing the rest of this handler would kill the gesture.
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {}
    travelled.current = 0;
    trail.current = [{ t: performance.now(), x: e.clientX, y: e.clientY }];
    pinch.current = pointers.current.size === 2 ? spread() : null;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const was = pointers.current.get(e.pointerId);
    if (!was || !boxRef.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    travelled.current += Math.hypot(e.clientX - was.x, e.clientY - was.y);
    const rect = boxRef.current.getBoundingClientRect();

    if (pointers.current.size === 1) {
      trail.current.push({ t: performance.now(), x: e.clientX, y: e.clientY });
      if (trail.current.length > 6) trail.current.shift();
      const dx = (e.clientX - was.x) / rect.width;
      const dy = (e.clientY - was.y) / rect.height;
      move((v) => ({ ...v, x: v.x - dx * v.w, y: v.y - dy * v.h }));
      return;
    }
    if (pointers.current.size !== 2 || !pinch.current) return;
    // Two fingers do both jobs at once: the gap between them zooms, the midpoint pans.
    const now = spread();
    const before = pinch.current;
    if (now.dist < 1 || before.dist < 1) return;
    pinch.current = now;
    const at = (p: Point) => ({ fx: (p.x - rect.left) / rect.width, fy: (p.y - rect.top) / rect.height });
    const from = at(before.mid);
    const to = at(now.mid);
    move((v) => {
      const w = zoomedWidth(v.w * (before.dist / now.dist));
      const h = w / aspectRef.current;
      // Whatever was under the old midpoint ends up under the new one.
      return { x: v.x + from.fx * v.w - to.fx * w, y: v.y + from.fy * v.h - to.fy * h, w, h };
    });
  };

  /** Carry on in the direction the finger was going, slowing to a stop. */
  const flick = () => {
    const trailing = trail.current;
    if (trailing.length < 2) return;
    const last = trailing[trailing.length - 1];
    const first = trailing.find((s) => last.t - s.t < 90) ?? trailing[0];
    const dt = last.t - first.t;
    if (dt < 8) return;
    let vx = (last.x - first.x) / dt;
    let vy = (last.y - first.y) / dt;
    if (Math.hypot(vx, vy) < FLICK_MIN) return;
    let previous = performance.now();
    const step = () => {
      const now = performance.now();
      const stepance = Math.min(now - previous, 48);
      previous = now;
      const { w: pw, h: ph } = sizeRef.current;
      if (!pw) return;
      move((v) => ({ ...v, x: v.x - (vx * stepance * v.w) / pw, y: v.y - (vy * stepance * v.h) / ph }));
      const decay = Math.exp(-stepance / FLICK_DECAY);
      vx *= decay;
      vy *= decay;
      motion.current = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : null;
    };
    motion.current = requestAnimationFrame(step);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const lifted = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    pinch.current = pointers.current.size === 2 ? spread() : null;
    if (pointers.current.size > 0 || !lifted) return;

    // A second tap in the same spot means zoom in, the way every other map works.
    if (travelled.current < TAP_SLOP) {
      const now = performance.now();
      const before = lastTap.current;
      if (before && now - before.t < DOUBLE_MS && Math.hypot(lifted.x - before.x, lifted.y - before.y) < DOUBLE_SLOP) {
        lastTap.current = null;
        zoomAt(1 / 2, lifted);
        return;
      }
      lastTap.current = { t: now, x: lifted.x, y: lifted.y };
      return;
    }
    flick();
  };

  // Wheel has to be bound by hand: React's onWheel is passive, and a passive listener can't stop
  // the page scrolling out from under the map.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // deltaY arrives in pixels, lines or pages depending on the browser, and a trackpad pinch
      // comes through as a small delta with ctrl held.
      let px = e.deltaY * (WHEEL_UNIT[e.deltaMode] ?? 1);
      if (e.ctrlKey) px *= PINCH_BOOST;
      px = Math.max(-WHEEL_MAX_PX, Math.min(WHEEL_MAX_PX, px));
      zoomAt(Math.exp(px * WHEEL_ZOOM), { x: e.clientX, y: e.clientY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  /** The buttons and the arrow keys work from the middle of whatever is on screen. */
  const zoomBy = (factor: number) => {
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    zoomAt(factor, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  };

  const NUDGE: Record<string, Point> = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = NUDGE[e.key];
    if (step) {
      e.preventDefault();
      stop();
      move((v) => ({ ...v, x: v.x + (step.x * v.w) / 8, y: v.y + (step.y * v.h) / 8 }));
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomBy(1 / 1.7);
    } else if (e.key === "-") {
      e.preventDefault();
      zoomBy(1.7);
    }
  };

  // ---------- Drawing ----------
  const statuses = useMemo(() => new Map(visits.map((v) => [v.code, v.status] as const)), [visits]);

  // Held in a ref so that 234 outlines aren't rebuilt every time the parent re-renders.
  const pick = useRef(onPick);
  pick.current = onPick;
  const tap = useCallback((code: string) => {
    if (travelled.current < TAP_SLOP) pick.current(code);
  }, []);

  // The outlines don't change while the map is moved, and keeping the same elements means React
  // walks past them on every pan frame. Everything that does move with the zoom is drawn after.
  const outlines = useMemo(
    () => (
      <g>
        {COUNTRIES.map((c) => {
          const d = COUNTRY_PATHS[c.code];
          if (!d) return null;
          const status = statuses.get(c.code);
          return (
            <path
              key={c.code}
              d={d}
              className={`wm-country${status ? ` v-${status}` : ""}${selected === c.code ? " on" : ""}`}
              onClick={() => tap(c.code)}
              aria-hidden="true"
            >
              <title>{c.name}</title>
            </path>
          );
        })}
      </g>
    ),
    [statuses, selected, tap],
  );

  const perPx = size.w ? view.w / size.w : 1;
  const dotR = perPx * 7;
  const stripe = view.w / 55;
  const zoomedIn = view.w < MAP_WIDTH / 3.5;

  /**
   * Where you are today, outlined over the top of every fill so a neighbour can't paint across
   * it. It fades out as the map zooms out: at world scale Italy is a few pixels of coastline and
   * a dark line around it reads as a scribble rather than a country.
   */
  const hereNow = useMemo(() => {
    if (!size.w) return [];
    return visits
      .filter((v) => v.status === "now" && COUNTRY_PATHS[v.code])
      .map((v) => ({ code: v.code, d: COUNTRY_PATHS[v.code], area: BY_CODE.get(v.code)?.area ?? 0 }))
      .map((v) => ({ ...v, fade: Math.min(1, ((v.area * size.w * size.w) / (view.w * view.w)) / 1200) }))
      .filter((v) => v.fade > 0.04);
  }, [visits, view.w, size.w]);

  /**
   * Every country is named, but only where its name fits. Candidates are taken in the order that
   * matters — somewhere with a trip on it first, then by how much of the screen the country fills
   * — and each one is dropped if its text would land on a name already placed. So the map stays
   * readable at a glance of the world and fills in with smaller countries as it's zoomed into,
   * the way an atlas does, rather than printing 234 names on top of each other.
   */
  const labels = useMemo(() => {
    if (!size.w) return [];
    const px = view.w / size.w;
    const r = px * 7;
    // The buttons along the bottom are the first thing on the map, so nothing is placed under
    // them: reserving the strip is the same collision test everything else goes through.
    const seen = [{ x1: view.x, x2: view.x + view.w, y1: view.y + view.h - TOOLBAR_PX * px, y2: view.y + view.h }];
    const out: { c: Country; x: number; y: number; size: number; visited: boolean }[] = [];

    const candidates = COUNTRIES.filter((c) => c.x >= view.x && c.x <= view.x + view.w && c.y >= view.y && c.y <= view.y + view.h)
      .map((c) => ({
        c,
        visited: statuses.has(c.code),
        dot: c.area < DOT_BELOW || !COUNTRY_PATHS[c.code],
        onScreen: (c.area * size.w * size.w) / (view.w * view.w),
      }))
      .filter((x) => x.onScreen > (x.visited ? LABEL_VISITED_ABOVE_PX : LABEL_ABOVE_PX) || (x.dot && zoomedIn))
      .sort((a, b) => Number(b.visited) - Number(a.visited) || b.onScreen - a.onScreen);

    for (const { c, visited, dot } of candidates) {
      if (out.length >= MAX_LABELS) break;
      const size = px * (visited ? 11 : 10);
      const half = (c.name.length * size * CHAR_WIDTH * LABEL_GAP) / 2;
      // Nudged off the edge rather than let it hang half off the map; it moves by at most half
      // its own width, so it still sits beside the country it names.
      const x = Math.min(Math.max(c.x, view.x + half), view.x + view.w - half);
      // A visited country's dot sits on the label point, so its name goes underneath it.
      const y = Math.max(c.y + (dot && visited ? r * 2.4 : 0), view.y + size);
      const box = { x1: x - half, x2: x + half, y1: y - size * 0.6, y2: y + size * 0.6 };
      if (seen.some((p) => box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1)) continue;
      seen.push(box);
      out.push({ c, x, y, size, visited });
    }
    return out;
  }, [view, size, statuses, zoomedIn]);

  /**
   * Where to put the open country's card. On a wide panel it floats beside the country, above it
   * where there's room below and vice versa, nudged clear of the edges. On a narrow one it docks
   * along the bottom, which is both easier to read and never covers the country you just tapped.
   */
  const placement = useMemo(() => {
    const c = selected ? BY_CODE.get(selected) : null;
    if (!c || !size.w) return null;
    if (size.w < POP_DOCK_BELOW) return { docked: true as const };
    const left = ((c.x - view.x) / view.w) * size.w;
    const top = ((c.y - view.y) / view.h) * size.h;
    const w = Math.min(POP_WIDTH, size.w - 16);
    const above = top > size.h * 0.45;
    return {
      docked: false as const,
      w,
      left: Math.min(Math.max(left - w / 2, 8), size.w - w - 8),
      above,
      offset: above ? Math.max(8, size.h - top + 14) : Math.max(8, top + 14),
    };
  }, [selected, view, size]);

  return (
    <div className="wm" ref={boxRef}>
      <svg
        className="wm-svg"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        role="group"
        aria-label="Map of the countries on this trip. Drag to move it, pinch or scroll to zoom."
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <defs>
          {/* Ideas are hatched here exactly as they are on the calendar. */}
          <pattern id="wm-idea" width={stripe} height={stripe} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={stripe} height={stripe} className="wm-idea-bg" />
            <rect width={stripe / 2} height={stripe} className="wm-idea-fg" />
          </pattern>
        </defs>
        {outlines}
        <g className="wm-now" aria-hidden="true">
          {hereNow.map((v) => (
            <path key={v.code} d={v.d} style={{ opacity: v.fade }} />
          ))}
        </g>
        <g>
          {visits.map((v) => {
            const c = BY_CODE.get(v.code);
            if (!c || (c.area >= DOT_BELOW && COUNTRY_PATHS[c.code])) return null;
            return (
              <circle key={v.code} cx={c.x} cy={c.y} r={dotR} className={`wm-dot v-${v.status}${selected === v.code ? " on" : ""}`} onClick={() => tap(v.code)}>
                <title>{c.name}</title>
              </circle>
            );
          })}
        </g>
        <g>
          {labels.map(({ c, x, y, size, visited }) => (
            <text key={c.code} x={x} y={y} className={`wm-label${visited ? "" : " faint"}`} style={{ fontSize: size }}>
              {c.name}
            </text>
          ))}
        </g>
      </svg>

      {popup && placement && (
        <div
          className={placement.docked ? "wm-pop-wrap docked" : `wm-pop-wrap ${placement.above ? "above" : "below"}`}
          style={placement.docked ? undefined : { left: placement.left, width: placement.w, [placement.above ? "bottom" : "top"]: placement.offset }}
        >
          {popup}
        </div>
      )}

      <div className="wm-tools">
        <button className="btn small" onClick={() => flyTo(fitRegion(EUROPE, aspect))} title="Back to Europe">
          Europe
        </button>
        <button className="btn small" onClick={() => flyTo(fitVisits(visits, aspect))} disabled={!visits.length} title="Fit every country with a trip on it">
          My trips
        </button>
        <button className="btn small" onClick={() => flyTo({ x: 0, y: 0, w: MAP_WIDTH, h: MAP_WIDTH / aspect })} title="The whole world">
          World
        </button>
        <span className="wm-zoom">
          <button className="btn small" onClick={() => zoomBy(1 / 1.7)} aria-label="Zoom in">
            +
          </button>
          <button className="btn small" onClick={() => zoomBy(1.7)} aria-label="Zoom out">
            −
          </button>
        </span>
      </div>
    </div>
  );
}
