import type { SupabaseClient } from "@supabase/supabase-js";
import { isPdf, MAX_TICKET_BYTES, ticketName, toBase64 } from "@/lib/tickets";
import type { TicketType } from "@/lib/types";
import type { TicketCopy } from "./ticketStore";

/** Enough to scan a code from a photo of a whole page. */
const MAX_PIXELS = 4_000_000;
/** Pages drawn of a long PDF; the file itself still has them all. */
const MAX_PAGES = 20;
const PAGE_WIDTH = 1600;

const jpeg = (canvas: HTMLCanvasElement) =>
  new Promise<ArrayBuffer>((resolve, reject) => canvas.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error("Can't draw this picture"))), "image/jpeg", 0.92));

/** Redrawn like the profile photos: smaller, in a format every phone opens, and without where it was taken. */
async function redrawn(file: File): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { naturalWidth: w, naturalHeight: h } = img;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx || !w || !h) throw new Error("Can't draw this picture");
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await jpeg(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Save a picked file onto a booking. Gives back this device's copy, or what went wrong in words. */
export async function addTicket(sb: SupabaseClient, planId: string, bookingId: string, file: File): Promise<{ copy: TicketCopy } | { error: string }> {
  let data: ArrayBuffer;
  let type: TicketType;
  try {
    // Only the start is read before the size is checked, so a huge file can't stall the phone.
    if (isPdf(new Uint8Array(await file.slice(0, 1100).arrayBuffer()))) {
      if (file.size > MAX_TICKET_BYTES) return { error: `${file.name} is over 5 MB. Try a screenshot of the ticket.` };
      data = await file.arrayBuffer();
      type = "application/pdf";
    } else {
      data = await redrawn(file);
      type = "image/jpeg";
    }
  } catch {
    return { error: `Couldn't read ${file.name}. Use a PDF or a picture.` };
  }
  const { data: id, error } = await sb.rpc("add_ticket", {
    p: planId,
    booking: bookingId,
    ticket_name: ticketName(file.name),
    ticket_type: type,
    ticket_size: data.byteLength,
    ticket_data: toBase64(new Uint8Array(data)),
  });
  if (error) return { error: `Couldn't save: ${error.message}` };
  return { copy: { id: id as string, plan_id: planId, data, ...(type === "image/jpeg" ? { pages: [data], pageCount: 1 } : {}) } };
}

/**
 * A PDF's pages as pictures. An iPhone can't show a PDF inside an app on the Home Screen: it opens
 * only the first page, or a screen with no way back. Drawn when the ticket is saved rather than when
 * it's opened, so opening one offline needs nothing but the pictures. Empty when the PDF can't be
 * read (a password, or damaged); throws when the reader itself couldn't load, which is worth a retry.
 */
export async function drawPdf(data: ArrayBuffer): Promise<{ pages: ArrayBuffer[]; pageCount: number }> {
  // The legacy build runs on phones a few years old. Loaded only here: it is over a megabyte.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const src = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const res = await fetch(src);
  if (!res.ok) throw new Error("The PDF reader didn't load");
  await res.arrayBuffer();
  pdfjs.GlobalWorkerOptions.workerSrc = src;
  // A copy, because the reader takes the bytes for itself.
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
  try {
    const doc = await task.promise;
    const pages: ArrayBuffer[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const own = page.getViewport({ scale: 1 });
      const scale = Math.min(PAGE_WIDTH / own.width, Math.sqrt((MAX_PIXELS * 2) / (own.width * own.height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pages.push(await jpeg(canvas));
      canvas.width = canvas.height = 0; // iOS holds on to a canvas's memory otherwise
      page.cleanup();
    }
    return { pages, pageCount: doc.numPages };
  } catch {
    return { pages: [], pageCount: 0 };
  } finally {
    task.destroy().catch(() => {});
  }
}
