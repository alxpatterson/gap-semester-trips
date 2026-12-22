import type { SupabaseClient } from "@supabase/supabase-js";

export type CalendarReply = { on: boolean; error?: string; result?: { added: number; changed: number; removed: number; total: number } };

/** Plans the server has said have no Google calendar, so their saves stop asking until the app is reopened. */
const off = new Set<string>();

async function ask(sb: SupabaseClient, planId: string, method: "GET" | "POST"): Promise<CalendarReply> {
  const { data } = await sb.auth.getSession();
  if (!data.session) return { on: false };
  const res = await fetch(`/api/gcal?plan=${planId}`, {
    method,
    headers: { authorization: `Bearer ${data.session.access_token}` },
    // Finishes even if the app is closed straight after a save.
    keepalive: true,
  });
  const reply = (await res.json()) as CalendarReply;
  if (res.ok && reply.on === false) off.add(planId);
  return { ...reply, on: !!reply.on };
}

export const googleCalendarStatus = (sb: SupabaseClient, planId: string) => ask(sb, planId, "GET");
export const syncGoogleCalendar = async (sb: SupabaseClient, planId: string): Promise<CalendarReply> =>
  off.has(planId) ? { on: false } : ask(sb, planId, "POST");
