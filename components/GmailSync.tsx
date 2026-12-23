"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { syncPrompt } from "@/lib/gmail-sync";

type Key = { created_at: string; last_used: string | null };

/**
 * Your own sync key for a plan (0019). `on` is false until the table exists, and while it can't be
 * reached, which hides the setup.
 */
export function useSyncKey(sb: SupabaseClient, planId: string, email: string) {
  const [state, setState] = useState<{ on: boolean; key: Key | null }>({ on: false, key: null });
  const load = useCallback(async () => {
    const { data, error } = await sb.from("sync_keys").select("created_at,last_used").eq("plan_id", planId).eq("email", email.toLowerCase()).maybeSingle();
    setState({ on: !error, key: (data as Key | null) ?? null });
  }, [sb, planId, email]);
  useEffect(() => {
    setState({ on: false, key: null });
    load();
  }, [load]);
  return { ...state, load };
}

/**
 * Setting up the Gmail sync from your own Claude account. The app never touches Gmail: Claude reads
 * it, and sends bookings to /api/sync with the key made here.
 */
export default function GmailSync({
  sb,
  planId,
  planName,
  current,
  reload,
  toast,
}: {
  sb: SupabaseClient;
  planId: string;
  planName: string;
  current: Key | null;
  reload: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState<"replace" | "off" | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const { origin, host } = window.location;
  const prompt = syncPrompt({ origin, planName });

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  const copy = async (text: string, what: string, fallback?: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied`);
    } catch {
      fallback?.();
      toast("Press and hold the text to copy it.");
    }
  };

  const make = async () => {
    if (current && armed !== "replace") return setArmed("replace");
    setArmed(null);
    setBusy(true);
    const { data, error } = await sb.rpc("create_sync_key", { p: planId });
    setBusy(false);
    if (error || typeof data !== "string") return toast(`Couldn't make a key: ${error?.message ?? "try again"}`);
    setKey(data);
    await reload();
  };

  const turnOff = async () => {
    if (armed !== "off") return setArmed("off");
    setArmed(null);
    setBusy(true);
    const { error } = await sb.rpc("remove_sync_key", { p: planId });
    setBusy(false);
    if (error) return toast(`Couldn't turn it off: ${error.message}`);
    setKey("");
    await reload();
    toast("Sync turned off. Delete the scheduled task in Claude too.");
  };

  return (
    <div className="imp">
      <p>
        Claude can check your Gmail every day and add flights, stays and reservations to {planName}. It runs in your own Claude account, so
        this app never sees your email, only the bookings Claude sends.
      </p>
      <p className="fine">You need a paid Claude plan. It is easiest to set up on a computer, and you only do it once.</p>
      <ol className="imp-steps">
        <li>
          <b>1. Connect Gmail to Claude</b>
          <p className="fine">Find Gmail in the list and connect the account your confirmations go to.</p>
          <div className="row-actions">
            <a className="btn" href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">
              Open connectors
            </a>
          </div>
        </li>
        <li>
          <b>2. Make your key</b>
          <p className="fine">
            It lets Claude read and add trips and bookings on this trip, and on trips you share. Treat it like a password.
            {current && !key && " You already have one. It can't be shown again, so make a new one if you lost it; the old one stops working."}
          </p>
          {key && (
            <>
              <div className="feed">
                <input readOnly aria-label="Your sync key" value={key} onFocus={(e) => e.currentTarget.select()} />
                <button className="btn small" onClick={() => copy(key, "Key")}>
                  Copy
                </button>
              </div>
              <p className="fine">Copy it now. It won&apos;t be shown again once you close this.</p>
            </>
          )}
          {!key && (
            <div className="row-actions">
              <button className={`btn ${current ? "" : "primary"}`} disabled={busy} onClick={make}>
                {busy ? "Working…" : armed === "replace" ? "Tap again to replace it" : current ? "Make a new key" : "Make a key"}
              </button>
            </div>
          )}
        </li>
        <li>
          <b>3. Give Claude the key</b>
          <p className="fine">
            In Claude Code, open the environment menu under the message box and choose New environment. Name it Trip sync, then under Network
            secrets choose Add secret. Leave the type as Bearer, and fill in:
          </p>
          <p className="fine">
            Allowed websites: <b>{host}</b>
            <br />
            Value: your key from step 2
          </p>
          <p className="fine">Save both. If you don&apos;t see Network secrets, save the environment first, then open its settings.</p>
          <div className="row-actions">
            <a className="btn" href="https://claude.ai/code" target="_blank" rel="noreferrer">
              Open Claude Code
            </a>
            <button className="btn" onClick={() => copy(host, "Website")}>
              Copy website
            </button>
          </div>
        </li>
        <li>
          <b>4. Start it</b>
          <p className="fine">
            Start a new session there with the Trip sync environment chosen and no repository, and paste this message. Claude adds what it finds
            from the last six months, then schedules itself to run every morning.
          </p>
          <div className="row-actions">
            <button className="btn primary" onClick={() => copy(prompt, "Message", () => setShowPrompt(true))}>
              Copy message
            </button>
            <button className="btn" aria-expanded={showPrompt} onClick={() => setShowPrompt(!showPrompt)}>
              {showPrompt ? "Hide it" : "Read it"}
            </button>
          </div>
          {showPrompt && (
            <div className="f">
              <textarea readOnly aria-label="Message for Claude" rows={10} value={prompt} onFocus={(e) => e.currentTarget.select()} />
            </div>
          )}
        </li>
      </ol>
      <p className="fine">
        The sync never changes a booking you typed yourself. On one it added, it only updates the name, dates, times and status.
      </p>
      {current && (
        <div className="row-actions">
          <button className={`btn small danger ${armed === "off" ? "armed" : ""}`} disabled={busy} onClick={turnOff}>
            {armed === "off" ? "Tap again to turn it off" : "Turn off my sync"}
          </button>
        </div>
      )}
    </div>
  );
}
