/* Compléments OpenStreetMap lus en ligne (Overpass, API OSM) */
const abortError = () => new DOMException("Requête annulée", "AbortError");

const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
async function overpassOnce(url, query, signal, timeoutMs) {
  const ctrl = new AbortController();
  const relay = () => ctrl.abort();
  signal?.addEventListener("abort", relay, { once: true });
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `data=${encodeURIComponent(query)}`,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Overpass ${res.status}`);
    const json = await res.json();
    if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
    return json;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
    ctrl.abort();
  }
}

/** Interroge les serveurs jusqu'à obtenir une vraie réponse : ils renvoient souvent une page d'erreur.
    `gentle` = un seul serveur à la fois (téléchargement d'une région), sinon deux en parallèle. */
let turn = 0;
export async function overpassRace(query, signal, timeoutMs = 30000, { tries = 4, gentle = false } = {}) {
  let last;
  for (let k = 0; k < tries; k++) {
    if (signal?.aborted) throw abortError();
    if (k) await new Promise((r) => setTimeout(r, (gentle ? 2500 : 700) * k));
    const race = new AbortController();
    const relay = () => race.abort();
    signal?.addEventListener("abort", relay, { once: true });
    const at = turn++;
    const list = gentle ? [OVERPASS[at % OVERPASS.length]] : [OVERPASS[at % OVERPASS.length], OVERPASS[(at + 1) % OVERPASS.length]];
    try { return await Promise.any(list.map((u) => overpassOnce(u, query, race.signal, timeoutMs))); } catch (e) { last = e.errors?.[0] ?? e; } finally { race.abort(); signal?.removeEventListener("abort", relay); }
  }
  if (signal?.aborted) throw abortError();
  throw last;
}

const LETTER = { node: 1, way: 2, relation: 3 };
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const USELESS = /^(source(?!_ref)|created_by|check_date|survey|fixme|FIXME|ref:|name:(?!fr$)|alt_name|old_name|wikimedia|mapillary|image|building|roof|type$|tourism:|dataset)/;
const trim = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => !USELESS.test(k)));
const boxOf = (b, t) => `[out:json][timeout:${t}][bbox:${b.map((v) => v.toFixed(4)).join(",")}];`;

/** Ce que les tuiles n'ont pas : lignes électriques, sources, cabanes, vol libre */
export async function fetchExtras(bbox, opts = {}) {
  const q = `${boxOf(bbox, 40)}way["power"="line"];out tags geom qt;(node["natural"~"^(spring|cave_entrance)$"];node["waterway"="waterfall"];node["man_made"~"^(water_tap|water_well)$"];node["amenity"~"^(water_point|fountain)$"]["drinking_water"!="no"];nwr["tourism"="wilderness_hut"];nwr["sport"="free_flying"];);out tags center qt;`;
  const json = await overpassRace(q, null, 45000, opts);
  const features = [];
  for (const el of json.elements) {
    const t = el.tags ?? {};
    const id = el.id * 10 + LETTER[el.type];
    if (t.power === "line") {
      if (el.geometry) features.push({ type: "Feature", id, properties: { kind: "power", fid: id }, geometry: { type: "LineString", coordinates: el.geometry.map((g) => [r5(g.lon), r5(g.lat)]) } });
      continue;
    }
    const lng = el.lon ?? el.center?.lon;
    const lat = el.lat ?? el.center?.lat;
    if (lng == null) continue;
    const fly = t.sport?.includes("free_flying");
    const site = t["free_flying:site"] ?? "";
    const subclass = fly ? (site.includes("takeoff") || t["free_flying:takeoff"] === "yes" ? "ff_takeoff" : site.includes("landing") || t["free_flying:landing"] === "yes" ? "ff_landing" : /training/.test(site) ? "ff_training" : "ff_site") : t.tourism ?? t.waterway ?? t.natural ?? t.man_made ?? t.amenity;
    const name = t["name:fr"] ?? t.name;
    const p = { kind: fly ? "fly" : "poi", fid: id, subclass, class: subclass, rank: 5, ...(name ? { name } : {}) };
    if (fly) { p.tags = JSON.stringify(trim(t)); if (/^\d+$/.test(t.ele ?? "")) p.ele = Number(t.ele); }
    features.push({ type: "Feature", id, properties: p, geometry: { type: "Point", coordinates: [r5(lng), r5(lat)] } });
  }
  return features;
}

/** Difficulté d'un chemin, avec les règles exactes d'Organic Maps : 0 normal, 1 difficile ou peu visible, 2 expert ou sans trace */
export function pathGrade(t) {
  if (/^(alpine|demanding_alpine|difficult_alpine)_hiking$/.test(t.sac_scale) || /^(horrible|no|very_bad)$/.test(t.trail_visibility)) return 2;
  return t.sac_scale === "demanding_mountain_hiking" || /^(bad|poor)$/.test(t.trail_visibility) ? 1 : 0;
}
/** Chemins difficiles d'une case (les tuiles n'ont pas cette information) : [[niveau, lng, lat, lng, lat…], …] en 1e-5 degré */
export async function fetchGrades(bbox, opts = {}) {
  const w = 'way["highway"~"^(path|footway|track|steps|bridleway)$"]';
  const q = `${boxOf(bbox, 50)}(${w}["sac_scale"~"^(demanding_mountain|alpine|demanding_alpine|difficult_alpine)_hiking$"];${w}["trail_visibility"~"^(bad|poor|very_bad|horrible|no)$"];);out tags geom qt;`;
  const json = await overpassRace(q, null, 55000, opts);
  return json.elements.filter((e) => e.type === "way" && e.geometry?.length > 1 && e.tags?.highway && pathGrade(e.tags)).map((e) => [pathGrade(e.tags), ...e.geometry.flatMap((g) => [Math.round(g.lon * 1e5), Math.round(g.lat * 1e5)])]);
}

/** Horaires, services et contacts de tous les lieux d'une case : [[id, étiquettes], …] */
export async function fetchDetails(bbox, opts = {}) {
  const info = '[~"^(opening_hours|phone|contact:phone|website|contact:website|email|contact:email|description|wikidata|capacity|internet_access|operator)$"~"."]';
  const q = `${boxOf(bbox, 60)}(nwr["tourism"~"^(alpine_hut|wilderness_hut|camp_site|caravan_site|viewpoint)$"];nwr["amenity"~"^(shelter|drinking_water|water_point)$"];node["natural"="spring"];nwr["tourism"~"^(hotel|guest_house|hostel|chalet|motel|museum|attraction|information)$"]${info};nwr["amenity"~"^(restaurant|cafe|bar|pub|fast_food|biergarten|toilets|pharmacy|hospital|clinic|doctors|fuel|charging_station|bank|post_office|library|cinema|parking)$"]${info};nwr["shop"~"^(supermarket|convenience|bakery|general|farm|sports|outdoor|butcher|cheese|ski)$"]${info};nwr["aerialway"~"^(cable_car|gondola|chair_lift|station)$"]${info};);out tags qt;`;
  const json = await overpassRace(q, null, 65000, opts);
  return json.elements.map((el) => [el.id * 10 + LETTER[el.type], trim(el.tags ?? {})]);
}

/* ── Détails d'un lieu : copie locale immédiate, puis version du jour ── */
const details = new Map(); // id → { tags, at }
export function storeDetails(list, at) { for (const [fid, tags] of list) if (!(details.get(fid)?.at > at)) details.set(fid, { tags, at }); }
export const knownTags = (fid) => details.get(fid) ?? null;
const pending = new Map();
/** Version actuelle d'OpenStreetMap (gardée 10 minutes) */
export function fetchTags(fid) {
  const known = details.get(fid);
  if (known?.live && Date.now() - known.at < 6e5) return Promise.resolve(known);
  if (pending.has(fid)) return pending.get(fid);
  const type = ["", "node", "way", "relation"][fid % 10];
  if (!type) return Promise.resolve(null);
  const id = Math.floor(fid / 10);
  const p = (async () => {
    let json;
    try {
      const r = await fetch(`https://api.openstreetmap.org/api/0.6/${type}/${id}.json`, { signal: AbortSignal.timeout(6000) });
      if (r.status === 404 || r.status === 410) return known ?? null; // objet supprimé ou renuméroté
      if (!r.ok) throw new Error(String(r.status));
      json = await r.json();
    } catch (e) {
      if (navigator.onLine === false) throw e;
      json = await overpassRace(`[out:json][timeout:10];${type}(${id});out tags;`, null, 12000, { tries: 2 });
    }
    const out = { tags: trim(json.elements[0]?.tags ?? {}), at: Date.now(), live: true };
    details.set(fid, out);
    return out;
  })().finally(() => pending.delete(fid));
  pending.set(fid, p);
  return p;
}
