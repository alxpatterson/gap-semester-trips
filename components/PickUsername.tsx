"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { cleanUsername, suggestUsername } from "@/lib/friends";

/** Whose account on this device has a username, or put it off: nobody is asked twice. */
const KEY = "gst:username";
const settled = (me: string) => {
  try {
    return localStorage.getItem(KEY) === me;
  } catch {
    return false;
  }
};
const settle = (me: string) => {
  try {
    localStorage.setItem(KEY, me);
  } catch {}
};

/**
 * Asks for a name and username the first time someone signs in, before anything else, since those
 * are what their friends see. Only ever a prompt: offline, or if the profile can't be read, the app
 * opens as usual.
 */
export default function PickUsername({ sb, session, children }: { sb: SupabaseClient; session: Session; children: ReactNode }) {
  const me = (session.user.email ?? "").toLowerCase();
  const [ask, setAsk] = useState<boolean | null>(() => (settled(me) || !navigator.onLine ? false : null));
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const googleName = String(session.user.user_metadata?.full_name ?? session.user.user_metadata?.name ?? "");

  useEffect(() => {
    if (ask !== null) return;
    let cancelled = false;
    sb.from("profiles")
      .select("display_name,username")
      .eq("email", me)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) return setAsk(false);
        if (data?.username) {
          settle(me);
          return setAsk(false);
        }
        const known = (data?.display_name || googleName).slice(0, 40);
        setName(known);
        setUsername(suggestUsername(known));
        setAsk(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sb, me, ask, googleName]);

  if (ask === null) return null;
  if (!ask) return <>{children}</>;

  const done = () => {
    settle(me);
    setAsk(false);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const clean = cleanUsername(username);
    if (!clean) return setError("A username is 3–20 letters, numbers or underscores.");
    if (!name.trim()) return setError("Add your name, so friends know it's you.");
    setBusy(true);
    setError("");
    const { error } = await sb.from("profiles").upsert({ email: me, display_name: name.trim(), username: clean }, { onConflict: "email" });
    setBusy(false);
    if (error) return setError(error.code === "23505" ? "That username is taken. Try another." : `Couldn't save: ${error.message}`);
    done();
  };

  return (
    <main className="center">
      <div className="card">
        <h1>Pick a username</h1>
        <p>Friends see your name and username, and can add you with the username instead of your email.</p>
        <form className="f" onSubmit={save}>
          <label>
            Your name
            <input required maxLength={40} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Username
            <input
              required
              maxLength={21}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          {error && <p role="alert" style={{ color: "var(--alert)" }}>{error}</p>}
          <button className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Continue"}
          </button>
        </form>
        <button className="btn ghost small" disabled={busy} onClick={done}>
          Not now
        </button>
      </div>
    </main>
  );
}
