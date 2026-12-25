"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fromBase64, ticketFileName, ticketsToDrop } from "@/lib/tickets";
import type { Ticket } from "@/lib/types";
import { drawPdf } from "./ticketFiles";
import { dropTickets, keepTicket, keptTickets, readTicket, type TicketCopy } from "./ticketStore";
import { DeleteButton, Skeleton } from "./ui";

/** Off until 0023 has run. `read` is the plans whose tickets were just read from the server: none, in an offline copy. */
export type Tickets = { on: boolean; rows: Ticket[]; read: string[] };
export const NO_TICKETS: Tickets = { on: false, rows: [], read: [] };

/** Every ticket on these plans, without the files. `before` is what's shown if they can't be read this time. */
export async function loadTickets(sb: SupabaseClient, planIds: string[], before: Tickets | undefined): Promise<Tickets> {
  const { data, error } = await sb.from("tickets").select("*").in("plan_id", planIds).order("created_at");
  if (!error) return { on: true, rows: data as Ticket[], read: planIds };
  // No such table: the migration hasn't run. Anything else is a bad moment, and mustn't lose the list
  // just before the phone goes offline with it.
  if (error.code === "42P01" || error.code === "PGRST205") return NO_TICKETS;
  return { ...(before ?? NO_TICKETS), read: [] };
}

/** `saved` opens with no signal; `saving` is on its way; `failed` will be tried again on the next load. */
export type CopyState = "saved" | "saving" | "failed";

/**
 * Keeps this device's copies in step with the tickets: fetches the ones it lacks, one at a time, and
 * drops those that were removed or are no longer shown to this person.
 */
export function useTicketCopies(sb: SupabaseClient, tickets: Tickets, memberOf: string[], online: boolean) {
  const [copies, setCopies] = useState<Record<string, CopyState>>({});
  const latest = useRef({ tickets, memberOf, online });
  const running = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);

  const sweep = useCallback(async () => {
    again.current = true;
    if (running.current) return;
    running.current = true;
    const mark = (id: string, s: CopyState) => mounted.current && setCopies((c) => (c[id] === s ? c : { ...c, [id]: s }));
    try {
      while (again.current && mounted.current) {
        again.current = false;
        const { tickets, memberOf, online } = latest.current;
        let kept = await keptTickets();
        const drop = ticketsToDrop(kept, tickets.rows, tickets.read, tickets.read.length ? memberOf : []);
        if (drop.length) {
          await dropTickets(drop);
          kept = kept.filter((k) => !drop.includes(k.id));
        }
        const info = new Map(kept.map((k) => [k.id, k]));
        const todo = tickets.rows.filter((t) => !info.get(t.id)?.ready);
        if (mounted.current)
          setCopies(Object.fromEntries(tickets.rows.map((t) => [t.id, info.get(t.id)?.ready ? "saved" : online ? "saving" : "failed"] as const)));
        if (!online) continue;
        for (const t of todo) {
          // Something changed meanwhile: start over with the new list.
          if (again.current || !mounted.current) break;
          try {
            let copy = info.has(t.id) ? await readTicket(t.id) : undefined;
            if (!copy) {
              const { data, error } = await sb.from("ticket_files").select("data").eq("plan_id", t.plan_id).eq("ticket_id", t.id).single();
              if (error) throw error;
              const bytes = fromBase64(data.data as string).buffer;
              copy = { id: t.id, plan_id: t.plan_id, data: bytes, ...(t.type === "image/jpeg" ? { pages: [bytes], pageCount: 1 } : {}) };
              // Kept before its pages are drawn, so losing signal halfway doesn't fetch it twice.
              await keepTicket(copy, !!copy.pages);
            }
            if (!copy.pages) await keepTicket({ ...copy, ...(await drawPdf(copy.data)) }, true);
            mark(t.id, "saved");
          } catch {
            mark(t.id, "failed");
          }
        }
      }
    } catch {
      // No storage on this device (a private window): tickets still open while online.
      if (mounted.current) setCopies(Object.fromEntries(latest.current.tickets.rows.map((t) => [t.id, "failed"] as const)));
    } finally {
      running.current = false;
    }
  }, [sb]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    latest.current = { tickets, memberOf, online };
    sweep();
  }, [tickets, memberOf, online, sweep]);

  return copies;
}

const STATE: Record<CopyState, string> = { saved: "Saved on this device", saving: "Saving to this device…", failed: "Not saved on this device" };

function FileIcon() {
  return (
    <span className="tile c-file" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" />
      </svg>
    </span>
  );
}

/** The tickets on one booking, under its details. */
export function TicketList({
  tickets,
  copies,
  onOpen,
  onAdd,
}: {
  tickets: Ticket[];
  copies: Record<string, CopyState>;
  onOpen: (id: string) => void;
  /** Absent when this person can't add one: view only, or offline. */
  onAdd?: (files: File[]) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!tickets.length && !onAdd) return null;
  return (
    <>
      <div className="section-t">Tickets</div>
      {!!tickets.length && (
        <div className="trip-bk">
          {tickets.map((t) => (
            <button key={t.id} onClick={() => onOpen(t.id)}>
              <FileIcon />
              <span className="n">
                <span className="ttl">{t.name}</span>
                <span className="sub">{STATE[copies[t.id] ?? "saving"]}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {onAdd && (
        <div className="row-actions">
          <input
            ref={input}
            type="file"
            accept="application/pdf,image/*"
            multiple
            hidden
            aria-label="Ticket files"
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = ""; // so picking the same file again still counts as a change
              if (!files.length) return;
              setBusy(true);
              await onAdd(files);
              setBusy(false);
            }}
          />
          <button className="btn small" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "Adding…" : "+ Ticket"}
          </button>
        </div>
      )}
    </>
  );
}

/** One ticket, as large as the sheet allows. Read from this device's copy, so it needs no signal. */
export function TicketView({
  sb,
  ticket,
  state,
  onRemove,
  toast,
}: {
  sb: SupabaseClient;
  ticket: Ticket;
  state: CopyState | undefined;
  onRemove?: () => void;
  toast: (m: string) => void;
}) {
  // Null: there's no copy to show. Undefined: still looking.
  const [copy, setCopy] = useState<TicketCopy | null | undefined>(undefined);
  const [urls, setUrls] = useState<string[]>([]);
  const [zoomed, setZoomed] = useState(false);
  const { id, plan_id, type } = ticket;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const kept = await readTicket(id).catch(() => undefined);
      if (cancelled) return;
      if (kept?.pages) return setCopy(kept);
      if (state !== "failed") return; // on its way; this runs again when it lands
      // Keeping it didn't work, so show it from the server without keeping it.
      try {
        let data = kept?.data;
        if (!data) {
          const res = await sb.from("ticket_files").select("data").eq("plan_id", plan_id).eq("ticket_id", id).single();
          if (res.error) throw res.error;
          data = fromBase64(res.data.data as string).buffer;
        }
        const drawn = type === "application/pdf" ? await drawPdf(data).catch(() => ({ pages: [], pageCount: 0 })) : { pages: [data], pageCount: 1 };
        if (!cancelled) setCopy({ id, plan_id, data, ...drawn });
      } catch {
        if (!cancelled) setCopy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sb, id, plan_id, type, state]);

  useEffect(() => {
    const made = (copy?.pages ?? []).map((p) => URL.createObjectURL(new Blob([p], { type: "image/jpeg" })));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [copy]);

  const share = async (data: ArrayBuffer) => {
    const file = new File([data], ticketFileName(ticket), { type });
    // A phone's share sheet can print it, save it to Files or send it on. A computer just downloads it.
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if ((e as DOMException | null)?.name !== "AbortError") toast("Couldn't share the file.");
      }
      return;
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  return (
    <>
      {copy === undefined && <Skeleton rows={4} />}
      {copy === null && <p className="empty">This ticket isn&apos;t saved on this device, and it can&apos;t be downloaded right now. It will be saved the next time the app is open with signal.</p>}
      {copy && !copy.pages?.length && <p className="empty">This PDF can&apos;t be shown here. Save the file to open it in another app.</p>}
      {urls.length > 0 && (
        <button className={`ticket-pages ${zoomed ? "zoomed" : ""}`} aria-label={zoomed ? "Zoom out" : "Zoom in"} onClick={() => setZoomed(!zoomed)}>
          {urls.map((u, i) => (
            <img key={u} src={u} alt={urls.length > 1 ? `${ticket.name}, page ${i + 1}` : ticket.name} />
          ))}
        </button>
      )}
      {copy && !!copy.pages?.length && (copy.pageCount ?? 0) > copy.pages.length && (
        <p className="fine">
          The first {copy.pages.length} of {copy.pageCount} pages. The file has them all.
        </p>
      )}
      {(copy || onRemove) && (
        <div className="row-actions">
          {copy && (
            <button className="btn small" onClick={() => share(copy.data)}>
              Save or share file
            </button>
          )}
          {onRemove && <DeleteButton label="Remove" onConfirm={onRemove} />}
        </div>
      )}
    </>
  );
}
