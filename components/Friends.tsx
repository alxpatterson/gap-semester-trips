"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanUsername, handle, pinOf, whereLine, type FriendPerson, type FriendsReply, type Pin, type Sharing } from "@/lib/friends";
import { localToday } from "@/lib/logic";
import { MapCanvas } from "./MapTab";
import { DeleteButton, Face } from "./ui";

/**
 * The Friends tab: people you've added by username or email, where each is today, in a list and on a
 * map, and how many countries they've been to. Both sides have to agree first, and each chooses what
 * the other sees, behind the gear in the top corner. Nothing here depends on the open trip.
 */

const KEY = "gst:friends";

/** Your friends, from the last copy at once and then from the server. Null until known to be on (0016). */
export function useFriends(sb: SupabaseClient, me: string) {
  const [data, setData] = useState<FriendsReply | null>(null);

  const load = useCallback(async () => {
    try {
      const { data: auth } = await sb.auth.getSession();
      if (!auth.session) return;
      const res = await fetch("/api/friends", {
        method: "POST",
        headers: { authorization: `Bearer ${auth.session.access_token}`, "content-type": "application/json" },
        body: JSON.stringify({ today: localToday() }),
      });
      if (!res.ok) return; // Keep what's showing.
      const reply = (await res.json()) as FriendsReply;
      setData(reply.on ? reply : null);
      try {
        // Kept with whose it is, so the next person to sign in here never sees it.
        if (reply.on) localStorage.setItem(KEY, JSON.stringify({ me, reply }));
        else localStorage.removeItem(KEY);
      } catch {}
    } catch {} // Offline.
  }, [sb, me]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { me: string; reply: FriendsReply } | null;
      if (saved?.me === me) setData(saved.reply);
    } catch {}
    load();
    const onVisible = () => document.visibilityState === "visible" && load();
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [me, load]);

  return { data, load };
}

export default function Friends({
  sb,
  data,
  online,
  reload,
  onSettings,
  toast,
}: {
  sb: SupabaseClient;
  data: FriendsReply;
  online: boolean;
  reload: () => Promise<void>;
  onSettings: () => void;
  toast: (m: string) => void;
}) {
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const off = busy || !online;
  // `me` is missing from a copy saved before there was a map.
  const people = useMemo(() => [data.me && pinOf(data.me, true), ...data.friends.map((f) => pinOf(f))].filter((p): p is Pin => !!p), [data]);

  // Someone may have accepted since the app was opened.
  useEffect(() => {
    reload();
  }, [reload]);

  const act = async (fn: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, ok: (result: unknown) => string) => {
    setBusy(true);
    const { data: result, error } = await fn();
    if (!error) await reload();
    setBusy(false);
    toast(error ? error.message : ok(result));
    return !error;
  };
  const remove = (id: string, ok: string) => act(() => sb.rpc("remove_friend", { friendship: id }), () => ok);

  return (
    <div className="friends">
      <section className="panel">
        <div className="friends-head">
          <h2>Friends</h2>
          <button className="btn icon ghost" aria-label="Friends settings" title="Friends settings" onClick={onSettings}>
            <GearIcon />
          </button>
        </div>
        <form
          className="friend-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => sb.rpc("add_friend", { who }), (r) => (r === "friends" ? "You're friends" : "Request sent"))) setWho("");
          }}
        >
          <input
            aria-label="Username or email"
            placeholder="Username or email"
            required
            maxLength={254}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={who}
            onChange={(e) => setWho(e.target.value)}
          />
          <button className="btn primary" disabled={off}>
            Add friend
          </button>
        </form>
        <p className="fine">
          Once you&apos;re friends, you each see where the other is today and how many countries they&apos;ve been to, as far as they choose to
          share it, along with name, username and photo. Trips and bookings stay private.
        </p>

        {data.incoming.length > 0 && (
          <>
            <h3>Wants to be friends</h3>
            <ul className="friend-list">
              {data.incoming.map((p) => (
                <li key={p.id} className="friend">
                  <div className="friend-row">
                    <Person p={p} />
                    <span className="row-actions tight">
                      <button className="btn small primary" disabled={off} onClick={() => act(() => sb.rpc("accept_friend", { friendship: p.id }), () => `You and ${p.name} are friends`)}>
                        Accept
                      </button>
                      <button className="btn small" disabled={off} onClick={() => remove(p.id, "Request declined")}>
                        Decline
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {data.friends.length > 0 ? (
          <ul className="friend-list">
            {data.friends.map((f) => (
              <li key={f.id} className="friend">
                <button className="friend-row" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
                  <Person p={f} where={whereLine(f)} here={f.here.length > 0} />
                  {f.been !== null && (
                    <span className="friend-count">
                      <b>{f.been}</b> {f.been === 1 ? "country" : "countries"}
                    </span>
                  )}
                </button>
                {open === f.id && (
                  <div className="friend-more">
                    <DeleteButton label="Remove" disabled={off} onConfirm={() => remove(f.id, `${f.name} removed`)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">No friends yet. Add someone above, and they&apos;ll show here once they accept.</p>
        )}

        {data.outgoing.length > 0 && (
          <>
            <h3>Waiting for an answer</h3>
            <ul className="friend-list">
              {data.outgoing.map((o) => (
                <li key={o.id} className="friend">
                  <div className="friend-row">
                    <span className="friend-label">{o.label}</span>
                    <button className="btn small" disabled={off} onClick={() => remove(o.id, "Request cancelled")}>
                      Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="fine">They&apos;ll see your request on their own Friends tab. The app doesn&apos;t email them.</p>
          </>
        )}
      </section>

      <section className="panel">
        <h2>Where everyone is</h2>
        <MapCanvas visits={NONE} selected={null} onPick={nothing} people={people} />
        <p className="fine">
          {people.length
            ? "Today, going by trip dates. Someone sharing only their country stands in the middle of it."
            : "Nobody is on a trip today, or sharing where they are."}
        </p>
      </section>
    </div>
  );
}

/** What the gear opens: what friends see of you, and the username they add you by. */
export function FriendsSettings({
  sb,
  me,
  data,
  online,
  reload,
  toast,
}: {
  sb: SupabaseClient;
  me: string;
  data: FriendsReply;
  online: boolean;
  reload: () => Promise<void>;
  toast: (m: string) => void;
}) {
  return (
    <>
      {data.sharing && <SharingChoices sb={sb} me={me} sharing={data.sharing} seenAs={whereLine(data.me)} off={!online} reload={reload} toast={toast} />}
      <Username sb={sb} me={me} username={data.username} off={!online} reload={reload} toast={toast} />
    </>
  );
}

function GearIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-2.9-1.08l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.09 14H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.28-2.8l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.28l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.91 10H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function Person({ p, where, here }: { p: FriendPerson; where?: string; here?: boolean }) {
  return (
    <span className="friend-who">
      <span className="avatar" aria-hidden="true">
        <Face profile={{ display_name: p.name, photo: p.photo }} email={p.name} />
      </span>
      <span className="friend-text">
        <b>{p.name}</b>
        <span>{handle(p)}</span>
        {where && <span className={here ? "here" : undefined}>{where}</span>}
      </span>
    </span>
  );
}

// Kept out here so the map gets the same ones every time and has nothing to redraw.
const NONE: never[] = [];
const nothing = () => {};

const CHOICES: { key: keyof Sharing; column: string; label: string; hint: string }[] = [
  { key: "country", column: "share_country", label: "The country I'm in", hint: "Off, you're not on their map at all" },
  { key: "city", column: "share_city", label: "The city I'm in", hint: "When your trip names one" },
  { key: "count", column: "share_count", label: "How many countries I've been to", hint: "Just the number" },
];

/** What your friends get to see of you. Each tick saves by itself. */
function SharingChoices({
  sb,
  me,
  sharing,
  seenAs,
  off,
  reload,
  toast,
}: {
  sb: SupabaseClient;
  me: string;
  sharing: Sharing;
  seenAs: string;
  off: boolean;
  reload: () => Promise<void>;
  toast: (m: string) => void;
}) {
  // The box just tapped, shown as it will be while it saves.
  const [saving, setSaving] = useState<Partial<Sharing> | null>(null);
  const now = { ...sharing, ...saving };
  return (
    <section className="friends-set">
      <h3>What friends see</h3>
      <ul className="share-list">
        {CHOICES.map(({ key, column, label, hint }) => {
          const moot = key === "city" && !now.country;
          return (
            <li key={key}>
              <label>
                <input
                  type="checkbox"
                  checked={now[key] && !moot}
                  disabled={off || !!saving || moot}
                  onChange={async (e) => {
                    const on = e.target.checked;
                    setSaving({ [key]: on });
                    const { error } = await sb.from("profiles").upsert({ email: me, [column]: on }, { onConflict: "email" });
                    if (!error) await reload();
                    setSaving(null);
                    toast(error ? `Couldn't save: ${error.message}` : on ? "Shared with friends" : "No longer shared");
                  }}
                />
                <span>
                  <b>{label}</b>
                  <span>{moot ? "Needs your country shared" : hint}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="fine">Friends see you as: {seenAs}. Your name, username and photo always show.</p>
    </section>
  );
}

/** Your own username: what friends type to add you without knowing your email. */
function Username({
  sb,
  me,
  username,
  off,
  reload,
  toast,
}: {
  sb: SupabaseClient;
  me: string;
  username: string | null;
  off: boolean;
  reload: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <section className="friends-set">
      <h3>Your username</h3>
      {username && !editing ? (
        <div className="friend-row">
          <span className="friend-label">@{username}</span>
          <button className="btn small" disabled={off} onClick={() => setEditing(true)}>
            Change
          </button>
        </div>
      ) : (
        <form
          className="friend-add"
          onSubmit={async (e) => {
            e.preventDefault();
            const next = cleanUsername(String(new FormData(e.currentTarget).get("username") ?? ""));
            if (!next) return toast("Use 3–20 letters, numbers or underscores");
            setBusy(true);
            const { error } = await sb.from("profiles").upsert({ email: me, username: next }, { onConflict: "email" });
            if (!error) await reload();
            setBusy(false);
            if (error) return toast(error.code === "23505" ? "That username is taken" : `Couldn't save: ${error.message}`);
            toast(`You're @${next}`);
            setEditing(false);
          }}
        >
          <input name="username" aria-label="Your username" placeholder="Pick a username" required maxLength={21} autoCapitalize="none" autoCorrect="off" spellCheck={false} defaultValue={username ?? ""} />
          <button className="btn primary" disabled={off || busy}>
            Save
          </button>
          {editing && (
            <button className="btn" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
        </form>
      )}
      <p className="fine">Friends can add you with this instead of your email.</p>
    </section>
  );
}
