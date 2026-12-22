// Regenerates lib/cities.ts: the major cities of every country, for the map to draw as it is
// zoomed into, and for lib/places.ts to place a trip by.
//
//   node scripts/build-cities.mjs
//
// Like build-world-map.mjs, nothing depends on this at build or run time: it is run by hand and
// its output is committed. Its source is Natural Earth's populated places (public domain), at a
// pinned release so a rerun gives the same file.
//
// Which cities: in every country the map can draw, its capital and its biggest cities — every one
// of at least MIN_POP people up to PER_COUNTRY of them, and never fewer than AT_LEAST, however
// small, so a small country still gets a few. Names that are ordinary English words (STOP) are
// still drawn but flagged, so the gazetteer never places a trip by them: "Victoria Station" is
// not in Canada. Names the hand-written gazetteer already has (London, Florence) need no entry
// here, because that list is read first and wins.
import { readFileSync, writeFileSync } from "node:fs";

const SOURCE =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_populated_places_simple.geojson";
const MIN_POP = 150_000;
const PER_COUNTRY = 15;
const AT_LEAST = 4;

/**
 * Names that are also everyday words, or that a Where box could mean somewhere else by. They are
 * drawn but never place a trip. Names the hand-written gazetteer has don't need to be here.
 */
const STOP = new Set([
  "victoria", "hamilton", "kingston", "springs", "phoenix", "mary", "bo", "aba", "ica", "naga", "beni",
  "hail", "lata", "luba", "linden", "david", "stanley", "rivera", "nandi", "bello", "douglas", "windsor",
  "capitol hill", "freeport", "salto", "oral", "tema", "arad", "ruse", "bata", "ibb", "jos", "taza",
  "saida", "leon", "nancy", "irvine", "colon", "santa ana", "san fernando", "san miguel", "san luis",
  "san lorenzo", "santa cruz", "santa clara", "george town", "georgetown", "luxor", "gao", "wau", "yei",
  "nema", "lae",
]);

/** Natural Earth's spellings that read oddly in English, or are simply wrong. */
const RENAME = {
  "Washington, D.C.": "Washington",
  "Ṭarābulus": "Tripoli",
  Shenyeng: "Shenyang",
  København: "Copenhagen",
  Ōsaka: "Osaka",
  Kōbe: "Kobe",
  Kitakyūshū: "Kitakyushu",
  Antwerpen: "Antwerp",
  Göteborg: "Gothenburg",
  Århus: "Aarhus",
  Luzern: "Lucerne",
  Nürnberg: "Nuremberg",
  Lemosos: "Limassol",
  Larnaka: "Larnaca",
  Patra: "Patras",
  Pizen: "Plzeň",
  Louangphrabang: "Luang Prabang",
  Pakxe: "Pakse",
  Liepaga: "Liepāja",
  Banghazi: "Benghazi",
  "Nur-Sultan": "Astana",
  Icel: "Mersin",
  Oostanay: "Kostanay",
  Chattogram: "Chittagong",
  Haora: "Howrah",
  "St. Petersburg": "Saint Petersburg",
  "Mt. Hagen": "Mount Hagen",
  "Bur Said": "Port Said",
};

/** Natural Earth's own codes for a few places, against the ISO codes lib/countries.ts uses. */
const CODE_FIX = { SDS: "SSD", KOS: "XKX", SAH: "ESH", PSX: "PSE" };

// ---------- Which countries the map can draw ----------
const countriesTs = readFileSync(new URL("../lib/countries.ts", import.meta.url), "utf8");
const drawn = new Set([...countriesTs.matchAll(/^\s+\["([A-Z]{3})", "/gm)].map((m) => m[1]));

// ---------- Source ----------
const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`Natural Earth: ${res.status}`);
const places = (await res.json()).features.map((f) => f.properties);

const normalize = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const byCountry = new Map();
for (const p of places) {
  const code = CODE_FIX[p.adm0_a3] ?? p.adm0_a3;
  if (!drawn.has(code) || !p.name) continue;
  const list = byCountry.get(code) ?? [];
  // Natural Earth has stray double spaces and the odd invisible mark in its names.
  const raw = p.name.replace(/[\u200e\u200f]/g, "").replace(/\s+/g, " ").trim();
  const name = RENAME[raw] ?? raw;
  list.push({
    name,
    key: normalize(name),
    code,
    lon: Math.round(p.longitude * 100) / 100,
    lat: Math.round(p.latitude * 100) / 100,
    pop: p.pop_max,
    capital: p.adm0cap === 1,
  });
  byCountry.set(code, list);
}

const picked = [];
for (const [, list] of byCountry) {
  list.sort((a, b) => Number(b.capital) - Number(a.capital) || b.pop - a.pop);
  const seen = new Set();
  let n = 0;
  for (const c of list) {
    if (n >= PER_COUNTRY) break;
    if (!c.capital && n >= AT_LEAST && c.pop < MIN_POP) break;
    if (!c.key || seen.has(c.key)) continue;
    seen.add(c.key);
    picked.push(c);
    n++;
  }
}

// Most important first, which is also the order lib/places.ts reads them in — so where two
// countries share a name, the capital or the bigger city is the one a trip is placed by.
const cities = picked.sort((a, b) => Number(b.capital) - Number(a.capital) || b.pop - a.pop);

const esc = (s) => JSON.stringify(s);
const rows = cities.map((c) => `  [${esc(c.name)}, "${c.code}", ${c.lon}, ${c.lat}, ${c.pop}${c.capital ? ", 1" : ""}],`);

writeFileSync(
  new URL("../lib/cities.ts", import.meta.url),
  `// Generated by scripts/build-cities.mjs — do not edit by hand.
//
// The major cities of every country the map can draw, each country's capital and its biggest
// cities, most important first: the order the map gives them room in as it is zoomed into.
// Only components/WorldMap.tsx imports this, so it loads with the map and never with the calendar.
// The names alone, for placing a trip, are in lib/city-names.ts.
//
// Source: Natural Earth 1:10m populated places, v5.1.2 (public domain).

export type City = { name: string; code: string; lon: number; lat: number; pop: number; capital: boolean };

const ROWS: [name: string, code: string, lon: number, lat: number, pop: number, capital?: 1][] = [
${rows.join("\n")}
];

export const CITIES: City[] = ROWS.map(([name, code, lon, lat, pop, capital]) => ({ name, code, lon, lat, pop, capital: capital === 1 }));
`,
);

// The names a trip can be placed by: one country per name, the first (most important) to claim it,
// and none of the everyday words. Grouped by country, the same shape as the hand-written list.
const claimed = new Set();
const names = new Map();
for (const c of cities) {
  if (STOP.has(c.key) || claimed.has(c.key)) continue;
  claimed.add(c.key);
  names.set(c.code, [...(names.get(c.code) ?? []), c.name]);
}
const lines = [...names]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([code, list]) => `  ${code}: ${esc(list.join(", "))},`);

writeFileSync(
  new URL("../lib/city-names.ts", import.meta.url),
  `// Generated by scripts/build-cities.mjs — do not edit by hand.
//
// The names of the cities in lib/cities.ts, by country, for lib/places.ts to place a trip by.
// They come after the hand-written gazetteer, which wins wherever the two disagree, and they count
// only in a Where box. A name two countries share is listed under the capital or the bigger city.
//
// Source: Natural Earth 1:10m populated places, v5.1.2 (public domain).

export const MAJOR_CITIES: Record<string, string> = {
${lines.join("\n")}
};
`,
);
// Where the hand-written gazetteer's towns are, for putting a friend on the map (lib/spots.ts). Names
// Natural Earth lacks are filled in by hand there; a bigger place wins a name used twice.
const placesTs = readFileSync(new URL("../lib/places.ts", import.meta.url), "utf8");
const gazetteer = placesTs.slice(placesTs.indexOf("const CITIES:"), placesTs.indexOf("const ONLY_IN_WHERE"));
const spots = new Map();
for (const p of places) {
  const code = CODE_FIX[p.adm0_a3] ?? p.adm0_a3;
  for (const n of [p.name, p.nameascii, ...(p.namealt ?? "").split("|")]) {
    const key = n && `${code}:${normalize(n)}`;
    if (key && !(spots.get(key)?.pop_max >= p.pop_max)) spots.set(key, p);
  }
}
const spotRows = [];
for (const [, code, list] of gazetteer.matchAll(/^  ([A-Z]{3}): "(.*)",$/gm))
  for (const name of list.split(",").map(normalize)) {
    const p = spots.get(`${code}:${name}`);
    if (p) spotRows.push(`  ${esc(name)}: [${p.longitude.toFixed(2)}, ${p.latitude.toFixed(2)}],`);
  }
writeFileSync(
  new URL("../lib/city-spots.ts", import.meta.url),
  `// Generated by scripts/build-cities.mjs — do not edit by hand.
//
// Longitude and latitude of the towns in lib/places.ts's hand-written gazetteer. Only lib/spots.ts
// imports this, on the server.
//
// Source: Natural Earth 1:10m populated places, v5.1.2 (public domain).

export const CITY_SPOTS: Record<string, [lon: number, lat: number]> = {
${[...new Set(spotRows)].join("\n")}
};
`,
);
console.log(`${cities.length} cities in ${new Set(cities.map((c) => c.code)).size} countries, ${claimed.size} names`);
