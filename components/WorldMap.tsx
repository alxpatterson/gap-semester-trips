"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { COUNTRIES, MAP_HEIGHT, MAP_WIDTH, projectLonLat, type Country } from "@/lib/countries";
import { COUNTRY_PATHS } from "@/lib/world-map";
import { CITIES } from "@/lib/cities";
import { groupPins, type Pin } from "@/lib/friends";
import type { CountryVisit } from "@/lib/places";

/**
 * The world, drawn once and then panned and zoomed by moving its viewBox around. Everything in
 * here is geometry and gestures; which countries count as visited is worked out in lib/places.ts.
 *
 * This file pulls in the outlines, which are the better part of 64KB, so MapTab loads it on
 * demand rather than it riding along on the way to the calendar.
 *
 * On how fast it feels: redrawing the SVG costs layout, paint and raster for every outline, which
 * a phone can't do sixty times a second. So while the map moves (drag, pinch, wheel, a tween) it is
 * not redrawn at all: the last drawing sits on a composited layer that is slid and scaled with a
 * CSS transform, and React redraws it sharp once it settles (setLive and commit). The drawing
 * reaches OVERSCAN past the panel so there is land to show at the edges meanwhile. Dots and names
 * live on a separate layer in screen pixels, so they keep their size mid-zoom and only slide.
 * The rest of the feel is input mapping: the wheel normalising, a spring that turns mouse notches
 * into one zoom, a trackpad followed exactly, the flick, and tweens for the buttons.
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
/**
 * Cities come in as the map is zoomed into, the way an atlas fills in: capitals and the biggest
 * cities first, then every city of a million, then the rest. Zoom is how many times the whole
 * world fits across the panel; the map opens on Europe at about 7.
 */
const CITY_ZOOM = { big: 2.5, million: 5, rest: 8 };
/** Cities named at once, on top of the countries. */
const MAX_CITIES = 45;
/** A city's name, in CSS pixels. Smaller than a country's, so the two never read as the same thing. */
const CITY_FONT = 10.5;

/** Every city's spot on the map, worked out once. */
const CITY_POINTS = CITIES.map((c) => {
  const { x, y } = projectLonLat(c.lon, c.lat);
  const zoom = c.capital || c.pop >= 5_000_000 ? CITY_ZOOM.big : c.pop >= 1_000_000 ? CITY_ZOOM.million : CITY_ZOOM.rest;
  return { ...c, x, y, zoom };
});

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
 * A mouse notch, button or double tap moves a target and a spring carries the map there, so a run
 * of notches reads as one continuous zoom. This is the spring's stiffness (radians a second): it
 * settles a single notch in about 150ms. A trackpad skips the spring and is followed exactly.
 */
const GLIDE_SPRING = 26;
/** A wheel event smaller than this, in pixels, is a trackpad (or a smooth wheel) and is followed exactly. */
const WHEEL_STEP_PX = 50;
/**
 * While the map moves, the drawing is slid and scaled rather than redrawn, and it is drawn with
 * this much extra all round (as a fraction of the panel) so zooming out or panning has land to
 * show rather than empty sea at the edges.
 */
const OVERSCAN = 0.5;
/** Zoomed in further than this since the last drawing, the outlines go soft, so redraw early. */
const MAX_STRETCH = 2;
/** Still for this long, and the map is redrawn sharp where it ended up. */
const SETTLE_MS = 90;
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
  /** People to stand on the map (the Friends tab). With them it opens on everyone, not on Europe. */
  people?: Pin[];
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

/** Everyone on the map, with room for the faces and names above them. */
function fitPeople(people: Pin[], aspect: number): View {
  if (!people.length) return fitRegion(EUROPE, aspect);
  const pad = MAP_WIDTH / 18;
  const xs = people.map((p) => p.x);
  const ys = people.map((p) => p.y);
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return fitBox({ x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y }, aspect);
}

/** A person on the map, in panel pixels: the face, and the room each takes up beside another. */
const FACE_R = 15;
const PERSON_W = 68;
const PERSON_H = 52;
/** From the spot someone is at up to the bottom of their face. */
const PERSON_FOOT = 12;
const PERSON_NAME_MAX = 11;
const personX = (row: Pin[], j: number) => (j - (row.length - 1) / 2) * PERSON_W;
const personY = (row: number) => -FACE_R - PERSON_FOOT - row * PERSON_H;
const shortName = (name: string) => (name.length > PERSON_NAME_MAX ? `${name.slice(0, PERSON_NAME_MAX - 1).trimEnd()}…` : name);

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

export default function WorldMap({ visits, selected, onPick, focus, popup, people }: WorldMapProps) {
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
  // `view` is what React has drawn. While the map is moving, where it actually is lives in
  // viewRef, and the drawing is slid and scaled to match with a CSS transform (see setLive).
  const viewRef = useRef(view);
  const drawnRef = useRef(view);
  drawnRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const layerRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<SVGSVGElement>(null);
  const markEls = useRef<SVGGElement[]>([]);
  // Where the open country's card hangs, in panel pixels of the drawn view, so it can ride along.
  const popAnchor = useRef<Point | null>(null);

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

  /** Draw the map where it is now: the one expensive step, done only once it has stopped. */
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commit = useCallback(() => {
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = null;
    if (viewRef.current !== drawnRef.current) setView(viewRef.current);
  }, []);
  useEffect(() => () => void (commitTimer.current && clearTimeout(commitTimer.current)), []);

  /**
   * Slide and scale the drawn map to where it is now. The layer is composited, so this costs the
   * browser no layout, no paint and no raster — which is what keeps a zoom smooth on a phone.
   */
  const placeLayer = useCallback(() => {
    const layer = layerRef.current;
    const { w: pw, h: ph } = sizeRef.current;
    if (!layer || !pw) return;
    const d = drawnRef.current;
    const l = viewRef.current;
    const s = d.w / l.w;
    const tx = ((d.x - l.x) / l.w) * pw;
    const ty = ((d.y - l.y) / l.h) * ph;
    const still = Math.abs(s - 1) < 1e-6 && Math.abs(tx) < 0.01 && Math.abs(ty) < 0.01;
    layer.style.transform = still ? "" : `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
    // Each dot and name rides with its country without being scaled: s·q + t, from its drawn spot.
    for (const g of markEls.current) {
      const qx = Number(g.dataset.qx);
      const qy = Number(g.dataset.qy);
      g.setAttribute("transform", `translate(${s * qx + tx} ${s * qy + ty})`);
    }
    const pop = popRef.current;
    const a = popAnchor.current;
    if (pop) pop.style.transform = still || !a ? "" : `translate3d(${(s - 1) * a.x + tx}px, ${(s - 1) * a.y + ty}px, 0)`;
  }, []);

  // Once React has drawn a new view, the transform that stood in for it comes off in the same frame.
  useLayoutEffect(() => {
    markEls.current = Array.from(marksRef.current?.querySelectorAll<SVGGElement>("g[data-qx]") ?? []);
    placeLayer();
  });

  /**
   * Every frame of movement lands here. The map is redrawn only once it has been still for a
   * moment, or sooner if it has moved past the margin drawn around it or zoomed in far enough to
   * go soft.
   */
  const setLive = useCallback(
    (next: View) => {
      viewRef.current = next;
      const d = drawnRef.current;
      const s = d.w / next.w;
      const covered =
        next.x >= d.x - OVERSCAN * d.w &&
        next.y >= d.y - OVERSCAN * d.h &&
        next.x + next.w <= d.x + (1 + OVERSCAN) * d.w &&
        next.y + next.h <= d.y + (1 + OVERSCAN) * d.h;
      if (!covered || s > MAX_STRETCH) return commit();
      placeLayer();
      if (commitTimer.current) clearTimeout(commitTimer.current);
      commitTimer.current = setTimeout(commit, SETTLE_MS);
    },
    [commit, placeLayer],
  );

  useEffect(() => {
    if (touched.current || !size.w) return;
    const fit = people ? fitPeople(people, size.w / size.h) : fitRegion(EUROPE, size.w / size.h);
    viewRef.current = fit;
    setView(fit);
  }, [size, people]);

  // Anything still moving the map: a flick running out, a tween, or a zoom gliding in.
  const motion = useRef<number | null>(null);
  /**
   * A zoom in progress, as a spring on the log of the map's width: where it is heading, how fast
   * it is going, and the point of the world that stays put under the cursor while it gets there.
   */
  const glide = useRef<{ target: number; speed: number; anchor: Point; f: Point; direct: boolean } | null>(null);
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
  const move = useCallback(
    (next: View | ((from: View) => View)) => {
      touched.current = true;
      setLive(clampView(typeof next === "function" ? next(viewRef.current) : next, aspectRef.current));
    },
    [setLive],
  );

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
        setLive(tween(from, to, 1 - Math.pow(1 - p, 3), aspectRef.current));
        motion.current = p < 1 ? requestAnimationFrame(step) : null;
        if (p >= 1) commit();
      };
      motion.current = requestAnimationFrame(step);
    },
    [stop, setLive, commit],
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
   * zoom is heading rather than to where the map is right now, so notches arriving faster than the
   * map can follow add up. `direct` input (a trackpad, which already sends a stream of tiny steps)
   * is followed exactly, frame by frame; a mouse notch or a button is eased in by a spring, which
   * carries its speed from one notch into the next instead of lurching at each.
   */
  const zoomAt = useCallback(
    (factor: number, client: Point, direct = false) => {
      const el = boxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const f = { x: (client.x - rect.left) / rect.width, y: (client.y - rect.top) / rect.height };
      const from = viewRef.current;
      const running = glide.current;
      // A flick or a tween still under way gives up to the zoom; a zoom already gliding keeps going.
      if (!running) stop();
      touched.current = true;
      // Whatever is under the pointer now is what stays under it. Taking it from the map as it is
      // (not from the target) means moving the pointer mid-glide never makes the map jump.
      const anchor = { x: from.x + f.x * from.w, y: from.y + f.y * from.h };
      const target = Math.log(zoomedWidth(Math.exp(running?.target ?? Math.log(from.w)) * factor));
      glide.current = { target, speed: running?.speed ?? 0, anchor, f, direct };
      if (running) return;

      let previous = performance.now();
      const step = () => {
        const g = glide.current;
        if (!g) return;
        const now = performance.now();
        let dt = Math.min(now - previous, 50) / 1000;
        previous = now;
        let z = Math.log(viewRef.current.w);
        if (g.direct) {
          z = g.target;
          g.speed = 0;
        } else {
          // A critically damped spring, stepped finely enough to stay stable on a slow frame.
          while (dt > 0) {
            const h = Math.min(dt, 0.008);
            g.speed += (GLIDE_SPRING * GLIDE_SPRING * (g.target - z) - 2 * GLIDE_SPRING * g.speed) * h;
            z += g.speed * h;
            dt -= h;
          }
        }
        const done = g.direct || (Math.abs(g.target - z) < 0.001 && Math.abs(g.speed) < 0.02);
        const w = Math.exp(done ? g.target : z);
        const h = w / aspectRef.current;
        setLive(clampView({ x: g.anchor.x - g.f.x * w, y: g.anchor.y - g.f.y * h, w, h }, aspectRef.current));
        if (done) {
          glide.current = null;
          motion.current = null;
        } else motion.current = requestAnimationFrame(step);
      };
      motion.current = requestAnimationFrame(step);
    },
    [stop, setLive],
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
      // A trackpad sends a stream of small steps and wants following exactly; a mouse wheel sends
      // big notches, which the spring smooths into one movement.
      const direct = e.ctrlKey || (e.deltaMode === 0 && Math.abs(px) < WHEEL_STEP_PX);
      if (e.ctrlKey) px *= PINCH_BOOST;
      px = Math.max(-WHEEL_MAX_PX, Math.min(WHEEL_MAX_PX, px));
      zoomAt(Math.exp(px * WHEEL_ZOOM), { x: e.clientX, y: e.clientY }, direct);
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
  /** A point of the world in panel pixels, as the map is drawn. */
  const toScreen = (x: number, y: number) => ({ x: (x - view.x) / perPx, y: (y - view.y) / perPx });
  const zoomedIn = view.w < MAP_WIDTH / 3.5;
  const groups = useMemo(() => (people ? groupPins(people, perPx * PERSON_W) : []), [people, perPx]);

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
      .map((v) => ({ ...v, fade: Math.min(1, (v.area * size.w * size.w) / (view.w * view.w) / 1200) }))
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
    if (!size.w) return { countries: [], cities: [] };
    const px = view.w / size.w;
    const r = px * 7;
    // The buttons along the bottom are the first thing on the map, so nothing is placed under
    // them: reserving the strip is the same collision test everything else goes through.
    const seen = [{ x1: view.x, x2: view.x + view.w, y1: view.y + view.h - TOOLBAR_PX * px, y2: view.y + view.h }];
    // Nor under a person, whose own name matters more here than the map's.
    for (const { x, y, rows } of groups) {
      const half = (px * PERSON_W * rows[0].length) / 2;
      seen.push({ x1: x - half, x2: x + half, y1: y - px * (PERSON_FOOT + rows.length * PERSON_H), y2: y });
    }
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
      const size = px * (visited ? 11.5 : 10.5);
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

    // Then cities, in the room the countries left: the ones in a country with a trip on it first,
    // then capitals and the biggest. The name hangs to the right of its dot, or to the left where
    // it would run off the edge.
    const zoom = MAP_WIDTH / view.w;
    const cities: { key: string; name: string; x: number; y: number; capital: boolean; left: boolean }[] = [];
    const font = px * CITY_FONT;
    const nearby = CITY_POINTS.filter(
      (c) => zoom >= c.zoom && c.x >= view.x && c.x <= view.x + view.w && c.y >= view.y && c.y <= view.y + view.h,
    ).sort((a, b) => Number(statuses.has(b.code)) - Number(statuses.has(a.code)));
    for (const c of nearby) {
      if (cities.length >= MAX_CITIES) break;
      const width = c.name.length * font * CHAR_WIDTH * LABEL_GAP;
      const left = c.x + px * 6 + width > view.x + view.w;
      const box = left
        ? { x1: c.x - px * 6 - width, x2: c.x + px * 4, y1: c.y - font * 0.7, y2: c.y + font * 0.7 }
        : { x1: c.x - px * 4, x2: c.x + px * 6 + width, y1: c.y - font * 0.7, y2: c.y + font * 0.7 };
      if (seen.some((p) => box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1)) continue;
      seen.push(box);
      cities.push({ key: `${c.code}-${c.name}`, name: c.name, x: c.x, y: c.y, capital: c.capital, left });
    }
    return { countries: out, cities };
  }, [view, size, statuses, zoomedIn, groups]);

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
      anchor: { x: left, y: top },
      w,
      left: Math.min(Math.max(left - w / 2, 8), size.w - w - 8),
      above,
      offset: above ? Math.max(8, size.h - top + 14) : Math.max(8, top + 14),
    };
  }, [selected, view, size]);
  popAnchor.current = placement && !placement.docked ? placement.anchor : null;

  // The drawing reaches OVERSCAN past the panel on every side, in the viewBox and on screen alike.
  const over = `${-OVERSCAN * 100}%`;
  const across = `${(1 + 2 * OVERSCAN) * 100}%`;

  return (
    <div className="wm" ref={boxRef}>
      <div
        className="wm-stage"
        role="group"
        aria-label={`${people ? "Map of where your friends are" : "Map of the countries on this trip"}. Drag to move it, pinch or scroll to zoom.`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <div className="wm-layer" ref={layerRef}>
          <svg
            className="wm-svg"
            style={{ left: over, top: over, width: across, height: across }}
            viewBox={`${view.x - OVERSCAN * view.w} ${view.y - OVERSCAN * view.h} ${view.w * (1 + 2 * OVERSCAN)} ${view.h * (1 + 2 * OVERSCAN)}`}
          >
            {outlines}
            <g className="wm-now" aria-hidden="true">
              {hereNow.map((v) => (
                <path key={v.code} d={v.d} style={{ opacity: v.fade }} />
              ))}
            </g>
          </svg>
        </div>

        {/* Dots and names sit on top in screen pixels, so they keep their size while the map under
          them is scaled mid-zoom; each one only slides with the country it belongs to. */}
        <svg className="wm-marks" ref={marksRef} aria-hidden="true">
          {visits.map((v) => {
            const c = BY_CODE.get(v.code);
            if (!c || (c.area >= DOT_BELOW && COUNTRY_PATHS[c.code])) return null;
            const q = toScreen(c.x, c.y);
            return (
              <g key={v.code} data-qx={q.x} data-qy={q.y} transform={`translate(${q.x} ${q.y})`}>
                <circle r={7} className={`wm-dot v-${v.status}${selected === v.code ? " on" : ""}`} onClick={() => tap(v.code)}>
                  <title>{c.name}</title>
                </circle>
              </g>
            );
          })}
          {labels.cities.map(({ key, name, x, y, capital, left }) => {
            const q = toScreen(x, y);
            return (
              <g key={key} data-qx={q.x} data-qy={q.y} transform={`translate(${q.x} ${q.y})`}>
                <circle r={capital ? 3.2 : 2.4} className={`wm-city${capital ? " capital" : ""}`} />
                <text className={`wm-city-label${left ? " left" : ""}`} x={left ? -6 : 6} dy="0.35em" style={{ fontSize: CITY_FONT }}>
                  {name}
                </text>
              </g>
            );
          })}
          {labels.countries.map(({ c, x, y, size, visited }) => {
            const q = toScreen(x, y);
            return (
              <g key={c.code} data-qx={q.x} data-qy={q.y} transform={`translate(${q.x} ${q.y})`}>
                <text className={`wm-label${visited ? "" : " faint"}`} style={{ fontSize: size / perPx }}>
                  {c.name}
                </text>
              </g>
            );
          })}
          {/* People last, so they stand in front of every name. Those in one spot share it. */}
          {groups.map(({ x, y, rows }) => {
            const q = toScreen(x, y);
            return (
              <g key={rows[0][0].id} className="wm-people" data-qx={q.x} data-qy={q.y} transform={`translate(${q.x} ${q.y})`}>
                {/* A line from each of them to the spot, so nobody beside it looks to be next door. */}
                {rows.map((row, i) => row.map((p, j) => <line key={p.id} className="wm-person-line" x2={personX(row, j)} y2={personY(i)} />))}
                <circle className="wm-person-spot" r={3} />
                {rows.map((row, i) =>
                  row.map((p, j) => (
                    <g key={p.id} className={p.me ? "wm-person me" : "wm-person"} transform={`translate(${personX(row, j)} ${personY(i)})`}>
                      <circle className="wm-face" r={FACE_R} />
                      {p.photo ? (
                        <image href={p.photo} x={-FACE_R + 2} y={-FACE_R + 2} width={2 * FACE_R - 4} height={2 * FACE_R - 4} preserveAspectRatio="xMidYMid slice" style={{ clipPath: "circle(50%)" }} />
                      ) : (
                        <path className="wm-glyph" d="M0 -8.5 a4.4 4.4 0 1 1 0 8.8 a4.4 4.4 0 1 1 0 -8.8 Z M-8.2 9 a8.2 7.2 0 0 1 16.4 0 Z" />
                      )}
                      <text className="wm-person-name" y={-FACE_R - 6}>
                        {shortName(p.name)}
                      </text>
                    </g>
                  )),
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {popup && placement && (
        <div
          ref={popRef}
          className={placement.docked ? "wm-pop-wrap docked" : `wm-pop-wrap ${placement.above ? "above" : "below"}`}
          style={
            placement.docked
              ? undefined
              : { left: placement.left, width: placement.w, [placement.above ? "bottom" : "top"]: placement.offset }
          }
        >
          {popup}
        </div>
      )}

      <div className="wm-tools">
        <button className="btn small" onClick={() => flyTo(fitRegion(EUROPE, aspect))} title="Back to Europe">
          Europe
        </button>
        <button
          className="btn small"
          onClick={() => flyTo(people ? fitPeople(people, aspect) : fitVisits(visits, aspect))}
          disabled={people ? !people.length : !visits.length}
          title={people ? "Fit everyone on the map" : "Fit every country with a trip on it"}
        >
          {people ? "Everyone" : "My trips"}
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
