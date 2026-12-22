import { describe, expect, it } from "vitest";
import { cleanUsername, groupPins, handle, pinOf, shareOnly, sharingOf, suggestUsername, travelsOn, whereabouts, whereLine, type Pin } from "./friends";
import { COUNTRIES, MAP_WIDTH, projectLonLat } from "./countries";
import { CITIES } from "./cities";
import { knownPlaces } from "./places";
import { cityToday, spotOf } from "./spots";
import type { CountryMark, Trip } from "./types";

const trip = (place: string, start: string | null, end: string | null, more: Partial<Trip> = {}): Trip => ({
  plan_id: "p", id: place, title: "", kind: "weekend", status: "booked", start_date: start, end_date: end, place, schengen: false, notes: "", source: "", created_by: null, ...more,
});
const mark = (code: string, m: CountryMark["mark"]): CountryMark => ({ plan_id: "p", code, mark: m, created_by: "" });

const base = trip("Florence", "2027-01-05", "2027-03-15", { kind: "base" });
const paris = trip("Paris", "2027-02-05", "2027-02-07");

describe("whereabouts", () => {
  it("is the base on an ordinary day", () => {
    expect(whereabouts([base, paris], [], "2027-02-01")).toMatchObject({ here: ["ITA"], travelling: true, been: 1 });
  });
  it("is the weekend rather than the base it left, from the day they leave", () => {
    expect(whereabouts([base, paris], [], "2027-02-05").here).toEqual(["FRA"]);
    expect(whereabouts([base, paris], [], "2027-02-06")).toMatchObject({ here: ["FRA"], travelling: true, been: 2 });
  });
  it("counts finished trips and countries marked been, each once, and nothing still to come", () => {
    const later = trip("Tokyo", "2027-05-01", "2027-05-09");
    expect(whereabouts([base, paris, later], [mark("FRA", "been"), mark("ESP", "been"), mark("PER", "wish")], "2027-04-01")).toMatchObject({ here: [], travelling: false, been: 3 });
  });
  it("never puts someone somewhere on the strength of an idea", () => {
    expect(whereabouts([trip("Paris", "2027-02-05", "2027-02-07", { status: "idea" })], [], "2027-02-06")).toMatchObject({ here: [], travelling: false, been: 0 });
  });
  it("doesn't claim the base when the trip away has no readable country", () => {
    const w = whereabouts([base, trip("Grandma's", "2027-02-05", "2027-02-07")], [], "2027-02-06");
    expect(w.here).toEqual([]);
    expect(whereLine({ ...w, hidden: false })).toBe("Travelling, country not given");
  });
});

it("words where someone is", () => {
  expect(whereLine({ here: ["ITA"], city: null, travelling: true, hidden: false })).toBe("In Italy");
  expect(whereLine({ here: ["THA", "VNM"], city: null, travelling: true, hidden: false })).toBe("In Thailand / Vietnam");
  expect(whereLine({ here: [], city: null, travelling: false, hidden: false })).toBe("Not travelling today");
});

it("counts only plans someone travels on", () => {
  expect(travelsOn("owner", "personal")).toBe(true);
  expect(travelsOn("editor", "group")).toBe(true);
  expect(travelsOn("viewer", "group")).toBe(false);
  expect(travelsOn("editor", "personal")).toBe(false);
});

it("cleans a username or refuses it", () => {
  expect(cleanUsername(" @Alex_P ")).toBe("alex_p");
  expect(cleanUsername("al")).toBeNull();
  expect(cleanUsername("alex p")).toBeNull();
});

it("suggests a username from a name, or nothing", () => {
  expect(suggestUsername("Zoë O'Brien")).toBe("zoe_o_brien");
  expect(suggestUsername("Maximiliana Featherstonehaugh")).toBe("maximiliana_feathers");
  expect(suggestUsername("李")).toBe("");
});

it("goes by the username, and the email only without one", () => {
  expect(handle({ username: "bo_li", email: null })).toBe("@bo_li");
  expect(handle({ username: null, email: "bo@x.com" })).toBe("bo@x.com");
});

describe("the city", () => {
  const at = (place: string, title = "") => cityToday([{ place, title }]);
  it("reads the town out of a trip, and knows where it is", () => {
    expect(at("Florence, Italy")).toEqual({ name: "Florence", at: { lon: expect.closeTo(11.25, 1), lat: expect.closeTo(43.78, 1) } });
    expect(at("", "Hoi An with Sam")?.name).toBe("Hoi An");
    expect(at("Playa del Carmen")?.name).toBe("Playa del Carmen");
  });
  it("says nothing for a country alone, or when a trip names several towns", () => {
    expect(at("Italy")).toBeNull();
    expect(at("Singapore")).toBeNull();
    expect(at("Bangkok, Chiang Mai")).toBeNull();
  });
  it("takes one place said twice as one", () => {
    expect(at("Ubud, Bali")?.name).toBe("Ubud");
    expect(at("Firenze / Florence")?.name).toBe("Firenze");
  });
  it("has every town it can place near another town of the same country", () => {
    // A slipped digit or a missing minus sign lands a long way off. How far is honestly possible
    // goes by the size of the country; islands out in the ocean are the exception.
    const REMOTE = /easter island|rapa nui|svalbard|longyearbyen|azores|hawaii|honolulu|maui|galapagos|yukon|whitehorse|alaska/;
    const far: string[] = [];
    for (const [key, code] of knownPlaces()) {
      const spot = spotOf(key, code);
      const towns = CITIES.filter((c) => c.code === code);
      if (!spot || !towns.length || REMOTE.test(key)) continue;
      const d = Math.min(...towns.map((c) => Math.hypot(c.lon - spot.lon, c.lat - spot.lat)));
      const across = Math.sqrt(COUNTRIES.find((c) => c.code === code)!.area) / (MAP_WIDTH / 360);
      if (d > 2 + 1.2 * across) far.push(`${key} ${d.toFixed(1)}`);
    }
    expect(far.join("; ")).toBe("");
  });
});

describe("what's shared", () => {
  const w = { here: ["ITA"], city: { name: "Florence", at: { lon: 11.25, lat: 43.78 } }, travelling: true, been: 4 };
  it("is the country and the count, and no city, until someone chooses", () => {
    expect(shareOnly(w, sharingOf(undefined))).toEqual({ here: ["ITA"], city: null, travelling: true, hidden: false, been: 4 });
  });
  it("leaves nothing of where they are when the country is off, even with the city on", () => {
    const s = shareOnly(w, { country: false, city: true, count: true });
    expect(s).toEqual({ here: [], city: null, travelling: false, hidden: true, been: 4 });
    expect(whereLine(s)).toBe("Location not shared");
  });
  it("adds the city and drops the count when asked", () => {
    const s = shareOnly(w, { country: true, city: true, count: false });
    expect(s.been).toBeNull();
    expect(whereLine(s)).toBe("In Florence, Italy");
  });
});

describe("people on the map", () => {
  const who = { id: "1", name: "Bo", photo: null, here: ["ITA"], city: null };
  it("stands on the city when it's shared, else in the country, and nowhere without one", () => {
    expect(pinOf({ ...who, city: { name: "Florence", at: { lon: 11.25, lat: 43.78 } } })).toMatchObject(projectLonLat(11.25, 43.78));
    expect(pinOf({ ...who, city: { name: "Somewhere", at: null } })).toMatchObject({ x: pinOf(who)!.x });
    expect(pinOf({ ...who, here: [] })).toBeNull();
  });
  it("stands people in one spot side by side, and apart once zoomed in", () => {
    const pins: Pin[] = [0, 1, 2, 3, 30].map((x) => ({ id: String(x), name: "", photo: null, x, y: 0 }));
    expect(groupPins(pins, 10).map((g) => g.rows.map((r) => r.length))).toEqual([[3, 1], [1]]);
    expect(groupPins(pins, 0.5)).toHaveLength(5);
  });
});
