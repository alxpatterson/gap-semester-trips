import { CITIES } from "./cities";
import { CITY_SPOTS } from "./city-spots";
import { citiesOfTrip, normalize } from "./places";
import type { Trip } from "./types";

/**
 * Which town someone is in, and where on the map it is. Server only (app/api/friends): it reads
 * both coordinate lists, which the browser has no other need of.
 */

export type City = { name: string; /** Null when the name is known but not where it is. */ at: { lon: number; lat: number } | null };

/** Places Natural Earth doesn't have or calls something else, by hand: longitude, latitude. */
const BY_HAND: Record<string, [number, number]> = {
  // Italy
  roma: [12.48, 41.9], firenze: [11.25, 43.78], milano: [9.19, 45.46], venezia: [12.33, 45.44], napoli: [14.25, 40.85], genova: [8.93, 44.41], lucca: [10.5, 43.84], rimini: [12.57, 44.06],
  padua: [11.88, 45.41], padova: [11.88, 45.41], "cinque terre": [9.71, 44.13], amalfi: [14.6, 40.63], "amalfi coast": [14.6, 40.63], sorrento: [14.38, 40.63], positano: [14.48, 40.63], capri: [14.24, 40.55],
  sardinia: [9.1, 40.1], sardegna: [9.1, 40.1], sicily: [14.1, 37.6], sicilia: [14.1, 37.6], tuscany: [11.2, 43.45], toscana: [11.2, 43.45], "lake como": [9.26, 46.0], brescia: [10.22, 45.54], assisi: [12.62, 43.07],
  portofino: [9.21, 44.3], matera: [16.6, 40.67], dolomites: [11.85, 46.41], cortina: [12.14, 46.54], courmayeur: [6.97, 45.79], "lake garda": [10.68, 45.6], ischia: [13.9, 40.73], taormina: [15.29, 37.85],
  viareggio: [10.25, 43.87], orvieto: [12.11, 42.72], "san gimignano": [11.04, 43.47], chianti: [11.3, 43.5],
  // France
  cannes: [7.02, 43.55], avignon: [4.81, 43.95], chamonix: [6.87, 45.92], corsica: [9.1, 42.1], corse: [9.1, 42.1], normandy: [-0.3, 49.1], normandie: [-0.3, 49.1], provence: [5.5, 43.8], "cote d azur": [7.1, 43.6], "french riviera": [7.1, 43.6], lyons: [4.84, 45.76],
  "saint tropez": [6.64, 43.27], "st tropez": [6.64, 43.27], carcassonne: [2.35, 43.21], colmar: [7.36, 48.08], "mont saint michel": [-1.51, 48.64], "loire valley": [0.7, 47.4], "val d isere": [6.98, 45.45], courchevel: [6.63, 45.42], tignes: [6.92, 45.47], meribel: [6.57, 45.4],
  antibes: [7.12, 43.58], menton: [7.5, 43.77], brittany: [-2.9, 48.2], bretagne: [-2.9, 48.2], bayonne: [-1.48, 43.49],
  // Spain and Portugal
  sevilla: [-5.98, 37.39], mallorca: [2.9, 39.6], majorca: [2.9, 39.6], ibiza: [1.43, 38.91], tenerife: [-16.6, 28.3], "gran canaria": [-15.6, 27.95], "canary islands": [-15.6, 28.3], canaries: [-15.6, 28.3], girona: [2.82, 41.98], segovia: [-4.12, 40.94], menorca: [4.1, 39.95],
  lanzarote: [-13.6, 29.0], fuerteventura: [-14.0, 28.4], "costa brava": [3.1, 41.85], "costa del sol": [-4.7, 36.5], ronda: [-5.16, 36.74], formentera: [1.45, 38.7], sitges: [1.81, 41.24], benidorm: [-0.13, 38.54],
  lisboa: [-9.14, 38.72], oporto: [-8.61, 41.15], algarve: [-8.2, 37.1], madeira: [-16.95, 32.75], azores: [-25.5, 37.8], sintra: [-9.39, 38.8], cascais: [-9.42, 38.7], nazare: [-9.07, 39.6], albufeira: [-8.25, 37.09], "douro valley": [-7.55, 41.16],
  // Britain and Ireland
  cornwall: [-4.9, 50.4], "lake district": [-3.1, 54.5], "st andrews": [-2.8, 56.34], durham: [-1.58, 54.78], canterbury: [1.08, 51.28], windsor: [-0.61, 51.48], cotswolds: [-1.8, 51.85], "isle of skye": [-6.2, 57.3], skye: [-6.2, 57.3], snowdonia: [-3.9, 52.95], stirling: [-3.94, 56.12], derry: [-7.31, 55.0],
  gatwick: [-0.19, 51.15], heathrow: [-0.45, 51.47], stansted: [0.24, 51.89], dingle: [-10.27, 52.14], "ring of kerry": [-9.9, 51.9], "cliffs of moher": [-9.43, 52.97], howth: [-6.07, 53.39],
  // Germany, the Low Countries, the Alps
  munchen: [11.58, 48.14], muenchen: [11.58, 48.14], koeln: [6.96, 50.94], duesseldorf: [6.78, 51.23], nuernberg: [11.08, 49.45], "black forest": [8.2, 48.3], bavaria: [11.5, 48.9], bayern: [11.5, 48.9], garmisch: [11.1, 47.49], rothenburg: [10.18, 49.38], aachen: [6.08, 50.78], berchtesgaden: [13.0, 47.63],
  "den haag": [4.3, 52.08], delft: [4.36, 52.01], leiden: [4.49, 52.16], keukenhof: [4.55, 52.27], "zaanse schans": [4.82, 52.47], texel: [4.8, 53.05], bruxelles: [4.35, 50.85], brussel: [4.35, 50.85], ghent: [3.72, 51.05], leuven: [4.7, 50.88], ostend: [2.92, 51.22], mechelen: [4.48, 51.03],
  zuerich: [8.54, 47.37], geneve: [6.14, 46.2], berne: [7.45, 46.95], lucerne: [8.31, 47.05], interlaken: [7.86, 46.69], zermatt: [7.75, 46.02], "st moritz": [9.84, 46.5], grindelwald: [8.04, 46.62], montreux: [6.91, 46.43], lauterbrunnen: [7.91, 46.59], davos: [9.83, 46.8], verbier: [7.23, 46.1], gstaad: [7.29, 46.47], jungfraujoch: [7.98, 46.55],
  wien: [16.37, 48.21], hallstatt: [13.65, 47.56], kitzbuhel: [12.39, 47.45], "st anton": [10.27, 47.13], "zell am see": [12.8, 47.33], wachau: [15.42, 48.37],
  // Central Europe and the Balkans
  praha: [14.44, 50.08], "cesky krumlov": [14.32, 48.81], "karlovy vary": [12.87, 50.23], pilsen: [13.38, 49.75], warszawa: [21.01, 52.23], cracow: [19.94, 50.06], zakopane: [19.95, 49.3], auschwitz: [19.2, 50.03], torun: [18.6, 53.01], sopot: [18.56, 54.44], malbork: [19.03, 54.04], "lake balaton": [17.7, 46.85],
  hvar: [16.44, 43.17], rovinj: [13.64, 45.08], istria: [13.9, 45.2], plitvice: [15.62, 44.88], korcula: [17.13, 42.96], makarska: [17.02, 43.3], trogir: [16.25, 43.52], brac: [16.65, 43.32], bled: [14.11, 46.37], "lake bled": [14.11, 46.37], piran: [13.57, 45.53], bohinj: [13.86, 46.28], postojna: [14.21, 45.78],
  bucuresti: [26.1, 44.43], cluj: [23.6, 46.77], transylvania: [24.5, 46.2], sighisoara: [24.79, 46.22], bran: [25.37, 45.52], bansko: [23.49, 41.84], "veliko tarnovo": [25.63, 43.08], "sunny beach": [27.71, 42.69], beograd: [20.46, 44.81], kotor: [18.77, 42.42], budva: [18.84, 42.29], tivat: [18.7, 42.43], durmitor: [19.03, 43.13], perast: [18.7, 42.49],
  tirane: [19.82, 41.33], saranda: [20.0, 39.88], ksamil: [20.0, 39.77], ohrid: [20.8, 41.12], "high tatras": [20.13, 49.17], tatras: [20.13, 49.17],
  // Greece, Turkey, Malta, Cyprus
  athina: [23.73, 37.98], santorini: [25.43, 36.42], mykonos: [25.33, 37.45], crete: [24.9, 35.2], kreta: [24.9, 35.2], heraklion: [25.13, 35.34], rhodes: [28.22, 36.43], corfu: [19.92, 39.62], kerkyra: [19.92, 39.62], naxos: [25.38, 37.1], paros: [25.15, 37.08], zakynthos: [20.9, 37.79], zante: [20.9, 37.79], milos: [24.43, 36.74], meteora: [21.63, 39.71], chania: [24.02, 35.51], ios: [25.28, 36.72], syros: [24.94, 37.44], lefkada: [20.71, 38.83], kefalonia: [20.5, 38.18], nafplio: [22.8, 37.57], delphi: [22.5, 38.48], peloponnese: [22.3, 37.5], skiathos: [23.49, 39.16], samos: [26.97, 37.76], antiparos: [25.08, 37.04],
  cappadocia: [34.83, 38.64], kapadokya: [34.83, 38.64], goreme: [34.83, 38.64], bodrum: [27.43, 37.03], fethiye: [29.12, 36.62], pamukkale: [29.12, 37.92], marmaris: [28.27, 36.86], kas: [29.64, 36.2], ephesus: [27.34, 37.94], dalaman: [28.8, 36.77],
  gozo: [14.25, 36.05], sliema: [14.5, 35.91], mdina: [14.4, 35.89], "st julians": [14.49, 35.92], comino: [14.34, 36.01], limassol: [33.04, 34.68], larnaca: [33.63, 34.92], "ayia napa": [34.0, 34.99], protaras: [34.06, 35.01],
  // The north
  copenhagen: [12.57, 55.68], kopenhagen: [12.57, 55.68], skagen: [10.58, 57.72], billund: [9.11, 55.73], gothenburg: [11.97, 57.71], abisko: [18.83, 68.35], gotland: [18.5, 57.5], lapland: [20.2, 67.8], lund: [13.19, 55.7], svalbard: [15.6, 78.2], longyearbyen: [15.64, 78.22], lofoten: [13.6, 68.2], geiranger: [7.2, 62.1], flam: [7.11, 60.86], trolltunga: [6.74, 60.12], preikestolen: [6.19, 58.99],
  "lapland finland": [26.5, 67.9], levi: [24.8, 67.8], vik: [-19.01, 63.42], "blue lagoon": [-22.45, 63.88], "golden circle": [-20.3, 64.3], jokulsarlon: [-16.21, 64.05], husavik: [-17.34, 66.04], saaremaa: [22.5, 58.4], jurmala: [23.77, 56.97], sigulda: [24.85, 57.15], trakai: [24.93, 54.64], nida: [21.0, 55.3],
  // South-east Asia
  "koh samui": [100.0, 9.51], samui: [100.0, 9.51], "koh phangan": [100.03, 9.74], "koh tao": [99.84, 10.1], pai: [98.44, 19.36], pattaya: [100.88, 12.93], railay: [98.84, 8.01], "koh lanta": [99.08, 7.6], "koh phi phi": [98.78, 7.74], "phi phi": [98.78, 7.74], "ao nang": [98.82, 8.03], "koh chang": [102.33, 12.06], "khao sok": [98.53, 8.92], "koh yao": [98.6, 8.1], isaan: [103.5, 16.0],
  "ho chi minh": [106.7, 10.78], saigon: [106.7, 10.78], "hoi an": [108.33, 15.88], danang: [108.22, 16.06], "ha long": [107.08, 20.95], halong: [107.08, 20.95], "halong bay": [107.1, 20.9], sapa: [103.84, 22.34], "phu quoc": [103.97, 10.22], dalat: [108.44, 11.94], "mui ne": [108.29, 10.93], "mekong delta": [105.8, 10.0], "cat ba": [107.05, 20.73], "phong nha": [106.28, 17.59],
  angkor: [103.87, 13.41], "angkor wat": [103.87, 13.41], sihanoukville: [103.52, 10.61], kep: [104.32, 10.48], "koh rong": [103.25, 10.72], "luang prabang": [102.13, 19.89], "vang vieng": [102.45, 18.92], pakse: [105.8, 15.12], "don det": [105.92, 13.98], "si phan don": [105.9, 14.0], "luang namtha": [101.4, 21.0],
  bagan: [94.86, 21.17], "inle lake": [96.91, 20.55], ngapali: [94.32, 18.41], langkawi: [99.8, 6.35], "cameron highlands": [101.38, 4.47], perhentian: [102.75, 5.92], tioman: [104.17, 2.8], sarawak: [113.5, 2.5], sabah: [116.8, 5.4],
  bali: [115.13, -8.4], java: [110.0, -7.3], ubud: [115.26, -8.51], canggu: [115.14, -8.65], seminyak: [115.16, -8.69], uluwatu: [115.09, -8.83], sanur: [115.26, -8.69], jogja: [110.37, -7.8], lombok: [116.3, -8.6], "gili islands": [116.05, -8.35], "gili trawangan": [116.04, -8.35], komodo: [119.45, -8.55], "labuan bajo": [119.89, -8.49], "raja ampat": [130.6, -0.5], "nusa penida": [115.54, -8.73], sumatra: [101.5, -0.5], "lake toba": [98.8, 2.65], bromo: [112.95, -7.94], sulawesi: [120.5, -2.0],
  palawan: [118.7, 9.8], "el nido": [119.4, 11.18], boracay: [121.93, 11.97], coron: [120.2, 12.0], siargao: [126.05, 9.86], bohol: [124.1, 9.85], makati: [121.02, 14.55], banaue: [121.06, 16.92],
  // California's San Jose, which on its own means Costa Rica's
  "san jose california": [-121.89, 37.34], "san jose ca": [-121.89, 37.34], "san jose usa": [-121.89, 37.34], "san jose united states": [-121.89, 37.34],
  // The rest of Asia and the Middle East
  peking: [116.39, 39.91], "xi an": [108.94, 34.34], zhangjiajie: [110.48, 29.12], tibet: [89.0, 31.0], yangshuo: [110.49, 24.78], "great wall": [116.57, 40.43], kowloon: [114.17, 22.32], lantau: [113.94, 22.27], "tsim sha tsui": [114.17, 22.3], taroko: [121.5, 24.17], jiufen: [121.84, 25.11], kenting: [120.8, 21.95],
  nara: [135.8, 34.69], okinawa: [127.8, 26.4], hakone: [139.02, 35.23], takayama: [137.25, 36.15], nikko: [139.6, 36.75], "mount fuji": [138.73, 35.36], fuji: [138.73, 35.36], niseko: [140.69, 42.8], shibuya: [139.7, 35.66], shinjuku: [139.7, 35.69], miyajima: [132.32, 34.3], kamakura: [139.55, 35.32], beppu: [131.49, 33.28], hakuba: [137.86, 36.7], naoshima: [133.99, 34.46], ishigaki: [124.16, 24.34],
  bombay: [72.88, 19.08], bangalore: [77.59, 12.97], goa: [74.0, 15.4], "taj mahal": [78.04, 27.17], kerala: [76.4, 10.4], calcutta: [88.36, 22.57], madras: [80.27, 13.08], rishikesh: [78.27, 30.09], ladakh: [77.6, 34.15], cochin: [76.27, 9.93], darjeeling: [88.26, 27.04], mysore: [76.64, 12.3], jaisalmer: [70.91, 26.91], hampi: [76.46, 15.33], manali: [77.19, 32.24], pushkar: [74.55, 26.49], alleppey: [76.34, 9.5], munnar: [77.06, 10.09],
  "everest base camp": [86.85, 28.0], annapurna: [83.87, 28.53], chitwan: [84.35, 27.53], lukla: [86.73, 27.69], nagarkot: [85.52, 27.72], ella: [81.05, 6.87], sigiriya: [80.76, 7.96], negombo: [79.84, 7.21], mirissa: [80.46, 5.95], unawatuna: [80.25, 6.01], "nuwara eliya": [80.77, 6.95], "arugam bay": [81.84, 6.84], yala: [81.5, 6.37],
  petra: [35.44, 30.33], "wadi rum": [35.42, 29.58], aqaba: [35.01, 29.53], eilat: [34.95, 29.56], "dead sea": [35.45, 31.5], khiva: [60.36, 41.38], maafushi: [73.49, 3.94], alula: [37.92, 26.61],
  // Australia, New Zealand, the Pacific
  uluru: [131.04, -25.34], "ayers rock": [131.04, -25.34], "airlie beach": [148.72, -20.27], whitsundays: [148.95, -20.25], "great barrier reef": [146.8, -17.5], tasmania: [146.6, -42.0], noosa: [153.09, -26.4], "fraser island": [153.1, -25.2], "margaret river": [115.07, -33.95], "great ocean road": [143.5, -38.68], "blue mountains": [150.31, -33.71], "kangaroo island": [137.2, -35.8], bondi: [151.27, -33.89], daintree: [145.42, -16.17], "coober pedy": [134.75, -29.01],
  "milford sound": [167.9, -44.65], hobbiton: [175.68, -37.87], "franz josef": [170.18, -43.39], "bay of islands": [174.1, -35.25], tongariro: [175.57, -39.2], "abel tasman": [173.0, -40.93], nadi: [177.42, -17.78], denarau: [177.38, -17.77], mamanuca: [177.1, -17.65], yasawa: [177.4, -16.95], tahiti: [-149.45, -17.65], "bora bora": [-151.74, -16.5], moorea: [-149.83, -17.54], rarotonga: [-159.78, -21.23],
  // The Americas
  nyc: [-73.98, 40.75], "new york city": [-73.98, 40.75], washington: [-77.04, 38.9], "washington dc": [-77.04, 38.9], hawaii: [-155.6, 19.7], yosemite: [-119.54, 37.75], yellowstone: [-110.6, 44.5], "palo alto": [-122.14, 37.44], brooklyn: [-73.95, 40.65], aspen: [-106.82, 39.19], maui: [-156.35, 20.8], "park city": [-111.5, 40.65], "big sur": [-121.8, 36.27], napa: [-122.29, 38.3], "lake tahoe": [-120.04, 39.1], "cape cod": [-70.2, 41.7], zion: [-113.0, 37.3], sedona: [-111.76, 34.87],
  "quebec city": [-71.21, 46.81], whistler: [-122.96, 50.12], "niagara falls": [-79.07, 43.09], "mont tremblant": [-74.6, 46.12], cdmx: [-99.13, 19.43], tulum: [-87.46, 20.21], "playa del carmen": [-87.07, 20.63], "san miguel de allende": [-100.74, 20.91], "los cabos": [-109.7, 23.05], "chichen itza": [-88.57, 20.68], holbox: [-87.38, 21.52], sayulita: [-105.44, 20.87],
  rio: [-43.2, -22.91], iguazu: [-54.44, -25.69], iguacu: [-54.44, -25.69], paraty: [-44.71, -23.22], buzios: [-41.88, -22.75], "iguazu falls": [-54.44, -25.69], "el chalten": [-72.89, -49.33], atacama: [-68.2, -22.91], "san pedro de atacama": [-68.2, -22.91], "torres del paine": [-73.0, -51.0], "easter island": [-109.35, -27.12], "rapa nui": [-109.35, -27.12], pucon: [-71.96, -39.28],
  "machu picchu": [-72.55, -13.16], "sacred valley": [-72.1, -13.3], galapagos: [-90.5, -0.7], "salar de uyuni": [-67.5, -20.13], "punta cana": [-68.37, 18.58], varadero: [-81.25, 23.15], habana: [-82.37, 23.13], "caye caulker": [-88.02, 17.74],
  // Africa
  chefchaouen: [-5.27, 35.17], essaouira: [-9.77, 31.51], merzouga: [-4.01, 31.1], ouarzazate: [-6.91, 30.92], taghazout: [-9.71, 30.54], "sharm el sheikh": [34.33, 27.92], sharm: [34.33, 27.92], dahab: [34.51, 28.5], "marsa alam": [34.89, 25.07], joburg: [28.04, -26.2], kruger: [31.5, -24.0], stellenbosch: [18.86, -33.93], franschhoek: [19.12, -33.91], serengeti: [34.8, -2.3], kilimanjaro: [37.36, -3.07], "stone town": [39.19, -6.16], nungwi: [39.3, -5.73], "masai mara": [35.1, -1.5], "maasai mara": [35.1, -1.5], diani: [39.58, -4.28], djerba: [10.86, 33.8],
};

const MAJOR = new Map<string, [number, number]>();
for (const c of CITIES) {
  const key = `${c.code}:${normalize(c.name)}`;
  if (!MAJOR.has(key)) MAJOR.set(key, [c.lon, c.lat]);
}

export function spotOf(key: string, code: string): City["at"] {
  const p = BY_HAND[key] ?? CITY_SPOTS[key] ?? MAJOR.get(`${code}:${key}`);
  return p ? { lon: p[0], lat: p[1] } : null;
}

/** Closer than this, in degrees, and two names are one place said twice: "Ubud, Bali". */
const SAME_PLACE = 0.6;

/**
 * The one town these trips put someone in today, or null. A trip naming several ("Bangkok, Chiang
 * Mai") doesn't say which one today is, and the wrong city is worse than only the country.
 */
export function cityToday(now: Pick<Trip, "place" | "title">[]): City | null {
  const found = now.flatMap(citiesOfTrip).map((c) => ({ name: c.name, at: spotOf(c.key, c.code) }));
  const [first, ...rest] = found;
  if (!first) return null;
  const near = (c: City) => !!c.at && !!first.at && Math.hypot(c.at.lon - first.at.lon, c.at.lat - first.at.lat) < SAME_PLACE;
  return rest.every((c) => c.name === first.name || near(c)) ? first : null;
}
