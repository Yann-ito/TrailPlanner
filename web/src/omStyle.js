/* ═══════════════════════════════════════════════════════════════
   Style de carte « Organic Maps » (thème Outdoors) pour MapLibre
   Couleurs, largeurs et tirets repris de data/styles/{default,outdoors}
   du dépôt organicmaps/organicmaps — © Organic Maps Contributors, Apache 2.0
   Un second thème (« OpenStreetMap ») utilise les mêmes données avec les
   couleurs du rendu standard d'openstreetmap.org.
═══════════════════════════════════════════════════════════════ */
import OM from "./gen/omColors.json";
import OM_SYMBOLS from "./gen/omSymbols.json";

/* Vol libre : voile et flèche (dessin propre à l'app) */
const fly = (color, arrow) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="11.300" fill="${color}" stroke="#fff" stroke-width="1.200"/><path d="M4.600 10.300C6.200 5.900 17.800 5.900 19.400 10.300 17.500 9.200 15.700 9.200 14.500 10.100 13 9 11 9 9.500 10.100 8.300 9.200 6.500 9.200 4.600 10.300z" fill="#fff"/><path d="M5.600 10.600 11 15M18.400 10.600 13 15" stroke="#fff" stroke-width=".9" fill="none"/>${arrow}</svg>`;
const SYMBOLS = {
  ...OM_SYMBOLS,
  ff_takeoff: fly("#15803D", '<path d="M12 12.600v7M9.300 15.200 12 12.500l2.700 2.700" stroke="#fff" stroke-width="1.900" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  ff_landing: fly("#1D5FBF", '<path d="M12 12.300v7M9.300 16.700 12 19.400l2.700-2.700" stroke="#fff" stroke-width="1.900" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  ff_training: fly("#B45309", '<circle cx="12" cy="16.300" r="1.900" fill="#fff"/>'),
  ff_site: fly("#5B6470", '<circle cx="12" cy="16.300" r="1.900" fill="#fff"/>'),
};

const PLANE = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 1.800c.9 0 1.500 1 1.500 2.500v4.600l8 5v2.100l-8-2.500v4.700l2.300 1.700v1.700L12 20.600l-3.800 1v-1.700l2.300-1.700v-4.700l-8 2.500v-2.100l8-5V4.300c0-1.500.6-2.500 1.500-2.500z" fill="#16161C" stroke="#fff" stroke-width="1.300" paint-order="stroke"/></svg>';

/* ── Tracés : lisibles sur tout fond, quelle que soit la couleur ──
   Trait vif, liseré blanc (ou noir si la couleur est claire), puis fin contour opposé. */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** Avive une couleur trop pâle ou trop terne pour ressortir */
export function vivid(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex ?? "")) return "#D6007A";
  const [r, g, b] = rgb(hex);
  const hi = Math.max(r, g, b); const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2; const c = hi - lo;
  if (c < 0.12) return l > 0.6 ? "#FFFFFF" : "#16161C"; // gris : franchement clair ou franchement noir
  let h = hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4;
  h *= 60;
  const s = Math.max(0.92, c / (1 - Math.abs(2 * l - 1)));
  const L = Math.min(0.52, Math.max(h > 60 && h < 200 ? 0.3 : 0.4, l));
  const a = Math.min(1, s) * Math.min(L, 1 - L);
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round((L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}
/** Couleurs du trait et de ses deux liserés */
export function traceColors(hex) {
  const color = vivid(hex);
  const [r, g, b] = rgb(color).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42;
  return { color, halo: light ? "#16161C" : "#FFFFFF", edge: light ? "#FFFFFF" : "#16161C", ink: light ? "#16161C" : color };
}
export function trackLayers(prefix, source, [w, halo, edge]) {
  const layout = { "line-cap": "round", "line-join": "round" };
  const l = (id, key, width) => ({ id: `${prefix}-${id}`, type: "line", source, layout, paint: { "line-color": ["get", key], "line-width": width } });
  return [l("edge", "edge", edge), l("halo", "halo", halo), l("line", "color", w)];
}

export const REG = ["Noto Sans Regular"];
export const BOLD = ["Noto Sans Bold"];
export const ITAL = ["Noto Sans Italic"];
/** « A1;A4 » → « A1 » : un seul numéro par cartouche */
export const SHORT_REF = ["let", "i", ["index-of", ";", ["get", "ref"]], ["case", [">", ["var", "i"], 0], ["slice", ["get", "ref"], 0, ["var", "i"]], ["get", "ref"]]];
export const NAME = ["coalesce", ["get", "name:fr"], ["get", "name:latin"], ["get", "name"]];

/* Les niveaux de zoom d'Organic Maps valent un de plus que ceux de MapLibre */
const byZoom = (...stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([z, v]) => [z - 1, v])];
const stepZoom = (first, ...stops) => ["step", ["zoom"], first, ...stops.flatMap(([z, v]) => [z - 1, v])];
const cls = (...c) => ["match", ["get", "class"], c, true, false];
const sub = (...c) => ["match", ["get", "subclass"], c, true, false];

const OUTDOORS = {
  bg: OM.background, water: OM.water, river: OM.river, waterLabel: OM.water_label,
  forest: OM.green5, meadow: OM.green1, grass: OM.green0, scrub: OM.green2, garden: OM.green0, wetland: "#B9CBAE", farmland: OM.farmland,
  rock: OM.barerock, scree: OM.scree, glacier: OM.glacier, sand: OM.beach,
  residential: null, industrial: OM.industrial, cemetery: OM.green2, sport: OM.sport2, school: OM.university, hospital: OM.hospital, retail: OM.leisure,
  building: OM.building0, buildingLine: OM.building_border0,
  motorway: OM.trunk0, trunk: OM.trunk1, primary: OM.primary1, secondary: OM.secondary0, tertiary: "#FFFFFF", minor: "#FBFBF6",
  casing: null, tunnelCasing: OM.trunk_tunnel_casing, minorEdge: "#B9B7A6",
  path: OM.path, footway: "#FFFFFF", footwayEdge: "#7C6A45", steps: OM.path, track: OM.track, cycleway: OM.cycleway, trailHalo: "#FFFDF0", trailHaloOpacity: 0.6, pathDash: [3.9, 1.7], pathHard: "#C23A0A", pathExpert: OM.path_expert,
  rail: OM.railway, railDash: OM.railway_dash, aerialway: OM.aerialway, cliff: OM.cliff, park: OM.park_label, border: OM.border_country,
  contour: OM.isoline100, contourOpacity: 1, text: OM.label_dark, textSoft: OM.label_light, halo: OM.label_halo_medium, peak: "#6B4A22",
};
const CARTO = {
  bg: "#F2EFE9", water: "#AAD3DF", river: "#AAD3DF", waterLabel: "#4D80B3",
  forest: "#ADD19E", meadow: "#CDEBB0", grass: "#CDEBB0", scrub: "#C8D7AB", garden: "#CDEBB0", wetland: "#CDE5D0", farmland: "#EEF0D5",
  rock: "#EEE5DC", scree: "#EEE5DC", glacier: "#DDECEC", sand: "#F5E9C6",
  residential: "#E0DFDF", industrial: "#EBDBE8", cemetery: "#AACBAF", sport: "#88E0BE", school: "#FFFFE5", hospital: "#FFFFE5", retail: "#FFD6D1",
  building: "#D9D0C9", buildingLine: "#B9A99C",
  motorway: "#E892A2", trunk: "#F9B29C", primary: "#FCD6A4", secondary: "#F7FABF", tertiary: "#FFFFFF", minor: "#FFFFFF",
  casing: "#A89F94", tunnelCasing: "#A89F94", minorEdge: "#B5B0A8",
  path: "#E0503C", footway: "#E0503C", footwayEdge: "#FFFFFF", steps: "#E0503C", track: "#996600", cycleway: "#0000FF", trailHalo: "#FFFFFF", trailHaloOpacity: 0.65, pathDash: [3.2, 1.5], pathHard: "#C2185B", pathExpert: "#3A0B06",
  rail: "#707070", railDash: "#FFFFFF", aerialway: "#808080", cliff: "#888888", park: "#008000", border: "#8D618B",
  contour: "#A98B65", contourOpacity: 0.8, text: "#222222", textSoft: "#555555", halo: "#FFFFFF", peak: "#D08F55",
};
export const THEMES = { outdoors: OUTDOORS, carto: CARTO };

/* ── Pictogrammes : sous-classe OpenMapTiles → symbole Organic Maps ── */
const ICONS = {
  "drinking-water": ["drinking_water", "water_point", "water_tap", "water_well", "spring"], alpine_hut: ["alpine_hut", "wilderness_hut"], shelter: ["shelter"],
  campsite: ["camp_site", "camp_pitch"], caravan_site: ["caravan_site"], picnic: ["picnic_site"], bbq: ["bbq"], viewpoint: ["viewpoint"],
  guidepost: ["guidepost", "route_marker"], map: ["map"], board: ["board"], "information-office": ["office", "information"],
  restaurant: ["restaurant", "food_court"], cafe: ["cafe"], ice_cream: ["ice_cream"], bar: ["bar"], pub: ["pub", "biergarten"], fastfood: ["fast_food"],
  hotel: ["hotel", "motel", "guest_house", "bed_and_breakfast"], hostel: ["hostel", "dormitory"], apartment: ["chalet", "apartment"],
  bus: ["bus_stop", "bus_station"], tram: ["tram_stop"], parking: ["parking"], toilets: ["toilets"], ship: ["ferry_terminal", "marina"],
  attraction: ["attraction"], museum: ["museum"], monument: ["monument", "memorial"], "archaeological-site": ["archaeological_site", "ruins", "castle", "fort"], fountain: ["fountain"],
  christian: ["christian", "chapel"], "place-of-worship": ["place_of_worship"], wayside_cross: ["wayside_cross"], wayside_shrine: ["wayside_shrine"], cemetery: ["cemetery", "grave_yard"],
  bakery: ["bakery"], supermarket: ["supermarket"], convenience: ["convenience", "general", "farm", "dairy", "deli"], pharmacy: ["pharmacy"], hospital: ["hospital"], clinic: ["clinic", "doctors"],
  bank: ["bank"], mail: ["post_office"], police: ["police"], school: ["school", "college", "university"], library: ["library"], "public-building": ["townhall"],
  fuel: ["fuel"], "charging-station": ["charging_station"], playground: ["playground"], swimming: ["swimming_pool", "swimming", "beach_resort"], theatre: ["theatre"], cinema: ["cinema"],
  zoo: ["zoo"], golf: ["golf_course", "golf", "miniature_golf"], stadium: ["stadium"], sports: ["sports_centre"], gift: ["gift"], ff_takeoff: ["ff_takeoff"], ff_landing: ["ff_landing"], ff_training: ["ff_training"], ff_site: ["ff_site"], airport: ["aerodrome"], "cable-car": ["winter_sports", "aerialway"], cave: ["cave_entrance"], waterfall: ["waterfall"],
};
export const ICON_OF = Object.fromEntries(Object.entries(ICONS).flatMap(([icon, subs]) => subs.map((s) => [s, icon])));
export const ICON_EXPR = ["match", ["get", "subclass"],
  ...Object.entries(ICONS).flatMap(([icon, subs]) => [subs, icon]),
  ["station", "halt"], ["match", ["get", "class"], "aerialway", "cable-car", "train"],
  ""];
export const HIKE = ["drinking_water", "water_point", "spring", "alpine_hut", "wilderness_hut", "shelter", "camp_site", "camp_pitch", "viewpoint", "station", "halt", "picnic_site"];
export const MINOR_POI = ["guidepost", "route_marker", "map", "board", "bus_stop", "tram_stop", "parking", "toilets", "bbq", "playground", "gift", "wayside_cross", "wayside_shrine"];
export const GENERAL = Object.keys(ICON_OF).filter((s) => !HIKE.includes(s) && !MINOR_POI.includes(s));

export const POI_LAYERS = ["fly", "poi-hike", "poi-general", "poi-minor", "extra-poi", "poi-airport", "peak", "saddle", "place-city", "place-village", "place-small", "water-name", "saved-spots"];

/** Dessine un SVG dans une image MapLibre (netteté ×3) */
async function rasterize(svg, px, ratio = 3) {
  const size = px * ratio;
  const img = new Image();
  const sized = svg.replace(/<svg([^>]*)>/, (_, a) => `<svg${a.replace(/\s(width|height)="[^"]*"/g, "")} width="${size}" height="${size}">`);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size);
}
let imagesPromise = null;
function buildImages() {
  imagesPromise ??= (async () => {
    const out = [];
    for (const [name, svg] of Object.entries(SYMBOLS)) out.push([name, await rasterize(svg, 20), 3]);
    // Triangles de falaise (Organic Maps : tirets « triangle »), pointe côté aval
    for (const [id, color] of [["cliff-outdoors", OM.cliff], ["cliff-carto", "#8A8A8A"]]) {
      const c = document.createElement("canvas");
      c.width = 24; c.height = 24;
      const ctx = c.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 10, 24, 3);
      ctx.beginPath(); ctx.moveTo(5, 13); ctx.lineTo(19, 13); ctx.lineTo(12, 23); ctx.fill();
      out.push([id, ctx.getImageData(0, 0, 24, 24), 3]);
    }
    // Flèche du sens de marche
    const c = document.createElement("canvas");
    c.width = 48; c.height = 48;
    const ctx = c.getContext("2d");
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(14, 9); ctx.lineTo(37, 24); ctx.lineTo(14, 39); ctx.lineTo(20, 24); ctx.closePath();
    ctx.strokeStyle = "#16161C"; ctx.lineWidth = 6; ctx.stroke();
    ctx.fillStyle = "#FFFFFF"; ctx.fill();
    out.push(["route-arrow", ctx.getImageData(0, 0, 48, 48), 3]);
    for (const [name, color] of Object.entries({ novice: "#1FA32B", easy: "#0B4FDB", intermediate: "#E01B22", advanced: "#14141A" })) {
      ctx.clearRect(0, 0, 48, 48);
      ctx.beginPath(); ctx.moveTo(16, 10); ctx.lineTo(33, 24); ctx.lineTo(16, 38);
      ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 12; ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.stroke();
      out.push([`piste-${name}`, ctx.getImageData(0, 0, 48, 48), 3]);
    }
    // Cartouche des numéros de route : s'étire autour du texte
    const b = document.createElement("canvas"); b.width = 60; b.height = 60;
    const bx = b.getContext("2d");
    bx.beginPath(); bx.roundRect(4, 4, 52, 52, 13); bx.fillStyle = "#FFFFFF"; bx.fill(); bx.strokeStyle = "#1A1A1A"; bx.lineWidth = 5; bx.stroke();
    out.push(["shield", bx.getImageData(0, 0, 60, 60), 3, { stretchX: [[22, 38]], stretchY: [[22, 38]], content: [9, 9, 51, 51] }]);
    out.push(["airport-plane", await rasterize(PLANE, 24), 3]);
    const d = document.createElement("canvas"); d.width = 24; d.height = 24;
    const dx = d.getContext("2d"); dx.beginPath(); dx.arc(12, 12, 9, 0, 7); dx.fillStyle = "#1F1C19"; dx.fill();
    out.push(["pylon", dx.getImageData(0, 0, 24, 24), 3]);
    return out;
  })();
  return imagesPromise;
}
/** `k` : épaisseur du cadre des cartouches (impression) */
export async function addImages(map, k = 1) {
  for (const [name, data, pixelRatio, fit] of await buildImages()) if (!map.hasImage(name)) map.addImage(name, data, { pixelRatio: fit ? pixelRatio / k : pixelRatio, ...fit });
}
export const symbolSvg = (name) => SYMBOLS[name] ?? "";

/* ── Construction du style ───────────────────────────────────── */
export function vectorLayers(themeId, { contours, hillshade, pistes, relief3d, buildings3d = true, flying, services = true }) {
  const T = THEMES[themeId];
  const L = [];
  const src = (layer) => ({ source: "omt", "source-layer": layer });
  const fill = (id, layer, filter, color, extra = {}) => color && L.push({ id, type: "fill", ...src(layer), filter, paint: { "fill-color": color, "fill-antialias": false, ...extra } });
  const line = (id, layer, filter, paint, extra = {}) => L.push({ id, type: "line", ...src(layer), filter, layout: { "line-join": "round", ...(extra.layout ?? {}) }, paint, ...(extra.minzoom ? { minzoom: extra.minzoom } : {}), ...(extra.maxzoom ? { maxzoom: extra.maxzoom } : {}) });

  L.push({ id: "background", type: "background", paint: { "background-color": T.bg } });

  /* Occupation du sol : aplats francs, sans texture */
  fill("lu-residential", "landuse", cls("residential", "suburb", "neighbourhood", "quarter"), T.residential);
  fill("lu-industrial", "landuse", cls("industrial", "railway", "quarry", "garages"), T.industrial);
  fill("lu-retail", "landuse", cls("commercial", "retail"), T.retail);
  fill("lu-school", "landuse", cls("school", "university", "college", "kindergarten"), T.school);
  fill("lu-hospital", "landuse", cls("hospital"), T.hospital);
  L.push({
    id: "landcover", type: "fill", ...src("landcover"),
    paint: {
      "fill-antialias": false,
      "fill-color": ["match", ["get", "class"],
        "wood", T.forest, "farmland", ["match", ["get", "subclass"], ["orchard", "vineyard", "plant_nursery"], T.meadow, T.farmland],
        "ice", T.glacier, "sand", T.sand, "wetland", T.wetland,
        "rock", ["match", ["get", "subclass"], "scree", T.scree, T.rock],
        ["match", ["get", "subclass"], ["meadow", "grassland", "heath", "park", "golf_course", "recreation_ground", "village_green"], T.meadow, "scrub", T.scrub, ["garden", "allotments"], T.garden, T.grass]],
    },
  });
  fill("lu-cemetery", "landuse", cls("cemetery"), T.cemetery);
  fill("lu-sport", "landuse", cls("pitch", "playground", "stadium", "track"), T.sport, { "fill-opacity": 0.9 });

  if (hillshade) {
    L.push({ id: "hillshade", type: "hillshade", source: "dem", paint: {
      "hillshade-illumination-anchor": "map", "hillshade-illumination-direction": 315, "hillshade-shadow-color": "#3F3A24", "hillshade-highlight-color": "#FFFFF2", "hillshade-accent-color": "#5B5636",
      "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 7, 0.35, 13, 0.28, 16, 0.18] } });
  }

  line("park-line", "park", ["all"], { "line-color": T.park, "line-width": byZoom([9, 0.6], [14, 1.6]), "line-opacity": 0.45 }, { minzoom: 8 });

  /* Eau */
  const notTunnel = ["!=", ["get", "brunnel"], "tunnel"];
  const flowing = ["!=", ["get", "intermittent"], 1];
  L.push({ id: "water", type: "fill", ...src("water"), filter: notTunnel, paint: { "fill-color": T.water } });
  const riverW = byZoom([10, 1.2], [12, 2], [13, 2.7], [14, 3.5], [16, 4.6], [19, 8]);
  const streamW = byZoom([12, 0.7], [13, 1.2], [14, 1.7], [16, 2.4], [19, 4]);
  line("river", "waterway", ["all", cls("river"), notTunnel], { "line-color": T.river, "line-width": riverW }, { layout: { "line-cap": "round" } });
  line("stream", "waterway", ["all", cls("stream", "canal"), notTunnel, flowing], { "line-color": T.river, "line-width": streamW, "line-opacity": byZoom([12, 0.5], [14, 1]) }, { layout: { "line-cap": "round" } });
  line("stream-dry", "waterway", ["all", cls("stream", "canal"), notTunnel, ["!", flowing]], { "line-color": T.river, "line-width": streamW, "line-dasharray": [2.6, 2.6] }, { minzoom: 12 });
  line("ditch", "waterway", ["all", cls("ditch", "drain"), notTunnel], { "line-color": themeId === "outdoors" ? OM.water_bad : T.river, "line-width": byZoom([14, 0.8], [17, 2]) }, { minzoom: 13 });

  /* Courbes de niveau */
  if (contours) {
    const cl = (id, filter, w, o, minzoom) => L.push({ id, type: "line", source: "contours", "source-layer": "contours", filter, ...(minzoom ? { minzoom } : {}), paint: { "line-color": T.contour, "line-width": w, "line-opacity": o * T.contourOpacity } });
    const lev = ["get", "level"];
    cl("contour-0", ["==", lev, 0], byZoom([12, 0.5], [16, 0.8]), 0.32);
    cl("contour-1", ["==", lev, 1], byZoom([12, 0.7], [16, 1]), 0.45);
    cl("contour-2", [">=", lev, 2], byZoom([12, 0.9], [16, 1.3]), 0.6);
  }

  line("cliff-low", "mountain_peak", cls("cliff", "earth_bank"), { "line-color": T.cliff, "line-width": 2, "line-dasharray": [0.8, 0.8], "line-opacity": 0.55 }, { minzoom: 12, maxzoom: 13.5 });
  L.push({ id: "cliff", type: "line", ...src("mountain_peak"), minzoom: 13.5, filter: cls("cliff", "earth_bank"), paint: { "line-pattern": `cliff-${themeId}`, "line-width": byZoom([14.5, 7], [17, 9], [19, 14]), "line-opacity": 0.8 } });

  /* Aérodromes */
  const strip = ["==", ["geometry-type"], "LineString"];
  fill("apron", "aeroway", ["all", ["!", strip], cls("apron", "runway", "taxiway", "helipad")], "#D3D1D8");
  line("taxiway", "aeroway", ["all", strip, cls("taxiway")], { "line-color": "#B4B4BC", "line-width": byZoom([12, 0.8], [15, 4], [18, 24]) }, { minzoom: 11 });
  line("runway", "aeroway", ["all", strip, cls("runway")], { "line-color": "#9A9CA3", "line-width": byZoom([10, 1.2], [13, 4.5], [15, 13], [18, 80]) }, { minzoom: 9 });

  L.push({ id: "building", type: "fill", ...src("building"), minzoom: 13, paint: { "fill-color": T.building, "fill-outline-color": T.buildingLine, "fill-opacity": relief3d && buildings3d ? 0 : byZoom([14, 0.5], [15.5, 1]) } });

  /* Routes */
  const MINOR = ["minor", "service"];
  const cwidth = (z1, z2) => [z1, z2];
  const roadW = (k = 0) => ["interpolate", ["exponential", 1.45], ["zoom"],
    5, ["match", ["get", "class"], "motorway", 1 + k, "trunk", 0.8 + k, 0],
    9, ["match", ["get", "class"], "motorway", 2.4 + k, "trunk", 2 + k, "primary", 1.6 + k, "secondary", 1 + k, "tertiary", 0.6 + k, 0],
    12, ["match", ["get", "class"], "motorway", 3.6 + k, "trunk", 3.2 + k, "primary", 3 + k, "secondary", 2.5 + k, "tertiary", 2 + k, "minor", 1.1 + k, 0.5 + k],
    14, ["match", ["get", "class"], ["motorway", "trunk"], 5.5 + k, "primary", 5 + k, "secondary", 4.6 + k, "tertiary", 4 + k, "minor", 3 + k, 1.5 + k],
    18, ["match", ["get", "class"], ["motorway", "trunk"], 24 + k, "primary", 22 + k, "secondary", 20 + k, "tertiary", 18 + k, "minor", 15 + k, 7 + k]];
  const roads = cls("motorway", "trunk", "primary", "secondary", "tertiary", ...MINOR);
  const noDrive = ["!", sub("driveway")];
  const color = ["match", ["get", "class"], "motorway", T.motorway, "trunk", T.trunk, "primary", T.primary, "secondary", T.secondary, "tertiary", T.tertiary, T.minor];
  const open = ["all", roads, notTunnel, noDrive];
  line("road-tunnel-case", "transportation", ["all", roads, ["!", notTunnel]], { "line-color": T.tunnelCasing, "line-width": roadW(1.6), "line-dasharray": [1.2, 0.8], "line-opacity": 0.55 }, { minzoom: 12 });
  line("road-tunnel", "transportation", ["all", roads, ["!", notTunnel]], { "line-color": color, "line-width": roadW(), "line-opacity": 0.5 }, { minzoom: 9 });
  line("road-case", "transportation", open, { "line-color": T.casing ?? T.minorEdge, "line-width": roadW(T.casing ? 1.6 : 1), "line-opacity": byZoom([12, 0], [13.5, T.casing ? 1 : 0.75]) }, { minzoom: 11, layout: { "line-cap": "round" } });
  line("bridge-case", "transportation", ["all", roads, ["==", ["get", "brunnel"], "bridge"]], { "line-color": OM.bridge_casing, "line-width": roadW(2.6) }, { minzoom: 13 });
  line("road", "transportation", open, { "line-color": color, "line-width": roadW() }, { layout: { "line-cap": "round", "line-sort-key": ["match", ["get", "class"], "motorway", 7, "trunk", 6, "primary", 5, "secondary", 4, "tertiary", 3, "minor", 2, 1] } });

  /* Voies ferrées */
  const rail = ["all", cls("rail", "transit"), notTunnel];
  line("rail-tunnel", "transportation", ["all", cls("rail", "transit"), ["!", notTunnel]], { "line-color": T.rail, "line-width": 1.4, "line-dasharray": [3, 2.5], "line-opacity": 0.6 }, { minzoom: 12 });
  line("rail", "transportation", rail, { "line-color": T.rail, "line-width": byZoom([10, 0.8], [13, 1.6], [15, 3.2], [18, 5]) });
  line("rail-dash", "transportation", rail, { "line-color": T.railDash, "line-width": byZoom([13, 0.7], [15, 1.7], [18, 3]), "line-dasharray": [4, 4] }, { minzoom: 12 });

  /* Sentiers et pistes : trait à halo clair, une seule source du zoom 11 au plus proche.
     Changer de source en cours de zoom, ou au loin en 3D, les faisait disparaître. */
  const cycle = ["==", ["get", "subclass"], "cycleway"];
  // Difficulté lisible d'un coup d'œil, comme Organic Maps : tirets longs, tirets courts, points espacés
  const graded = (g) => ["all", ["==", ["get", "grade"], g], ["!", sub("steps")]];
  const isPath = ["all", cls("path"), ["!", ["has", "grade"]], ["!", sub("platform", "corridor", "cycleway", "steps", "footway", "pedestrian")]];
  const isFoot = ["all", cls("path"), ["!", ["has", "grade"]], sub("footway", "pedestrian")];
  const isTrack = ["all", cls("track"), ["!", ["has", "grade"]]];
  const pathW = byZoom([12, 1.3], [13, 1.6], [14, 2], [15, 2.5], [16, 3], [18, 4.6], [20, 6]);
  const trackW = byZoom([12, 1.4], [13, 1.8], [14, 2.3], [15, 2.9], [16, 3.5], [18, 5.4], [20, 7]);
  const halo = (w, k) => ["interpolate", ["linear"], ["zoom"], ...w.slice(3).map((v, i) => (i % 2 ? v + k : v))];
  const t = (id, filter, paint, cap) => L.push({ id, type: "line", source: "trails", "source-layer": "trails", minzoom: 10.8, filter: ["all", filter, ["!=", ["get", "brunnel"], "tunnel"]], layout: { "line-join": "round", "line-cap": cap ?? "butt" }, paint });
    t("track-halo", isTrack, { "line-color": T.trailHalo, "line-width": halo(trackW, 2.2), "line-opacity": T.trailHaloOpacity }, "round");
    t("path-halo", ["any", isPath, graded(1), graded(2)], { "line-color": T.trailHalo, "line-width": halo(pathW, 2.4), "line-opacity": T.trailHaloOpacity }, "round");
    t("track", isTrack, { "line-color": T.track, "line-width": trackW, "line-dasharray": [3.4, 1.3] });
    // Voies piétonnes (trottoirs compris) : blanches et discrètes en ville, comme Organic Maps
    t("foot-halo", isFoot, { "line-color": T.footwayEdge, "line-width": byZoom([13, 1.4], [15, 2.7], [16, 3.6], [18, 5.6]), "line-opacity": byZoom([13, 0.15], [15, 0.45]) }, "round");
    t("foot", isFoot, { "line-color": T.footway, "line-width": byZoom([13, 0.9], [15, 1.7], [16, 2.4], [18, 4.2]), "line-dasharray": [2.7, 1.5], "line-opacity": byZoom([13, 0.6], [15, 1]) });
    t("path", isPath, { "line-color": T.path, "line-width": pathW, "line-dasharray": T.pathDash });
    t("path-hard", graded(1), { "line-color": T.pathHard, "line-width": halo(pathW, 0.3), "line-dasharray": [1.1, 1.7] });
    t("path-expert", graded(2), { "line-color": T.pathExpert, "line-width": halo(pathW, 0.5), "line-dasharray": [1.05, 3.1] });
    t("cycleway", cycle, { "line-color": T.cycleway, "line-width": byZoom([12, 0.8], [15, 1.6], [18, 2.6]), "line-opacity": 0.8 });
    t("steps", ["all", cls("path"), sub("steps")], { "line-color": T.steps, "line-width": byZoom([13, 1.6], [15, 3], [18, 7]), "line-dasharray": [0.45, 0.35] });

  /* Remontées, ligne électrique */
  // En 3D, le câble est dessiné à part (map3d.js) : il ne reste au sol qu'une ombre légère
  line("aerialway", "transportation", cls("aerialway"), { "line-color": T.aerialway, "line-width": byZoom([12, 0.9], [16, 1.6]), "line-opacity": relief3d ? ["step", ["zoom"], 1, 13, 0.18] : 1 }, { minzoom: 11 });
  line("aerialway-tick", "transportation", cls("aerialway"), { "line-color": T.aerialway, "line-width": byZoom([13, 4], [16, 7]), "line-dasharray": [0.25, 3.5] }, { minzoom: 12, ...(relief3d ? { maxzoom: 13 } : {}) });
  line("ferry", "transportation", cls("ferry"), { "line-color": OM.ferry, "line-width": 1.2, "line-dasharray": [4, 3] });
  L.push({ id: "power", type: "line", source: "extra", filter: ["==", ["get", "kind"], "power"], paint: { "line-color": T.rail, "line-width": 1, "line-dasharray": [8, 1.5], "line-opacity": 0.85 } });

  if (pistes) L.push(...pisteLines());
  line("border-region", "boundary", ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]], { "line-color": OM.border_region, "line-width": byZoom([5, 0.6], [11, 1.4]), "line-dasharray": [3, 1.6], "line-opacity": 0.6 }, { minzoom: 4 });
  line("border-country", "boundary", ["all", ["<=", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], { "line-color": T.border, "line-width": byZoom([3, 0.8], [11, 2.2]), "line-opacity": 0.75 });

  if (relief3d && buildings3d) {
    L.push({ id: "building-3d", type: "fill-extrusion", ...src("building"), minzoom: 13.5, filter: ["!=", ["get", "hide_3d"], true], paint: {
      "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 6], 5, "#D8D5C6", 40, "#C3C1B4"],
      "fill-extrusion-height": ["max", 7, ["*", 1.15, ["coalesce", ["get", "render_height"], 6]]], "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": 1, "fill-extrusion-vertical-gradient": true } });
  }

  /* ── Textes et pictogrammes ─────────────────────────────── */
  const label = (id, layer, filter, layout, paint, extra = {}) => L.push({ id, type: "symbol", ...src(layer), ...(filter ? { filter } : {}), ...extra, layout: { "text-field": NAME, "text-font": REG, "text-max-width": 8, ...layout }, paint: { "text-color": T.text, "text-halo-color": T.halo, "text-halo-width": 1.5, ...paint } });

  if (contours) {
    L.push({ id: "contour-label", type: "symbol", source: "contours", "source-layer": "contours", minzoom: 12, filter: [">=", ["get", "level"], 1],
      layout: { "symbol-placement": "line", "symbol-spacing": 420, "text-field": ["to-string", ["get", "ele"]], "text-font": REG, "text-size": relief3d ? 11.5 : 10.5, "text-padding": relief3d ? 26 : 12,
        ...(relief3d ? { "text-rotation-alignment": "viewport", "text-pitch-alignment": "viewport" } : {}) }, // en 3D, le texte reste droit face à l'écran
      paint: { "text-color": T.contour, "text-halo-color": T.halo, "text-halo-width": 1.2 } });
  }
  label("water-line-name", "waterway", ["has", "name"], { "symbol-placement": "line", "text-font": ITAL, "text-size": 11.5, "symbol-spacing": 400 }, { "text-color": T.waterLabel, "text-halo-color": "#FFFFFF", "text-halo-width": 1.1 }, { minzoom: 12 });
  label("road-name", "transportation_name", cls("motorway", "trunk", "primary", "secondary", "tertiary", ...MINOR), { "symbol-placement": "line", "text-size": byZoom([14, 10], [18, 13]) }, { "text-color": T.textSoft }, { minzoom: 13.5 });
  label("shield", "transportation_name", ["all", cls("motorway", "trunk", "primary", "secondary"), strip, ["has", "ref"], ["<=", ["coalesce", ["get", "ref_length"], 1], 9]], { "text-field": SHORT_REF, "text-font": BOLD, "text-size": 10, "symbol-placement": "line", "symbol-spacing": 420, "text-rotation-alignment": "viewport", "icon-rotation-alignment": "viewport", "text-pitch-alignment": "viewport", "icon-pitch-alignment": "viewport", "icon-image": "shield", "icon-text-fit": "both", "icon-text-fit-padding": [0, 2, 0, 2], "text-padding": 24, "icon-padding": 24 }, { "text-halo-width": 0 }, { minzoom: 10 });
  label("path-name", "transportation_name", cls("path", "track"), { "symbol-placement": "line", "text-size": 11, "symbol-spacing": 350 }, { "text-color": T.path }, { minzoom: 14 });
  label("lift-name", "transportation_name", cls("aerialway"), { "symbol-placement": relief3d ? "line-center" : "line", "text-size": 11, "symbol-spacing": 300, ...(relief3d ? { "text-rotation-alignment": "viewport", "text-pitch-alignment": "viewport" } : { "text-offset": [0, -0.8] }) }, { "text-color": "#33383B" }, { minzoom: 13 });
  if (pistes) L.push(...pisteLabels(relief3d));
  label("water-name", "water_name", null, { "text-font": ITAL, "text-size": byZoom([8, 11], [15, 14]) }, { "text-color": T.waterLabel, "text-halo-color": "#FFFFFF", "text-halo-width": 1.1 });

  const poi = (id, source, layer, filter, minzoom, maxzoom, textZoom) => L.push({ id, type: "symbol", source, ...(layer ? { "source-layer": layer } : {}), filter, minzoom, ...(maxzoom ? { maxzoom } : {}),
    layout: { "icon-image": ICON_EXPR, "icon-size": byZoom([13, 0.8], [16, 1]), "symbol-sort-key": ["coalesce", ["get", "rank"], 5], "icon-padding": 1,
      "text-field": ["step", ["zoom"], "", textZoom, NAME], "text-font": REG, "text-size": 11, "text-anchor": "top", "text-offset": [0, 0.75], "text-optional": true, "text-max-width": 8 },
    paint: { "text-color": T.textSoft, "text-halo-color": "#FFFFFF", "text-halo-width": 1.3 } });
  if (services) poi("poi-minor", "omt", "poi", sub(...MINOR_POI), 15, 0, 16.5);
  if (services) poi("poi-general", "omt", "poi", ["all", sub(...GENERAL), ["any", [">=", ["zoom"], 15.5], ["<=", ["coalesce", ["get", "rank"], 99], 12]]], 14.5, 0, 15.5);
  poi("poi-hike", "trails", "poi", sub(...HIKE), 11.8, 0, 13);
  L.push({ id: "poi-airport", type: "symbol", ...src("aerodrome_label"), minzoom: 9, layout: { "icon-image": "airport", "icon-size": 0.9, "text-field": NAME, "text-font": REG, "text-size": 11, "text-anchor": "top", "text-offset": [0, 0.8], "text-optional": true, "text-max-width": 9 }, paint: { "text-color": T.textSoft, "text-halo-color": "#FFFFFF", "text-halo-width": 1.3 } });
  if (flying) L.push({ id: "fly", type: "symbol", source: "extra", minzoom: 9, filter: ["==", ["get", "kind"], "fly"],
    layout: { "icon-image": ["get", "subclass"], "icon-size": byZoom([11, 0.8], [15, 1.15]), "icon-allow-overlap": true, "symbol-sort-key": ["match", ["get", "subclass"], "ff_takeoff", 0, 1], "text-field": ["step", ["zoom"], "", 12.5, ["coalesce", ["get", "name"], ""]], "text-font": BOLD, "text-size": 11, "text-anchor": "top", "text-offset": [0, 1], "text-optional": true, "text-max-width": 9 },
    paint: { "text-color": ["match", ["get", "subclass"], "ff_landing", "#1D5FBF", "#15803D"], "text-halo-color": "#FFFFFF", "text-halo-width": 1.5 } });
  poi("extra-poi", "extra", null, ["==", ["get", "kind"], "poi"], 11.8, 0, 14);

  const ele = ["concat", ["to-string", ["round", ["to-number", ["get", "ele"]]]], " m"];
  const withEle = ["case", ["has", "ele"], ["case", ["has", "name"], ["format", NAME, { "text-font": ["literal", BOLD] }, "\n", {}, ele, { "font-scale": 0.9 }], ele], NAME];
  label("saddle", "mountain_peak", cls("saddle"), { "text-field": withEle, "icon-image": "mountain-pass", "icon-size": 0.8, "text-size": 11, "text-anchor": "top", "text-offset": [0, 0.6] }, { "text-color": T.peak }, { minzoom: 12 });
  label("peak", "mountain_peak", cls("peak", "volcano"), { "text-field": withEle, "icon-image": ["match", ["get", "class"], "volcano", "volcano", "peak"], "icon-size": byZoom([11, 0.65], [15, 0.95]), "text-size": byZoom([11, 10.5], [15, 12]), "text-anchor": "top", "text-offset": [0, 0.55], "symbol-sort-key": ["-", 0, ["to-number", ["coalesce", ["get", "ele"], 0]]] }, { "text-color": T.peak }, { minzoom: 9 });
  label("place-small", "place", cls("hamlet", "suburb", "neighbourhood", "quarter", "isolated_dwelling", "locality", "farm", "islet"), { "text-size": byZoom([13, 10.5], [17, 13.5]) }, { "text-color": T.textSoft }, { minzoom: 11.5 });
  label("place-village", "place", cls("village", "island"), { "text-size": byZoom([10, 10.5], [16, 16]) }, {}, { minzoom: 9 });
  label("place-city", "place", cls("city", "town"), { "text-size": ["interpolate", ["linear"], ["zoom"], 5, ["match", ["get", "class"], "city", 12, 9.5], 13, ["match", ["get", "class"], "city", 21, 17]], "text-font": BOLD, "symbol-sort-key": ["coalesce", ["get", "rank"], 20] }, {}, { maxzoom: 15 });
  label("place-state", "place", cls("state", "province"), { "text-size": 12, "text-transform": "uppercase", "text-letter-spacing": 0.08 }, { "text-color": OM.state_label }, { minzoom: 4.5, maxzoom: 8 });
  label("place-country", "place", cls("country"), { "text-size": byZoom([2, 10], [7, 18]), "text-font": BOLD }, { "text-color": "#5F5F57" }, { maxzoom: 7 });
  if (relief3d) for (const l of L) { // les noms suivent la ligne mais restent face à l'écran, sans s'étirer sur les pentes
    if (l.type === "symbol" && l.layout["symbol-placement"] === "line" && l.layout["text-field"] && !l.layout["text-pitch-alignment"]) l.layout["text-pitch-alignment"] = "viewport";
  }
  return L;
}

/* ── Pistes de ski : couleurs européennes, nom le long de la piste, flèche vers le bas ── */
const LEVEL = ["get", "level"];
export const PISTE_COLOR = ["match", LEVEL, "novice", "#1FA32B", "easy", "#0B4FDB", "intermediate", "#E01B22", ["advanced", "expert", "extreme"], "#14141A", "freeride", "#E08A00", ["match", ["get", "type"], "nordic", "#8A3FC4", "sled", "#B0508F", "#6F6E8C"]];
const isPiste = ["==", ["get", "kind"], "piste"];
const DOWN = ["==", ["get", "type"], "downhill"];
export const PISTE_LAYERS = ["piste-hit", "piste-area"];
function pisteLines() {
  const w = byZoom([11, 1.2], [13, 2.4], [15, 4.6], [17, 8]);
  const on = (...f) => ["all", isPiste, ["==", ["get", "area"], 0], ...f];
  const l = (id, filter, paint, extra = {}) => ({ id, type: "line", source: "extra", minzoom: 10, filter, layout: { "line-join": "round", "line-cap": extra.cap ?? "round" }, paint });
  return [
    { id: "piste-area", type: "fill", source: "extra", minzoom: 11, filter: ["all", isPiste, ["==", ["get", "area"], 1]], paint: { "fill-color": PISTE_COLOR, "fill-opacity": 0.17 } },
    l("piste-case", on(DOWN), { "line-color": "#FFFFFF", "line-width": byZoom([11, 2.6], [13, 4.6], [15, 7.6], [17, 12]), "line-opacity": 0.75 }),
    l("piste-line", on(DOWN, ["!", ["match", LEVEL, ["expert", "extreme", "freeride"], true, false]]), { "line-color": PISTE_COLOR, "line-width": w }),
    l("piste-expert", on(DOWN, ["match", LEVEL, ["expert", "extreme", "freeride"], true, false]), { "line-color": PISTE_COLOR, "line-width": w, "line-dasharray": [2.4, 1.2] }, { cap: "butt" }),
    l("piste-other", on(["!", DOWN]), { "line-color": PISTE_COLOR, "line-width": byZoom([12, 1], [15, 2.2], [17, 3.4]), "line-dasharray": [3, 1.6], "line-opacity": 0.85 }, { cap: "butt" }),
    l("piste-hit", on(), { "line-color": "#000000", "line-width": 14, "line-opacity": 0 }),
  ];
}
function pisteLabels(relief3d) {
  return [
    { id: "piste-arrow", type: "symbol", source: "extra", minzoom: 13.2, filter: ["all", isPiste, ["==", ["get", "area"], 0], DOWN, ["!", ["has", "both"]]],
      layout: { "symbol-placement": "line", "symbol-spacing": 130, "icon-image": ["match", LEVEL, "novice", "piste-novice", "easy", "piste-easy", "intermediate", "piste-intermediate", "piste-advanced"], "icon-size": byZoom([14.2, 0.55], [17, 0.95]), "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true }, paint: { "icon-opacity": 0.95 } },
    { id: "piste-name", type: "symbol", source: "extra", minzoom: 12.8, filter: ["all", isPiste, ["==", ["get", "area"], 0], ["!=", ["coalesce", ["get", "label"], ""], ""]],
      layout: { "symbol-placement": "line", "symbol-spacing": 260, "text-field": ["get", "label"], "text-font": BOLD, "text-size": byZoom([13.8, 10.5], [17, 14]), "text-offset": [0, -0.95], "text-max-angle": relief3d ? 60 : 40, "text-padding": 3 },
      paint: { "text-color": PISTE_COLOR, "text-halo-color": "#FFFFFF", "text-halo-width": 2 } },
  ];
}

/* Couches cliquables pour identifier un chemin ou une route */
export const WAY_LAYERS = ["path", "path-hard", "path-expert", "track", "steps", "foot", "cycleway", "road", "road-tunnel"];
export const LIFT_LAYERS = ["aerialway"];

export const RASTER_BASES = {
  ign: { tiles: ["https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}"], maxzoom: 18, attribution: '&copy; <a href="https://www.ign.fr">IGN</a>' },
  topo: { tiles: ["a", "b", "c"].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), maxzoom: 17, attribution: '&copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' },
  sat: { tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"], maxzoom: 18, attribution: "Imagery &copy; Esri" },
};
const VECTOR_ATTR = '&copy; <a target="_blank" rel="noreferrer" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a target="_blank" rel="noreferrer" href="https://openmaptiles.org">OpenMapTiles</a> · <a target="_blank" rel="noreferrer" href="https://openfreemap.org">OpenFreeMap</a> · style <a target="_blank" rel="noreferrer" href="https://organicmaps.app">Organic Maps</a>';

/** Style complet pour un fond et des options donnés */
export function buildStyle({ base, contours, hillshade, waymarked, relief3d, pistes, buildings3d, flying, services, relief }) {
  const sources = {
    omt: { type: "vector", tiles: ["omt://{z}/{x}/{y}"], maxzoom: 14, attribution: VECTOR_ATTR },
    trails: { type: "vector", tiles: ["trails://{z}/{x}/{y}"], minzoom: 11, maxzoom: 14 },
    extra: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    dem: { type: "raster-dem", encoding: "terrarium", tiles: [relief.dem], tileSize: 256, maxzoom: 12 },
    ...(relief3d ? { dem3d: { type: "raster-dem", encoding: "terrarium", tiles: [relief.dem], tileSize: 256, maxzoom: 12 } } : {}),
    contours: { type: "vector", tiles: [relief.contours], maxzoom: 14 },
  };
  let layers;
  if (RASTER_BASES[base]) {
    sources.raster = { type: "raster", tileSize: 256, ...RASTER_BASES[base] };
    layers = [{ id: "background", type: "background", paint: { "background-color": "#E3E1D2" } }, { id: "raster", type: "raster", source: "raster" }];
    if (hillshade) layers.push({ id: "hillshade", type: "hillshade", source: "dem", paint: { "hillshade-illumination-anchor": "map", "hillshade-illumination-direction": 315, "hillshade-exaggeration": 0.25 } });
    if (pistes && base !== "sat") layers.push(...pisteLines(), ...pisteLabels(relief3d));
    if (base === "sat") {
      // sentiers et noms par-dessus l'imagerie
      const keep = /^(track|path|foot|cycleway|steps)|^place-|^peak|^saddle|^water-name|^poi-hike|^extra|^piste|^aerialway|^lift|^fly/;
      layers.push(...vectorLayers("outdoors", { contours: false, pistes, relief3d, flying }).filter((l) => keep.test(l.id)).map((l) => (l.type === "symbol" && !l.id.startsWith("piste") ? { ...l, paint: { ...l.paint, "text-color": "#FFFFFF", "text-halo-color": "rgba(0,0,0,.75)" } } : /^(path|steps)(-low)?$/.test(l.id) ? { ...l, paint: { ...l.paint, "line-color": "#FF8A3D" } } : /halo/.test(l.id) ? { ...l, paint: { ...l.paint, "line-color": "#1B1B12", "line-opacity": 0.45 } } : l)));
    }
  } else layers = vectorLayers(base === "osm" ? "carto" : "outdoors", { contours, hillshade, pistes, relief3d, buildings3d, flying, services });
  if (waymarked) {
    sources.waymarked = { type: "raster", tileSize: 256, maxzoom: 17, tiles: ["https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png"], attribution: '&copy; <a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a>' };
    const at = layers.findIndex((l) => l.type === "symbol");
    layers.splice(at < 0 ? layers.length : at, 0, { id: "waymarked", type: "raster", source: "waymarked", paint: { "raster-opacity": 0.8 } });
  }
  // Lumière attachée au terrain (nord-ouest), comme l'ombrage : elle ne tourne plus avec la vue
  return { version: 8, light: { anchor: "map", position: [1.4, 315, 42], intensity: 0.38, color: "#FFFFFF" }, glyphs: "glyphs://{fontstack}/{range}.pbf", sources, layers, ...(relief3d ? { terrain: { source: "dem3d", exaggeration: 1.2 } } : {}) };
}
