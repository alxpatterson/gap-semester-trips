"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Plan } from "@/lib/types";
import { googleCalendarStatus, syncGoogleCalendar } from "./googleCalendar";

/**
 * The subscribable calendar link. The URL is the only credential a calendar app has, so it is
 * shown with that said plainly and with a way to replace it.
 */
export default function CalendarFeed({
  sb,
  plan,
  canEdit,
  onRotated,
  toast,
}: {
  sb: SupabaseClient;
  plan: Plan;
  canEdit: boolean;
  onRotated: () => void;
  toast: (m: string) => void;
}) {
  const [origin, setOrigin] = useState("");
  const [token, setToken] = useState(plan.calendar_token ?? "");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Whether this trip is also written straight into a Google calendar, and how that last went.
  const [google, setGoogle] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleNote, setGoogleNote] = useState("");

  useEffect(() => {
    let live = true;
    setGoogle(false);
    setGoogleNote("");
    googleCalendarStatus(sb, plan.id)
      .then((r) => {
        if (!live) return;
        setGoogle(r.on);
        setGoogleNote(r.error ?? "");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sb, plan.id]);

  const updateGoogle = async () => {
    setGoogleBusy(true);
    const r = await syncGoogleCalendar(sb, plan.id).catch((): Awaited<ReturnType<typeof syncGoogleCalendar>> => ({ on: true, error: "Couldn't reach the server." }));
    setGoogleBusy(false);
    const n = r.result ? r.result.added + r.result.changed + r.result.removed : 0;
    setGoogleNote(r.error ?? (r.result ? `Up to date: ${r.result.total} events${n ? `, ${n} just updated` : ""}.` : ""));
  };

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => setToken(plan.calendar_token ?? ""), [plan.calendar_token]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  // Nothing to show until the migration that adds the column has been run.
  if (!token || !origin) return null;
  const url = `${origin}/calendar/${token}.ics`;

  const rotate = async () => {
    setBusy(true);
    const { data, error } = await sb.rpc("rotate_calendar_token", { p: plan.id });
    setBusy(false);
    setArmed(false);
    if (error) return toast(`Couldn't replace the link: ${error.message}`);
    if (typeof data === "string") setToken(data);
    toast("New link. The old one has stopped working.");
    onRotated();
  };

  return (
    <>
      {google && (
        <>
          <div className="section-t">Google Calendar</div>
          <p className="empty" style={{ padding: 0 }}>
            Trips and bookings are written to your Google calendar as soon as they change. Edit them here, not there: changes made in
            Google don&rsquo;t come back.
          </p>
          <div className="row-actions">
            <button className="btn small" disabled={googleBusy} onClick={updateGoogle}>
              {googleBusy ? "Updating…" : "Update now"}
            </button>
          </div>
          {googleNote && (
            <p className="empty" role="status" style={{ padding: 0 }}>
              {googleNote}
            </p>
          )}
        </>
      )}
      <div className="section-t">Calendar feed</div>
      <p className="empty" style={{ padding: 0 }}>
        Subscribe to this link in Google Calendar, Apple Calendar or Outlook and every trip and booking appears there. Anyone holding
        it can read the trip, so treat it like a password. Google picks up changes on its own schedule &mdash; usually within a day.
      </p>
      <div className="feed">
        <input readOnly aria-label="Calendar feed link" value={url} onFocus={(e) => e.currentTarget.select()} />
        <button
          className="btn small"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              toast("Link copied");
            } catch {
              toast("Press and hold the link to copy it.");
            }
          }}
        >
          Copy
        </button>
      </div>
      <div className="row-actions">
        <a className="btn small" href={url.replace(/^https?:/, "webcal:")}>
          Add to Apple Calendar or Outlook
        </a>
        {canEdit && (
          <button className={`btn small danger ${armed ? "armed" : ""}`} disabled={busy} onClick={() => (armed ? rotate() : setArmed(true))}>
            {busy ? "Replacing…" : armed ? "Tap again — everyone resubscribes" : "Replace link"}
          </button>
        )}
      </div>
    </>
  );
}
