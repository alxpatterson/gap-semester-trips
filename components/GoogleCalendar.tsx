"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { connectGoogleCalendar, disconnectGoogleCalendar, googleCalendarStatus, showOnMyCalendar, syncGoogleCalendar, type CalendarReply } from "./gcalClient";
import { DeleteButton } from "./ui";

/**
 * Trips written straight into a Google calendar: your own, which anyone can connect, or the one set
 * up on the server. Shows nothing until the server says there is something to offer.
 */
export default function GoogleCalendar({ sb, planId, online, toast }: { sb: SupabaseClient; planId: string; online: boolean; toast: (m: string) => void }) {
  const [state, setState] = useState<CalendarReply | null>(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  const refresh = useCallback(() => googleCalendarStatus(sb, planId).then(setState).catch(() => {}), [sb, planId]);
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!state || (!state.on && !state.connect)) return null;
  const { mine, error } = state;
  const shown = state.on || !!mine?.shown;
  const off = !!busy || !online;

  /** Do something to the calendar and show how it went. */
  const act = async (label: string, fn: () => Promise<CalendarReply>) => {
    setBusy(label);
    setNote("");
    try {
      const r = await fn();
      // A refusal without the rest of the picture leaves what was known in place.
      setState((was) => (r.on || r.connect ? r : { ...was!, error: r.error }));
      const n = r.result ? r.result.added + r.result.changed + r.result.removed : 0;
      if (r.result) setNote(`Up to date: ${r.result.total} events${n ? `, ${n} just updated` : ""}.`);
    } catch {
      setNote("Couldn't reach the server.");
    }
    setBusy("");
  };

  const connect = async () => {
    setBusy("connect");
    const problem = await connectGoogleCalendar(sb, planId).catch(() => "Couldn't reach the server.");
    if (!problem) return; // On the way to Google.
    setNote(problem);
    setBusy("");
  };

  const disconnect = async () => {
    setBusy("disconnect");
    setNote("");
    const r = await disconnectGoogleCalendar(sb).catch(() => ({ error: "Couldn't reach the server.", cleared: false }));
    setBusy("");
    if (r.error) return setNote(r.error);
    setState({ on: false, connect: true });
    toast("Google Calendar disconnected");
    if (!r.cleared) setNote("Disconnected, but the Travel Simply calendar couldn't be cleared. You can delete it in Google Calendar.");
  };

  return (
    <>
      <div className="section-t">Google Calendar</div>
      <p className="empty" style={{ padding: 0 }}>
        {shown
          ? "Trips and bookings are written to your Google calendar as soon as they change. Edit them here, not there: changes made in Google don’t come back."
          : mine
            ? "Your Google Calendar is connected, but this trip isn’t on it."
            : "Put this trip in your own Google Calendar, updated as soon as anything changes. The app makes a separate calendar for it and can’t see your others."}
        {mine && " Trips shared with you are always included."}
      </p>
      <div className="row-actions">
        {!state.on && (!mine || error) && (
          <button className="btn small primary" disabled={off} onClick={connect}>
            {busy === "connect" ? "Opening Google…" : mine || error ? "Connect again" : "Connect Google Calendar"}
          </button>
        )}
        {shown && (
          <button className="btn small" disabled={off} onClick={() => act("update", () => syncGoogleCalendar(sb, planId))}>
            {busy === "update" ? "Updating…" : "Update now"}
          </button>
        )}
        {mine && !mine.shared && !error && (
          <button className="btn small" disabled={off} onClick={() => act("show", () => showOnMyCalendar(sb, planId, !shown))}>
            {busy === "show" ? "Updating…" : shown ? "Take this trip off" : "Add this trip"}
          </button>
        )}
        {mine && <DeleteButton label="Disconnect" disabled={off} onConfirm={disconnect} />}
      </div>
      {(error || note) && (
        <p className="empty" role="status" style={{ padding: 0 }}>
          {error || note}
        </p>
      )}
    </>
  );
}
