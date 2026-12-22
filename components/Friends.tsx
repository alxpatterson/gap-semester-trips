"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanUsername, whereLine, type FriendPerson, type FriendsReply } from "@/lib/friends";
import { localToday } from "@/lib/logic";
import { DeleteButton, Face } from "./ui";

/**
 * The Friends tab: people you've added by username or email, the country each is in today and how
 * many they've been to. Both sides have to agree first. Nothing here depends on the open trip.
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
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const off = busy || !online;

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
        <h2>Friends</h2>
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
          Once you&apos;re friends, you each see the country the other is in today and how many they&apos;ve been to, along with name, photo and
          email. Trips and bookings stay private.
        </p>

        {data.incoming.length > 0 && (
          <>
            <h3>Wants to be friends</h3>
            <ul className="friend-list">
              {data.incoming.map((p) => (
                <li key={p.id} className="friend">
                  <div className="friend-row">
                    <Person p={p} sub={p.email} />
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
                  <Person p={f} sub={whereLine(f)} here={f.here.length > 0} />
                  <span className="friend-count">
                    <b>{f.been}</b> {f.been === 1 ? "country" : "countries"}
                  </span>
                </button>
                {open === f.id && (
                  <div className="friend-more">
                    <span>
                      {f.username && `@${f.username} · `}
                      {f.email}
                    </span>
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

      <Username sb={sb} me={me} username={data.username} off={off} reload={reload} toast={toast} />
    </div>
  );
}

function Person({ p, sub, here }: { p: FriendPerson; sub: string; here?: boolean }) {
  return (
    <span className="friend-who">
      <span className="avatar" aria-hidden="true">
        <Face profile={{ display_name: p.name, photo: p.photo }} email={p.email} />
      </span>
      <span className="friend-text">
        <b>{p.name}</b>
        <span className={here ? "here" : undefined}>{sub}</span>
      </span>
    </span>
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
    <section className="panel">
      <h2>Your username</h2>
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
