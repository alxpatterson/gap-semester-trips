import type { SupabaseClient } from "@supabase/supabase-js";

export type CalendarReply = {
  /** The calendar set up on the server shows this trip, and is yours. */
  on: boolean;
  /** Whether saves to this trip have any calendar to update. */
  push?: boolean;
  /** You can connect a calendar of your own. */
  connect?: boolean;
  /** Your connected calendar: whether it shows this trip, and whether that's because friends share it. */
  mine?: { shown: boolean; shared: boolean };
  error?: string;
  result?: { added: number; changed: number; removed: number; total: number };
};

/** Plans the server has said no Google calendar shows, so their saves stop asking until the app is reopened. */
const off = new Set<string>();

async function request(sb: SupabaseClient, path: string, init: RequestInit) {
  const { data } = await sb.auth.getSession();
  if (!data.session) return null;
  return fetch(path, { ...init, headers: { ...init.headers, authorization: `Bearer ${data.session.access_token}` } });
}

async function ask(sb: SupabaseClient, planId: string, method: "POST" | "PUT" | "DELETE", query = ""): Promise<CalendarReply> {
  const res = await request(sb, `/api/gcal?plan=${planId}${query}`, {
    method,
    // Finishes even if the app is closed straight after a save.
    keepalive: true,
  });
  if (!res) return { on: false };
  const reply = (await res.json()) as CalendarReply;
  if (res.ok && reply.push === false) off.add(planId);
  return { ...reply, on: !!reply.on };
}

export const googleCalendarStatus = (sb: SupabaseClient, planId: string) => ask(sb, planId, "POST", "&status=1");
export const syncGoogleCalendar = async (sb: SupabaseClient, planId: string): Promise<CalendarReply> =>
  off.has(planId) ? { on: false } : ask(sb, planId, "POST");
export const showOnMyCalendar = (sb: SupabaseClient, planId: string, show: boolean) => ask(sb, planId, show ? "PUT" : "DELETE");

let caughtUp = false;
/** Once each time the app opens: picks up trips you were added to or taken off, and anything a save missed. */
export async function catchUpMyCalendar(sb: SupabaseClient, planId: string) {
  if (caughtUp) return;
  caughtUp = true;
  await ask(sb, planId, "POST", "&mine=1");
}

/** Leaves for Google's page, which comes back to the app with ?gcal=. Returns only if that failed. */
export async function connectGoogleCalendar(sb: SupabaseClient, planId: string): Promise<string> {
  const res = await request(sb, "/api/gcal/connect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ plan: planId, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
  const body = (await res?.json()) as { url?: string; error?: string } | undefined;
  if (!body?.url) return body?.error ?? "Couldn't start. Try again.";
  window.location.assign(body.url);
  return "";
}

export async function disconnectGoogleCalendar(sb: SupabaseClient): Promise<{ cleared?: boolean; error?: string }> {
  const res = await request(sb, "/api/gcal/connect", { method: "DELETE" });
  return res ? await res.json() : { error: "Sign in first" };
}

/** What to say when Google sends someone back. */
export const CONNECT_OUTCOME: Record<string, string> = {
  connected: "Google Calendar connected. Your trips are on their way.",
  cancelled: "Google Calendar wasn't connected.",
  unticked: "Google Calendar wasn't connected: its box has to be ticked on Google's page.",
  failed: "Couldn't connect Google Calendar. Try again.",
};
