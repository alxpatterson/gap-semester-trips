/**
 * The plan as CSV for a Google Sheet: /sheet/<token>.csv, read by =IMPORTDATA() in a tab.
 *
 * Same credential as the calendar feed (plans.calendar_token): Google's servers fetch it with no
 * cookie, so the token in the URL is all there is. Replacing the calendar link in Trip settings
 * replaces this one too, and the sheet's formula then needs the new link.
 *
 * `?view=days` gives the same plan one day per row instead, and `?view=bookings` the bookings alone,
 * each for a tab of its own.
 *
 * Read-only, service key, one plan — what /calendar/<token>.ics can already see, plus to-dos, less any
 * booking hidden from a member (0022): the sheet is shared, and nothing says which of them is looking.
 */
import { createClient } from "@supabase/supabase-js";
import { bookingsCsv, daysCsv, sheetCsv, withoutHidden, type HiddenBooking } from "@/lib/sheet";
import type { Booking, Task, Trip } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw ?? "").replace(/\.csv$/i, "");
  if (!/^[0-9a-f]{32,128}$/.test(token)) return text("Not found", 404);

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return text("The sheet feed isn't configured on this server", 500);
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const plan = await sb.from("plans").select("*").eq("calendar_token", token).maybeSingle();
  if (plan.error) return text("Couldn't read the trip", 500);
  if (!plan.data) return text("Not found", 404);

  const [trips, bookings, tasks, hidden] = await Promise.all([
    sb.from("trips").select("*").eq("plan_id", plan.data.id),
    sb.from("bookings").select("*").eq("plan_id", plan.data.id),
    sb.from("tasks").select("*").eq("plan_id", plan.data.id),
    sb.from("hidden_bookings").select("trip_id,booking_id").eq("plan_id", plan.data.id),
  ]);
  // An error, never a list with things missing. Not knowing what is hidden is a reason to show
  // nothing, not everything.
  if (trips.error || bookings.error || tasks.error || hidden.error) return text("Couldn't read the trip", 500);

  const p = plan.data as { name: string; start_date?: string | null; end_date?: string | null };
  const updatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const view = new URL(req.url).searchParams.get("view");
  const rows = { planName: p.name, trips: (trips.data ?? []) as Trip[], bookings: withoutHidden((bookings.data ?? []) as Booking[], (hidden.data ?? []) as HiddenBooking[]), updatedAt };
  const body =
    view === "days"
      ? daysCsv({ ...rows, plan: p })
      : view === "bookings"
        ? bookingsCsv(rows)
        : sheetCsv({ ...rows, tasks: (tasks.data ?? []) as Task[] });

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "cache-control": "private, max-age=300",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
