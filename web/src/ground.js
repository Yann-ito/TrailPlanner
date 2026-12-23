/* Nature du terrain sous un point : forêt, prairie, rocher… lue dans les tuiles de la carte (donc aussi hors ligne),
   puis complétée par OpenStreetMap quand il y a du réseau. */
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { loadTile } from "./offline.js";
import { loadRelief, elevSync } from "./dem.js";
import { overpassRace } from "./sectorData.js";

const Z = 14;
const NEAR = 800; // m : rayon de recherche du chemin et de l'eau les plus proches
const COVER = {
  wood: "Forêt", forest: "Forêt", scrub: "Broussailles", shrubbery: "Broussailles", heath: "Lande", grassland: "Prairie naturelle", meadow: "Prairie", grass: "Herbe", fell: "Pelouse d'altitude", tundra: "Pelouse d'altitude", park: "Parc", garden: "Jardin", allotments: "Jardins familiaux", golf_course: "Golf", recreation_ground: "Aire de loisirs", village_green: "Espace vert", flowerbed: "Massif de fleurs",
  farmland: "Champs cultivés", farm: "Champs cultivés", orchard: "Verger", vineyard: "Vignes", plant_nursery: "Pépinière",
  wetland: "Zone humide", swamp: "Forêt marécageuse", marsh: "Marais", bog: "Tourbière", wet_meadow: "Prairie humide", reedbed: "Roselière", mangrove: "Mangrove", saltmarsh: "Pré salé", tidalflat: "Vasière",
  bare_rock: "Rocher", rock: "Rocher", scree: "Éboulis", shingle: "Galets", sand: "Sable", beach: "Plage", dune: "Dune", glacier: "Glacier", ice: "Glacier", ice_shelf: "Glacier",
};
const USE = { residential: "Zone habitée", industrial: "Zone industrielle", commercial: "Zone commerciale", retail: "Commerces", cemetery: "Cimetière", school: "École", kindergarten: "École maternelle", college: "Établissement scolaire", university: "Université", library: "Bibliothèque", hospital: "Hôpital", pitch: "Terrain de sport", playground: "Aire de jeux", track: "Piste d'athlétisme", stadium: "Stade", railway: "Emprise ferroviaire", quarry: "Carrière", military: "Zone militaire", garages: "Garages", dam: "Barrage", zoo: "Zoo", theme_park: "Parc d'attractions", bus_station: "Gare routière", recreation_ground: "Aire de loisirs" };
const WATER = { lake: "Lac", pond: "Étang", river: "Rivière", ocean: "Mer", dock: "Bassin", swimming_pool: "Piscine" };
const STREAM = { river: "Rivière", stream: "Ruisseau", canal: "Canal", ditch: "Fossé", drain: "Fossé" };
const ROAD = { path: "Sentier", track: "Piste", motorway: null, trunk: null, rail: null, transit: null, ferry: null, aerialway: null };
const LEAF = { broadleaved: "Feuillus", needleleaved: "Conifères", mixed: "Feuillus et conifères", leafless: "Sans feuilles" };
const SIDE = ["Nord", "Nord-est", "Est", "Sud-est", "Sud", "Sud-ouest", "Ouest", "Nord-ouest"];

const cache = new Map();
function layersAt(x, y) {
  const k = `${x}/${y}`;
  if (!cache.has(k)) {
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    const p = Promise.resolve(loadTile(Z, x, y)).then((r) => { const buf = r?.data ?? r; return buf?.byteLength ? new VectorTile(new Pbf(buf)).layers : {}; });
    p.catch(() => cache.delete(k));
    cache.set(k, p);
  }
  return cache.get(k);
}
const inside = (rings, x, y) => { let hit = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i].y > y !== r[j].y > y && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) hit = !hit; return hit; };
const areaOf = (rings) => rings.reduce((s, r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j].x * r[i].y - r[i].x * r[j].y; return s + a; }, 0);
const distTo = (rings, x, y) => { let d = Infinity; for (const r of rings) { if (r.length === 1) d = Math.min(d, Math.hypot(r[0].x - x, r[0].y - y)); for (let i = 1; i < r.length; i++) { const [a, b] = [r[i - 1], r[i]]; const [dx, dy] = [b.x - a.x, b.y - a.y]; const l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0; d = Math.min(d, Math.hypot(a.x + t * dx - x, a.y + t * dy - y)); } } return d; };
const nameOf = (p) => p["name:fr"] ?? p.name ?? "";

/** Terrain sous le point et ce qui l'entoure, d'après les tuiles */
export async function groundAt(lng, lat) {
  const n = 2 ** Z;
  const s = Math.sin((lat * Math.PI) / 180);
  const fx = ((lng + 180) / 360) * n;
  const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const [tx, ty] = [Math.floor(fx), Math.floor(fy)];
  const side = (40075016.7 * Math.cos((lat * Math.PI) / 180)) / n; // m par tuile
  const r = NEAR / side;
  const jobs = [];
  for (let x = Math.floor(fx - r); x <= Math.floor(fx + r); x++) for (let y = Math.floor(fy - r); y <= Math.floor(fy + r); y++) if (y >= 0 && y < n) jobs.push([x, y]);
  const tiles = await Promise.all(jobs.map(([x, y]) => layersAt(((x % n) + n) % n, y).catch((e) => { if (x === tx && y === ty) throw e; return {}; }).then((l) => [x, y, l])));
  const out = { title: null, wood: false, park: null, path: null, water: null };
  const keep = (k, d, label) => { if (d <= NEAR && (!out[k] || d < out[k].d)) out[k] = { d, label }; };
  for (const [x, y, layers] of tiles) {
    const each = (name, f) => { const l = layers[name]; if (!l) return; const k = side / l.extent; for (let i = 0; i < l.length; i++) { const it = l.feature(i); f(it, (fx - x) * l.extent, (fy - y) * l.extent, k); } };
    each("transportation", (f, px, py, k) => {
      const c = f.properties.class;
      if (f.type !== 2 || ROAD[c] === null || f.properties.brunnel === "tunnel" || /_construction$/.test(c)) return;
      keep("path", distTo(f.loadGeometry(), px, py) * k, ROAD[c] ?? "Route");
    });
    each("waterway", (f, px, py, k) => { if (f.properties.brunnel !== "tunnel") keep("water", distTo(f.loadGeometry(), px, py) * k, nameOf(f.properties) || STREAM[f.properties.class] || "Cours d'eau"); });
    each("poi", (f, px, py, k) => { const c = f.properties.subclass; if (c === "spring" || c === "drinking_water") keep("water", distTo(f.loadGeometry(), px, py) * k, nameOf(f.properties) || (c === "spring" ? "Source" : "Eau potable")); });
    each("water", (f, px, py, k) => { if (["swimming_pool", "dock"].includes(f.properties.class)) return; const g = f.loadGeometry(); if (!inside(g, px, py)) keep("water", distTo(g, px, py) * k, WATER[f.properties.class] ?? "Plan d'eau"); });
    if (x !== tx || y !== ty) continue;
    const hits = [];
    const cover = (layer, label, rank) => each(layer, (f, px, py) => { if (f.type !== 3) return; const t = label(f.properties); if (!t) return; const g = f.loadGeometry(); if (inside(g, px, py)) hits.push({ t, rank, a: Math.abs(areaOf(g)), wood: f.properties.class === "wood" }); });
    cover("building", () => "Bâtiment", 0);
    cover("water", (p) => WATER[p.class] ?? "Plan d'eau", 1);
    cover("aeroway", (p) => ({ runway: "Piste d'aéroport", taxiway: "Voie d'aéroport", helipad: "Hélisurface", apron: "Aire de stationnement d'avions" })[p.class], 1);
    cover("landcover", (p) => COVER[p.subclass] ?? COVER[p.class], 2);
    cover("landuse", (p) => (p.class === "residential" ? null : USE[p.class]), 2);
    cover("aeroway", (p) => (p.class === "aerodrome" ? "Aérodrome" : null), 3);
    cover("landuse", (p) => (p.class === "residential" ? USE.residential : null), 3);
    hits.sort((a, b) => a.rank - b.rank || a.a - b.a);
    if (hits[0]) { out.title = hits[0].t; out.wood = hits[0].wood; }
    each("park", (f, px, py) => { if (f.type === 3 && !out.park && inside(f.loadGeometry(), px, py)) out.park = nameOf(f.properties) || (f.properties.class === "national_park" ? "Parc national" : f.properties.class === "nature_reserve" ? "Réserve naturelle" : "Oui"); });
  }
  out.wet = /^(Lac|Étang|Rivière|Mer|Bassin|Piscine|Plan d'eau)$/.test(out.title ?? "");
  if (out.wet) out.water = null;
  return out;
}

/** Pente et exposition, mesurées sur une cinquantaine de mètres autour du point */
export async function slopeAt(lng, lat) {
  const h = 25;
  const dy = h / 111320;
  const dx = dy / Math.cos((lat * Math.PI) / 180);
  await loadRelief([lng - dx, lat - dy, lng + dx, lat + dy]);
  const [e, w, n, s] = [elevSync(lng + dx, lat), elevSync(lng - dx, lat), elevSync(lng, lat + dy), elevSync(lng, lat - dy)];
  if ([e, w, n, s].includes(null)) return null;
  const [gx, gy] = [(e - w) / (2 * h), (n - s) / (2 * h)];
  const deg = Math.round((Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI);
  const face = ((Math.atan2(-gx, -gy) * 180) / Math.PI + 360) % 360; // la pente regarde vers le bas
  return { deg, text: deg < 3 ? "Terrain plat" : `${deg}°, ${deg < 10 ? "douce" : deg < 20 ? "modérée" : deg < 30 ? "raide" : deg < 40 ? "très raide" : "extrême"}`, face: deg < 3 ? null : SIDE[Math.round(face / 45) % 8] };
}

/** Compléments d'OpenStreetMap : essence des arbres, nom du lieu, commune, zone protégée */
const known = new Map();
export function aroundOsm(lng, lat, signal) {
  const key = `${lng.toFixed(5)},${lat.toFixed(5)}`;
  if (known.has(key)) return Promise.resolve(known.get(key));
  return overpassRace(`[out:json][timeout:15];is_in(${lat.toFixed(6)},${lng.toFixed(6)})->.a;(way(pivot.a);relation(pivot.a););out tags;way(around:300,${lat.toFixed(6)},${lng.toFixed(6)})["leaf_type"];out tags geom;`, signal, 15000, { tries: 2 }).then(({ elements = [] }) => {
    // les bois sans nom ne sont pas des « zones » pour Overpass : leur contour est vérifié ici
    const tags = elements.filter((e) => !e.geometry || inside([e.geometry.map((q) => ({ x: q.lon, y: q.lat }))], lng, lat)).map((e) => e.tags ?? {});
    const named = (t) => t?.["name:fr"] ?? t?.name ?? null;
    const admin = (l) => named(tags.find((t) => t.boundary === "administrative" && t.admin_level === l));
    const land = tags.filter((t) => t.natural || t.landuse || t.leisure === "park" || t.leisure === "garden");
    const wood = tags.find((t) => (t.natural === "wood" || t.landuse === "forest") && (t.leaf_type || t.wood || t.species)) ?? tags.find((t) => t.natural === "wood" || t.landuse === "forest");
    const main = wood ?? land[0];
    const guard = tags.find((t) => /^(protected_area|national_park)$/.test(t.boundary ?? "") || t.leisure === "nature_reserve");
    const r = {
      kind: main ? (wood ? "wood" : "land") : null,
      title: main ? COVER[main.natural] ?? COVER[main.landuse] ?? USE[main.landuse] ?? COVER[main.leisure] ?? null : null,
      trees: wood ? [LEAF[wood.leaf_type], wood.species].filter(Boolean).join(", ") || null : null,
      name: named(land.find((t) => named(t))),
      town: admin("8") ?? admin("9") ?? admin("7"),
      region: admin("6") ?? admin("4"),
      park: named(guard),
    };
    if (known.size > 60) known.delete(known.keys().next().value);
    known.set(key, r);
    return r;
  });
}
