"use client";

import { useMemo, useState } from "react";
import { fmtDate, fmtRange, money, timeSpan, type PlanRange } from "@/lib/logic";
import { importPrompt, readImport, templateCsv, widenedRange, type Imported } from "@/lib/import";
import type { Booking, Plan, Trip } from "@/lib/types";
import { BookingPill, TypeTile } from "./ui";

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/**
 * Bringing in a plan kept somewhere else: copy a prompt for Claude, bring back the CSV it makes,
 * look over what was read, then add it. Nothing is saved before the last step.
 */
export default function ImportPlan({
  plan,
  range,
  today,
  trips,
  bookings,
  saving,
  canEdit,
  onImport,
  toast,
}: {
  plan: Plan | null;
  range: PlanRange;
  today: string;
  trips: Trip[];
  bookings: Booking[];
  saving: boolean;
  canEdit: boolean;
  onImport: (data: Imported) => Promise<boolean>;
  toast: (m: string) => void;
}) {
  const currency = plan?.currency ?? "USD";
  const prompt = importPrompt({ currency, range });
  const [showPrompt, setShowPrompt] = useState(false);
  const [text, setText] = useState("");
  const [csv, setCsv] = useState("");
  const data = useMemo(() => (csv ? readImport(csv, { trips, bookings }) : null), [csv, trips, bookings]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      toast("Prompt copied");
    } catch {
      setShowPrompt(true);
      toast("Press and hold the prompt to copy it.");
    }
  };

  const template = () => {
    const url = URL.createObjectURL(new Blob([templateCsv(range.start)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "trip-template.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (data && !data.error) {
    const fresh = data.trips.filter((t) => !t.existing);
    const wider = widenedRange(range, data);
    const groups = [
      ...data.trips.map((t) => ({ trip: t as (typeof data.trips)[number] | null, list: data.bookings.filter((b) => b.trip === t.key) })),
      { trip: null, list: data.bookings.filter((b) => !b.trip) },
    ]
      .filter((g) => g.list.length || (g.trip && !g.trip.existing))
      .sort((a, b) => (a.trip ? a.trip.start_date ?? "9" : "99").localeCompare(b.trip ? b.trip.start_date ?? "9" : "99"));
    const nothing = !fresh.length && !data.bookings.length;
    return (
      <div className="imp">
        <p>
          {nothing
            ? "Everything in this file is already in your plan."
            : `Found ${[fresh.length && count(fresh.length, "trip"), data.bookings.length && count(data.bookings.length, "booking")].filter(Boolean).join(" and ")}. Nothing is saved yet.`}
          {!nothing && data.already > 0 && ` ${count(data.already, "row")} already in your plan will be left alone.`}
        </p>
        {wider && (
          <p className="fine">
            Your plan&apos;s dates will change to {fmtDate(wider.start)}, {wider.start.slice(0, 4)} – {fmtDate(wider.end)}, {wider.end.slice(0, 4)}, so all of this shows on the
            calendar.
          </p>
        )}
        {data.warnings.length > 0 && (
          <div className="imp-warn">
            <b>Worth checking</b>
            <ul>
              {data.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        {groups.map(({ trip, list }) => (
          <section className="imp-trip" key={trip?.key ?? "none"}>
            <div className="hd">
              <b>{trip?.title ?? "Not part of a trip"}</b>
              {trip && <span className="fine">{trip.start_date ? fmtRange(trip.start_date, trip.end_date) : "No dates"}</span>}
            </div>
            {trip && (trip.existing || trip.place) && <span className="fine">{trip.existing ? "Already in your plan" : trip.place}</span>}
            {list.length > 0 && (
              <ul>
                {list.map((b, i) => (
                  <li key={i}>
                    <TypeTile type={b.type} />
                    <span>
                      {b.title}
                      <br />
                      <span className="fine">
                        {[b.date ? fmtRange(b.date, b.end_date) : "No date", timeSpan(b), b.cost ? money(b.cost, currency) : ""].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <BookingPill status={b.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
        <div className="row-actions">
          {!nothing && (
            <button className="btn primary" disabled={saving || !canEdit} onClick={() => onImport(data)}>
              {saving ? "Adding…" : "Add to my plan"}
            </button>
          )}
          <button className="btn" disabled={saving} onClick={() => setCsv("")}>
            Use a different file
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="imp">
      <p>Planned it in a spreadsheet, a doc or a group chat? Claude can turn it into a file this app reads.</p>
      <ol className="imp-steps">
        <li>
          <b>1. Copy the prompt</b>
          <div className="row-actions">
            <button className="btn primary" onClick={copy}>
              Copy prompt
            </button>
            <button className="btn" aria-expanded={showPrompt} onClick={() => setShowPrompt(!showPrompt)}>
              {showPrompt ? "Hide it" : "Read it"}
            </button>
          </div>
          {showPrompt && (
            <div className="f">
              <textarea readOnly aria-label="Prompt for Claude" rows={10} value={prompt} onFocus={(e) => e.currentTarget.select()} />
            </div>
          )}
        </li>
        <li>
          <b>2. Give it to Claude with your plan</b>
          <p className="fine">Paste the prompt, then attach or paste your spreadsheet, doc or notes. Claude gives you back a CSV file.</p>
          <div className="row-actions">
            <a className="btn" href="https://claude.ai/new" target="_blank" rel="noreferrer">
              Open Claude
            </a>
          </div>
        </li>
        <li>
          <b>3. Bring the file back here</b>
          <div className="row-actions">
            <label className="btn imp-file">
              Choose CSV file
              <input
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (file.size > 2e6) return toast("That file is too big to be a trip plan.");
                  setText("");
                  setCsv((await file.text()) || " ");
                }}
              />
            </label>
          </div>
          <form
            className="f"
            onSubmit={(e) => {
              e.preventDefault();
              setCsv(text);
            }}
          >
            <label>
              Or paste it
              <textarea id="imp-text" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type,Trip,Title,Start date…" />
            </label>
            {text.trim() && (
              <div className="row-actions">
                <button className="btn">Look it over</button>
              </div>
            )}
          </form>
          {data?.error && (
            <p role="alert" style={{ color: "var(--alert)" }}>
              {data.error}
            </p>
          )}
        </li>
      </ol>
      <p className="fine">You&apos;ll see everything before it&apos;s added. Rather fill it in yourself? Start from the template.</p>
      <div className="row-actions">
        <button className="btn small" type="button" onClick={template}>
          Download the template
        </button>
      </div>
    </div>
  );
}
