/**
 * Tickets on bookings (0023): the pure half. What counts as a ticket, what to call it, and which of
 * the copies on this device should go. Reading files and drawing them is in components/ticketFiles.ts,
 * and keeping them on the device in components/ticketStore.ts.
 */
import type { Ticket, TicketType } from "./types";

/** The same limit the database has. A photo is shrunk well below it; a PDF is kept as it is. */
export const MAX_TICKET_BYTES = 5 * 1024 * 1024;

/**
 * Whether a file is a PDF, from its first bytes: a phone's file picker can leave the type blank or
 * wrong. The header may come after some junk, within the first kilobyte. Anything else has to open as
 * a picture, which is redrawn, so nothing that could run as part of the app is ever kept.
 */
export function isPdf(bytes: Uint8Array): boolean {
  const sig = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  for (let i = 0; i < Math.min(bytes.length - 4, 1024); i++) if (sig.every((b, j) => bytes[i + j] === b)) return true;
  return false;
}

/** A name to show, from the file's: no ending, no underscores. A photo's says nothing, so it's a "Ticket". */
export function ticketName(file: string): string {
  const name = file
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[_\s]+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  return !name || /^(img|image|photo|dsc|pxl|screenshot|screen shot)?[-\s\d.()]*(at [\d.: ]+([ap]m)?)?$/i.test(name) ? "Ticket" : name;
}

const ENDING: Record<TicketType, string> = { "application/pdf": "pdf", "image/jpeg": "jpg" };

/** What the file is called when it's shared or saved out of the app. */
export const ticketFileName = (t: Pick<Ticket, "name" | "type">) => `${t.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Ticket"}.${ENDING[t.type]}`;

// In pieces, because a whole file as arguments to one call is too many for the browser.
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  const s = atob(data);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

type Kept = Pick<Ticket, "id" | "plan_id">;

/**
 * Which copies on this device should go: tickets removed or no longer shown to this person, and those
 * of trips they've left. A plan that wasn't read just now says nothing about its tickets, so those stay.
 */
export function ticketsToDrop(kept: Kept[], current: Kept[], plansRead: string[], memberOf: string[]): string[] {
  const now = new Set(current.map((t) => t.id));
  return kept.filter((k) => (plansRead.includes(k.plan_id) ? !now.has(k.id) : memberOf.length > 0 && !memberOf.includes(k.plan_id))).map((k) => k.id);
}
