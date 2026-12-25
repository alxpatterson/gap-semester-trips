import { describe, expect, it } from "vitest";
import { addressIn, countdown, dayLabel, directionsUrl, todayPlan, whereTo, type Now } from "./today";
import type { Booking } from "./types";

const bk = (x: Partial<Booking> & Pick<Booking, "id" | "type">): Booking => ({
  plan_id: "p", title: x.id, status: "booked", trip_id: null, date: null, end_date: null, time: "", arrive_time: "",
  provider: "", cost: 0, confirmation: "", link: "", notes: "", counts_in_budget: true, source: "manual", created_by: null, ...x,
});
const at = (day: string, h: number, m = 0): Now => ({ day, min: h * 60 + m });
const ids = (l: { b: Booking }[]) => l.map((x) => x.b.id);

const visa = bk({ id: "visa", type: "other", date: "2030-05-01" });
const hotel = bk({ id: "hotel", type: "stay", date: "2030-05-01", end_date: "2030-05-03", time: "15:00", title: "Grand Hotel" });
const hotel2 = bk({ id: "hotel2", type: "stay", date: "2030-05-03", end_date: "2030-05-04", time: "15:00", title: "Grand Hotel — extra night" });
const dinner = bk({ id: "dinner", type: "food", date: "2030-05-02", time: "17:00" });
const show = bk({ id: "show", type: "activity", date: "2030-05-02", time: "19:30" });
const train = bk({ id: "train", type: "train", date: "2030-05-04", time: "11:31", arrive_time: "14:49" });
const all = [train, show, dinner, hotel2, hotel, visa];

describe("todayPlan", () => {
  it("looks ahead to the first booking before a trip starts", () => {
    const p = todayPlan(all, at("2030-04-28", 9));
    expect(p.next?.b.id).toBe("hotel");
    expect(countdown(p.next!, at("2030-04-28", 9))).toBe("in 3 days");
    expect(p.later).toEqual([]);
  });
  it("never leads with an untimed 'other', but lists it for the day", () => {
    const p = todayPlan(all, at("2030-05-01", 8));
    expect(p.next?.b.id).toBe("hotel");
    expect(ids(p.later)).toEqual(["visa"]);
  });
  it("keeps a booking next for a while after it starts, then moves on", () => {
    expect(todayPlan(all, at("2030-05-02", 17, 30)).next?.b.id).toBe("dinner");
    const p = todayPlan(all, at("2030-05-02", 18));
    expect(p.next?.b.id).toBe("show");
    expect(p.later).toEqual([]);
    expect(p.tonight.map((b) => b.id)).toEqual(["hotel"]);
  });
  it("keeps a journey next until it arrives", () => {
    const p = todayPlan(all, at("2030-05-04", 14));
    expect(p.next?.b.id).toBe("train");
    expect(countdown(p.next!, at("2030-05-04", 14))).toBe("under way");
    expect(todayPlan(all, at("2030-05-04", 15)).next).toBeNull();
  });
  it("keeps an overnight journey next after midnight", () => {
    const red = bk({ id: "red", type: "flight", date: "2030-06-01", time: "22:00", arrive_time: "06:30" });
    expect(todayPlan([red], at("2030-06-02", 3)).next?.b.id).toBe("red");
  });
  it("shows a check-out only when really leaving the hotel", () => {
    expect(todayPlan(all, at("2030-05-03", 9)).later).toEqual([]);
    expect(todayPlan(all, at("2030-05-04", 9)).later.map((x) => [x.b.id, x.checkOut])).toEqual([["hotel2", true]]);
  });
  it("lists tomorrow without repeating what's next", () => {
    expect(ids(todayPlan(all, at("2030-05-01", 20)).tomorrow)).toEqual(["show"]);
    expect(ids(todayPlan(all, at("2030-05-01", 8)).tomorrow)).toEqual(["dinner", "show"]);
  });
  it("shows a several-day event on each of its days", () => {
    const fest = bk({ id: "fest", type: "activity", date: "2030-07-01", end_date: "2030-07-03" });
    expect(ids(todayPlan([fest], at("2030-07-02", 22)).later)).toEqual(["fest"]);
  });
});

describe("countdown and dayLabel", () => {
  it("counts hours and minutes on the day", () => {
    const x = todayPlan([dinner], at("2030-05-02", 14, 50)).next!;
    expect(countdown(x, at("2030-05-02", 14, 50))).toBe("in 2 h 10 min");
    expect(countdown(x, at("2030-05-02", 16))).toBe("in 1 h");
    expect(countdown(x, at("2030-05-02", 17, 10))).toBe("10 min ago");
  });
  it("names the day", () => {
    expect(dayLabel("2030-05-02", "2030-05-02")).toBe("Today");
    expect(dayLabel("2030-05-03", "2030-05-02")).toBe("Tomorrow");
    expect(dayLabel("2030-05-04", "2030-05-02")).toBe("Sat, May 4");
  });
});

describe("addressIn", () => {
  it.each([
    ["Check in 3pm May 1. 10 Baker Street, NW1 6XE. Cancel by 11pm.", "10 Baker Street, NW1 6XE"],
    ["Table for 2. 5 Stable Street, Granary Square, about 10 min walk.", "5 Stable Street, Granary Square"],
    ["Queue at 58 Brewer St. Arrive around 5pm.", "58 Brewer St"],
    ["Row E seats 10 and 11, Lyric Theatre, 29 Shaftesbury Avenue. Two tickets.", "29 Shaftesbury Avenue"],
    ["Table for 2 at 107 Rue de Sevres, 75006. Nothing prepaid.", "107 Rue de Sevres, 75006"],
    ["Jazz club. 5 rue de la Huchette, 75005. Pay at the door.", "5 rue de la Huchette, 75005"],
    ["Breakfast. 25 Place des Vosges, 75003.", "25 Place des Vosges, 75003"],
    ["Lunch at Via dei Neri, 74, Firenze. Closed Mondays.", "Via dei Neri, 74, Firenze"],
    ["Rooms at Hauptstraße 12, 10827 Berlin", "Hauptstraße 12, 10827 Berlin"],
  ])("reads %s", (notes, address) => expect(addressIn(notes)).toBe(address));
  it.each([
    "",
    "2 nights, 1 Superior double room, 2 adults. Paid 14 Dec.",
    "Start at Place des Vosges and drift toward rue des Rosiers for lunch.",
    "Coach 6: seat 5. Arrives Thu Dec 31, 12:20 PM.",
    "Ten minutes from 10 Baker Street.",
  ])("finds none in %j", (notes) => expect(addressIn(notes)).toBe(""));
});

describe("whereTo", () => {
  const uk = { place: "London, UK" };
  const q = (x: Partial<Booking> & Pick<Booking, "type">, place = uk) => whereTo(bk({ id: "x", ...x }), place)?.query ?? null;
  it("uses the address in the notes, with the trip's place", () => {
    expect(q({ type: "food", title: "Pie shop", notes: "58 Brewer St. Walk in." })).toBe("58 Brewer St, London, UK");
  });
  it("falls back to the name and the place", () => {
    expect(q({ type: "food", title: "Kiln, Soho (walk-in)" })).toBe("Kiln, Soho, London, UK");
    expect(q({ type: "stay", title: "The Grand, London — Jan 2 night" })).toBe("The Grand, London");
  });
  it("sends a journey to where it leaves from", () => {
    expect(q({ type: "train", title: "Eurostar: London St Pancras → Paris Gare du Nord" })).toBe("London St Pancras");
    expect(q({ type: "train", title: "Florence → Rome, Frecciarossa" })).toBe("Florence train station");
    expect(q({ type: "flight", title: "Paris (ORY) → Florence (FLR), VY6059" })).toBe("Paris ORY airport");
    expect(q({ type: "car", title: "Florence → Siena" })).toBe("Siena");
  });
  it("gives none rather than a wrong place", () => {
    expect(q({ type: "flight", title: "London → Rome" })).toBeNull(); // which airport?
    expect(q({ type: "flight", title: "Rome (FCO) → Oslo (OSL)", status: "todo" })).toBeNull();
    expect(q({ type: "stay", title: "Airbnb: alpine chalet" })).toBeNull();
    expect(q({ type: "other", title: "Travel insurance" })).toBeNull();
    expect(whereTo(bk({ id: "x", type: "food", title: "Dinner" }), undefined)).toBeNull();
  });
  it("makes a link that survives commas and accents", () => {
    expect(directionsUrl("5 rue X, Paris & co")).toBe("https://www.google.com/maps/dir/?api=1&destination=5%20rue%20X%2C%20Paris%20%26%20co");
  });
});
