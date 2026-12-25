"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BOOKING_TYPES, categoryOf, mustBook } from "@/lib/logic";
import { bookingIcs, icsFileName } from "@/lib/ics";
import type { Booking, BookingType, Profile, Trip } from "@/lib/types";

/** `back`, when given, puts an arrow before the title that returns to where this sheet was opened from. */
export function Sheet({
  title,
  onClose,
  back,
  centered,
  children,
}: {
  title: string;
  onClose: () => void;
  back?: { label: string; go: () => void };
  /** A dialog in the middle of the screen instead of a panel down the right. */
  centered?: boolean;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <button className="overlay" aria-label="Close" onClick={onClose} tabIndex={-1} />
      <aside className={centered ? "sheet centered" : "sheet"} role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div className="sheet-head">
          {back && (
            <button className="back" aria-label={`Back to ${back.label}`} title={`Back to ${back.label}`} onClick={back.go}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
          )}
          <h2 id="sheet-title">{title}</h2>
          <button ref={closeRef} className="x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </aside>
    </>
  );
}

export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 2200);
  }, []);
  const node = msg ? (
    <div className="toast" role="status">
      {msg}
    </div>
  ) : null;
  return { toast, node };
}

/** Two-tap delete so nothing is removed by a stray tap. */
export function DeleteButton({ onConfirm, disabled, label = "Delete" }: { onConfirm: () => void; disabled?: boolean; label?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={`btn small danger ${armed ? "armed" : ""}`}
      disabled={disabled}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
    >
      {armed ? `Tap again to ${label.toLowerCase()}` : label}
    </button>
  );
}

export function CopyCode({ code, toast }: { code: string; toast: (m: string) => void }) {
  return (
    <button
      className="code"
      title="Copy confirmation code"
      onClick={async (e) => {
        e.stopPropagation();
        const button = e.currentTarget; // gone from the event by the time the copy fails
        try {
          await navigator.clipboard.writeText(code);
          toast(`Copied ${code}`);
        } catch {
          const range = document.createRange();
          range.selectNodeContents(button);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          toast("Selected. Press copy.");
        }
      }}
    >
      {code}
    </button>
  );
}

/**
 * One booking, straight into whichever calendar the phone opens .ics files with. The subscribable
 * feed covers everything eventually, but Google can take most of a day to refresh it — this is for
 * the dinner you booked for tonight.
 */
export function AddToCalendar({ booking, trip, toast }: { booking: Booking; trip?: Trip; toast: (m: string) => void }) {
  if (!booking.date) return null;
  return (
    <button
      className="btn small"
      onClick={() => {
        try {
          const url = URL.createObjectURL(new Blob([bookingIcs(booking, trip, booking.plan_id)], { type: "text/calendar;charset=utf-8" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = icsFileName(booking.title);
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        } catch {
          toast("Couldn't build the calendar file.");
        }
      }}
    >
      Add to calendar
    </button>
  );
}

/** Small facts side by side, held apart by space rather than dots. Blank ones are left out. */
export function Meta({ items, className = "" }: { items: ReactNode[]; className?: string }) {
  const shown = items.filter((x) => x !== null && x !== undefined && x !== false && x !== "");
  if (!shown.length) return null;
  return (
    <span className={`facts-line ${className}`}>
      {shown.map((x, i) => (
        <span key={i}>{x}</span>
      ))}
    </span>
  );
}

/** The one loading state: grey rows the shape of the list on its way, so nothing jumps when it lands. */
export function Skeleton({ rows = 3, tile = false }: { rows?: number; tile?: boolean }) {
  return (
    <div className={`skel ${tile ? "tiled" : ""}`} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel-row" aria-hidden="true">
          {tile && <i />}
          <span />
        </div>
      ))}
    </div>
  );
}

/** A check once it's booked; "To book" on a journey or a stay that isn't yet; nothing on anything else. In ink, because a hue means a category. */
export function StatusMark({ b, small }: { b: Pick<Booking, "type" | "status">; small?: boolean }) {
  if (mustBook(b)) return <span className={`pill tag ${small ? "small" : ""}`}>To book</span>;
  if (b.status !== "booked") return null;
  return (
    <svg className={`done ${small ? "small" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Booked">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** A square icon tile, coloured by the booking's category — the anchor on every booking row. */
const ICONS: Record<BookingType, string> = {
  stay: "M3 19v-9M3 14h18v5M7 14v-4h5a3 3 0 0 1 3 3v1",
  flight: "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",
  train: "M6 3h12v10a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3zM6 9h12M9.5 21 7 18M14.5 21 17 18",
  bus: "M4 5h16v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8 21v-3M16 21v-3",
  car: "M5 17H3a1 1 0 0 1-1-1v-4a3.7 3.7 0 0 1 .2-1.2l1.4-2.9A2 2 0 0 1 5 7h7a2 2 0 0 1 1.8.7L16 10s2.7.6 4.5 1.1c.8.2 1.5 1 1.5 1.9v3a1 1 0 0 1-1 1h-2M9 17h6M5 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  boat: "M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1 .6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M19.4 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.9 5.3 2.8 7.8M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6M12 10v4M12 2v3",
  food: "M5 3v7a2 2 0 0 0 4 0V3M7 10v11M18 3c-1.6 2-2.5 4-2.5 6.5 0 1.9.8 2.9 2.5 2.9s2.5-1 2.5-2.9C20.5 7 19.6 5 18 3ZM18 12.4V21",
  bar: "M5 8h11v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM16 11h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-2M9 12v5M12 12v5M5 8a2.5 2.5 0 0 1 2-4 3.5 3.5 0 0 1 6.5 0A2.2 2.2 0 0 1 16 8",
  activity: "M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM12 7v10",
  other: "M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
};

/** Buildings, for a trip: the place you're in. */
const TRIP_ICON = "M3 21h18M5 21V6l7-3v18M12 9h7v12M8.5 9v.01M8.5 13v.01M8.5 17v.01M15.5 13v.01M15.5 17v.01";

/** The same icons on their own, small and in the text colour, for the calendar: a bed on a stay, a plane on a flight, buildings on a trip. */
export function SmallIcon({ of }: { of: BookingType | "trip" }) {
  return (
    <svg className={of === "stay" ? "ico bed" : "ico"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={of === "trip" ? TRIP_ICON : ICONS[of]} />
    </svg>
  );
}

export function TypeTile({ type }: { type: BookingType }) {
  return (
    <span className={`tile c-${categoryOf(type)}`} role="img" aria-label={BOOKING_TYPES[type]} title={BOOKING_TYPES[type]}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d={ICONS[type]} />
      </svg>
    </span>
  );
}

/** Up to two letters for the avatar: from the display name if there is one, else the email. */
function initialsOf(name: string | null | undefined, email: string): string {
  let raw = name?.trim() || email.split("@")[0].replace(/[._\d-]+/g, " ");
  // "Patterson, Alex" is written last-first: flip it so the initials still read first then last.
  if (raw.includes(",")) raw = raw.split(",").map((x) => x.trim()).filter(Boolean).reverse().join(" ");
  const words = raw.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

/** What goes inside an `.avatar`: their photo, or their initials until there is one. */
export function Face({ profile, email }: { profile: Pick<Profile, "display_name" | "photo"> | undefined; email: string }) {
  return profile?.photo ? <img src={profile.photo} alt="" /> : <>{initialsOf(profile?.display_name, email)}</>;
}
