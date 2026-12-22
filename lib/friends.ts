import { dayStops } from "./logic";
import { countriesOfTrip, countryName, countryVisits } from "./places";
import type { CountryMark, MemberRole, PlanKind, Trip } from "./types";

/** All a friend learns about someone's travels. Trips themselves never leave the server. */
export type Whereabouts = {
  /** Country codes: usually one; several when today's trip names several. */
  here: string[];
  /** On a trip today, even if its country couldn't be read. */
  travelling: boolean;
  been: number;
};

export type FriendPerson = { id: string; name: string; username: string | null; /** Only while they have no username to go by. */ email: string | null; photo: string | null };
export type Friend = FriendPerson & Whereabouts;
export type FriendsReply = {
  on: boolean;
  username: string | null;
  friends: Friend[];
  incoming: FriendPerson[];
  /** People you've asked: only what you typed to ask them, since they haven't agreed to more. */
  outgoing: { id: string; label: string }[];
};

/**
 * Whether a plan's trips are this person's own travels: a plan they own, or a trip shared with them.
 * Being let into someone else's plan, often only to look, doesn't put them on it.
 */
export const travelsOn = (role: MemberRole, kind: PlanKind | undefined) => role === "owner" || (kind === "group" && role !== "viewer");

/**
 * Where someone is today and how many countries they've been to, counted as the map counts them.
 * Ideas are left out: an idea dated today is not somewhere they are. A weekend away wins over the
 * base it left, and on a day they move it's where they're going.
 */
export function whereabouts(trips: Trip[], marks: CountryMark[], today: string): Whereabouts {
  const real = trips.filter((t) => t.status !== "idea");
  const stops = dayStops(real, today);
  const now = stops[stops.length - 1] ?? [];
  const { visits } = countryVisits(real, today, marks);
  return {
    here: [...new Set(now.flatMap(countriesOfTrip))],
    travelling: now.length > 0,
    been: visits.filter((v) => v.status === "been" || v.status === "now").length,
  };
}

export function whereLine({ here, travelling }: Pick<Whereabouts, "here" | "travelling">): string {
  if (here.length) return `In ${here.map(countryName).join(" / ")}`;
  return travelling ? "Travelling, country not given" : "Not travelling today";
}

/** What sits under a friend's name: their username, or their email until they have one. */
export const handle = (p: Pick<FriendPerson, "username" | "email">) => (p.username ? `@${p.username}` : p.email ?? "");

/** A username to start from, made from a name; empty when nothing usable is left of it. */
export function suggestUsername(name: string): string {
  const plain = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return cleanUsername(plain.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20).replace(/_+$/, "")) ?? "";
}

/** A username as the database will take it, or null when it can't be one. */
export function cleanUsername(raw: string): string | null {
  const u = raw.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{3,20}$/.test(u) ? u : null;
}
