import { describe, expect, it } from "vitest";
import { cleanUsername, handle, suggestUsername, travelsOn, whereabouts, whereLine } from "./friends";
import type { CountryMark, Trip } from "./types";

const trip = (place: string, start: string | null, end: string | null, more: Partial<Trip> = {}): Trip => ({
  plan_id: "p", id: place, title: "", kind: "weekend", status: "booked", start_date: start, end_date: end, place, schengen: false, notes: "", source: "", created_by: null, ...more,
});
const mark = (code: string, m: CountryMark["mark"]): CountryMark => ({ plan_id: "p", code, mark: m, created_by: "" });

const base = trip("Florence", "2027-01-05", "2027-03-15", { kind: "base" });
const paris = trip("Paris", "2027-02-05", "2027-02-07");

describe("whereabouts", () => {
  it("is the base on an ordinary day", () => {
    expect(whereabouts([base, paris], [], "2027-02-01")).toEqual({ here: ["ITA"], travelling: true, been: 1 });
  });
  it("is the weekend rather than the base it left, from the day they leave", () => {
    expect(whereabouts([base, paris], [], "2027-02-05").here).toEqual(["FRA"]);
    expect(whereabouts([base, paris], [], "2027-02-06")).toEqual({ here: ["FRA"], travelling: true, been: 2 });
  });
  it("counts finished trips and countries marked been, each once, and nothing still to come", () => {
    const later = trip("Tokyo", "2027-05-01", "2027-05-09");
    expect(whereabouts([base, paris, later], [mark("FRA", "been"), mark("ESP", "been"), mark("PER", "wish")], "2027-04-01")).toEqual({ here: [], travelling: false, been: 3 });
  });
  it("never puts someone somewhere on the strength of an idea", () => {
    expect(whereabouts([trip("Paris", "2027-02-05", "2027-02-07", { status: "idea" })], [], "2027-02-06")).toEqual({ here: [], travelling: false, been: 0 });
  });
  it("doesn't claim the base when the trip away has no readable country", () => {
    const w = whereabouts([base, trip("Grandma's", "2027-02-05", "2027-02-07")], [], "2027-02-06");
    expect(w.here).toEqual([]);
    expect(whereLine(w)).toBe("Travelling, country not given");
  });
});

it("words where someone is", () => {
  expect(whereLine({ here: ["ITA"], travelling: true })).toBe("In Italy");
  expect(whereLine({ here: ["THA", "VNM"], travelling: true })).toBe("In Thailand / Vietnam");
  expect(whereLine({ here: [], travelling: false })).toBe("Not travelling today");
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
