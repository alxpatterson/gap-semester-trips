import { COUNTRIES, projectLonLat } from "./countries";
import { dayStops } from "./logic";
import { countriesOfTrip, countryName, countryVisits } from "./places";
import type { City } from "./spots";
import type { CountryMark, MemberRole, PlanKind, Profile, Trip } from "./types";

/** Where someone is and has been, before they've had their say in what friends see. */
export type Whereabouts = {
  /** Country codes: usually one; several when today's trip names several. */
  here: string[];
  city: City | null;
  /** On a trip today, even if its country couldn't be read. */
  travelling: boolean;
  been: number;
};

/** What someone has ticked for friends to see (0017). A city is never shown without its country. */
export type Sharing = { country: boolean; city: boolean; count: boolean };

/** All a friend learns about someone's travels. Trips themselves never leave the server. */
export type Shared = Omit<Whereabouts, "been"> & {
  /** They've chosen not to say where they are. */
  hidden: boolean;
  /** Null when they've chosen not to say. */
  been: number | null;
};

export type FriendPerson = { id: string; name: string; username: string | null; /** Only while they have no username to go by. */ email: string | null; photo: string | null };
export type Friend = FriendPerson & Shared;
export type FriendsReply = {
  on: boolean;
  username: string | null;
  /** You, exactly as your friends see you. */
  me: FriendPerson & Shared;
  /** What you share; null until the choice exists (0017). */
  sharing: Sharing | null;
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
export function whereabouts(trips: Trip[], marks: CountryMark[], today: string, cityToday: (now: Trip[]) => City | null = () => null): Whereabouts {
  const real = trips.filter((t) => t.status !== "idea");
  const stops = dayStops(real, today);
  const now = stops[stops.length - 1] ?? [];
  const { visits } = countryVisits(real, today, marks);
  return {
    here: [...new Set(now.flatMap(countriesOfTrip))],
    city: cityToday(now),
    travelling: now.length > 0,
    been: visits.filter((v) => v.status === "been" || v.status === "now").length,
  };
}

/** Someone's choices, with what stood before there were any: country and count, but no city. */
export const sharingOf = (p: Pick<Profile, "share_country" | "share_city" | "share_count"> | undefined): Sharing => ({
  country: p?.share_country ?? true,
  city: p?.share_city ?? false,
  count: p?.share_count ?? true,
});

/** Take out everything they haven't ticked. Run on the server, so it never reaches a friend's phone. */
export function shareOnly(w: Whereabouts, s: Sharing): Shared {
  const been = s.count ? w.been : null;
  if (!s.country) return { here: [], city: null, travelling: false, hidden: true, been };
  return { ...w, city: s.city ? w.city : null, hidden: false, been };
}

export function whereLine({ here, city, travelling, hidden }: Pick<Shared, "here" | "city" | "travelling" | "hidden">): string {
  if (hidden) return "Location not shared";
  if (here.length) return `In ${city ? `${city.name}, ` : ""}${here.map(countryName).join(" / ")}`;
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

// ---------- People on the map ----------

export type Pin = { id: string; name: string; photo: string | null; me?: boolean; x: number; y: number };

const POINTS = new Map(COUNTRIES.map((c) => [c.code, c] as const));

/** Where on the map someone goes: their city if they share it, else the middle of the country. */
export function pinOf(p: Pick<Friend, "id" | "name" | "photo" | "here" | "city">, me = false): Pin | null {
  const country = POINTS.get(p.here[0]);
  const at = p.city?.at ? projectLonLat(p.city.at.lon, p.city.at.lat) : country;
  return at ? { id: p.id, name: me ? "You" : p.name, photo: p.photo, me, x: at.x, y: at.y } : null;
}

/** How many people stand side by side before the rest go on a row above. */
const PER_ROW = 3;

/**
 * People too close together to draw apart, grouped to stand side by side. `gap` is how close that
 * is, in the same units as the pins. Zooming in shrinks it, so a group splits up by itself.
 */
export function groupPins(pins: Pin[], gap: number): { x: number; y: number; rows: Pin[][] }[] {
  const groups: Pin[][] = [];
  for (const p of pins) {
    const near = groups.find((g) => Math.abs(g[0].x - p.x) < gap && Math.abs(g[0].y - p.y) < gap);
    if (near) near.push(p);
    else groups.push([p]);
  }
  return groups.map((g) => ({
    x: g.reduce((sum, p) => sum + p.x, 0) / g.length,
    y: g.reduce((sum, p) => sum + p.y, 0) / g.length,
    rows: Array.from({ length: Math.ceil(g.length / PER_ROW) }, (_, i) => g.slice(i * PER_ROW, (i + 1) * PER_ROW)),
  }));
}
