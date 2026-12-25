"use client";

import { useEffect, useState, type FormEvent } from "react";
import { planCurrencies } from "@/lib/fx";
import type { SupabaseClient } from "@supabase/supabase-js";
import { forgetTickets } from "./ticketStore";

/** What went wrong at Google, which comes back in the address: someone cancelling, or a setup mistake. */
function returnedError() {
  const p = new URLSearchParams(window.location.hash.slice(1) || window.location.search);
  if (!p.get("error")) return "";
  return p.get("error") === "access_denied" && !p.get("error_code") ? "Google sign-in was cancelled." : p.get("error_description") || "That sign-in didn't work. Try again.";
}

/** Google is the only way in, which also proves the email that trips are shared by. An invite code is what buys you a trip (see Onboarding). */
export function SignIn({ sb }: { sb: SupabaseClient }) {
  const [error, setError] = useState(returnedError);

  useEffect(() => {
    // The error has been read by now; left in the address, it would show again on every refresh.
    if (new URLSearchParams(window.location.hash.slice(1) || window.location.search).get("error")) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // Leaves the page for Google and comes back signed in; TripApp picks the session up from the address.
  const withGoogle = async () => {
    setError("");
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      // Always ask which account: trips are shared by email, so the wrong one looks like an empty app.
      options: { redirectTo: window.location.origin, queryParams: { prompt: "select_account" } },
    });
    if (error) setError(error.message);
  };

  return (
    <main className="center">
      <div className="card">
        <h1>Travel Simply</h1>
        <p>Plan trips together: a calendar, bookings, a budget and a map.</p>
        <p>If someone shared a trip with you, use the Google account they invited.</p>
        {error && (
          <p role="alert" style={{ color: "var(--alert)" }}>
            {error}
          </p>
        )}
        <button className="btn google" type="button" onClick={withGoogle}>
          <img src="/google.svg" alt="" width={18} height={18} />
          Continue with Google
        </button>
        <a className="fine" href="/privacy">
          Privacy
        </a>
      </div>
    </main>
  );
}

export function SetupNeeded() {
  return (
    <main className="center">
      <div className="card">
        <h1>Almost there</h1>
        <p>
          This app needs its Supabase settings. Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in Vercel →
          Project → Settings → Environment Variables (or in <code>.env.local</code> when running locally), then redeploy.
        </p>
      </div>
    </main>
  );
}

/**
 * Where a new account lands: no trip yet. An invite code buys one trip, and the same form collects
 * the things that used to be hardcoded — dates, budget, currency, whether to count Schengen days.
 */
export function Onboarding({ sb, email, onCreated }: { sb: SupabaseClient; email: string; onCreated: () => void }) {
  const [invite, setInvite] = useState("");
  const [name, setName] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [budget, setBudget] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await sb.rpc("create_plan_with_invite", {
      invite: invite.trim(),
      plan_name: name.trim(),
      starts: starts || null,
      ends: ends || null,
      budget: Number(budget) || 0,
      curr: currency,
      schengen: true,
    });
    setBusy(false);
    if (error) return setError(error.message);
    onCreated();
  };

  return (
    <main className="center">
      <div className="card">
        <h1>Set up your trip</h1>
        <p>
          Signed in as <strong>{email}</strong>. If someone shared their trip with you instead, ask them to add this exact email under People —
          then sign in again rather than filling this in.
        </p>
        <form className="f" onSubmit={create}>
          <label>
            Invite code
            <input id="ob-invite" required value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="TRIP-XXXX" />
          </label>
          <label>
            What are you calling it?
            <input id="ob-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Summer in Japan" />
          </label>
          <div className="two">
            <label>
              Starts
              <input id="ob-start" type="date" value={starts} onChange={(e) => setStarts(e.target.value)} />
            </label>
            <label>
              Ends
              <input id="ob-end" type="date" value={ends} onChange={(e) => setEnds(e.target.value)} />
            </label>
          </div>
          <div className="two">
            <label>
              Budget
              <input id="ob-budget" type="number" min={0} step={100} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="5000" />
            </label>
            <label>
              Currency
              <select id="ob-currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {planCurrencies().map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error && <p style={{ color: "var(--alert)" }}>{error}</p>}
          <button className="btn primary" disabled={busy}>
            {busy ? "Setting up…" : "Create my trip"}
          </button>
        </form>
        <button className="btn ghost small" onClick={() => forgetTickets().then(() => sb.auth.signOut())}>
          Sign out
        </button>
      </div>
    </main>
  );
}
