/* ═══════════════════════════════════════════════════════════════
   Lieux : catégories, recherche par pertinence et proximité,
   résumés Wikipédia, identification des chemins, pistes de ski
═══════════════════════════════════════════════════════════════ */
import { poisNear } from "./offline.js";
import { overpassRace } from "./sectorData.js";
import { haversine } from "./core.jsx";

const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-'’.,()]/g, " ").replace(/\s+/g, " ").trim();

/* ── Catégories : nom, pictogramme, mots reconnus, sous-classes des tuiles, étiquettes OSM, rayon (km) ── */
const C = (id, label, icon, words, subs, tags, km = 25, home = false) => ({ id, label, icon, words: words.split(","), subs: subs ? subs.split(",") : [], tags: tags ? tags.split(",") : [], km, home });
export const CATEGORIES = [
  C("water", "Eau", "drinking-water", "eau,eau potable,fontaine,source,point d eau,water", "drinking_water,water_point,fountain,spring,water_tap,water_well", "natural:spring,amenity:drinking_water,amenity:water_point,man_made:water_tap,man_made:water_well,amenity:fountain", 15, true),
  C("hut", "Refuges", "alpine_hut", "refuge,cabane,abri,gite d etape,bivouac,hut", "alpine_hut,wilderness_hut,shelter", "tourism:alpine_hut,tourism:wilderness_hut,amenity:shelter", 30, true),
  C("camp", "Camping", "campsite", "camping,campement,tente,bivouac,camping car", "camp_site,camp_pitch,caravan_site", "tourism:camp_site,tourism:caravan_site", 30, true),
  C("food", "Où manger", "restaurant", "restaurant,manger,cafe,bar,resto,pizzeria,snack,creperie,brasserie,pub", "restaurant,cafe,fast_food,bar,pub,biergarten", "amenity:restaurant,amenity:cafe,amenity:fast_food,amenity:bar,amenity:pub", 15, true),
  C("sleep", "Où dormir", "hotel", "hotel,dormir,hebergement,auberge,gite,chambre d hote,hostel,logement", "hotel,guest_house,hostel,chalet,motel,alpine_hut", "tourism:hotel,tourism:guest_house,tourism:hostel,tourism:chalet,tourism:alpine_hut", 20, true),
  C("shop", "Courses", "supermarket", "supermarche,courses,epicerie,magasin,boulangerie,alimentation,carrefour,superette", "supermarket,convenience,bakery,general,farm", "shop:supermarket,shop:convenience,shop:bakery", 20, true),
  C("view", "Vues", "viewpoint", "point de vue,vue,panorama,belvedere,curiosite", "viewpoint,attraction", "tourism:viewpoint,tourism:attraction", 20, true),
  C("transport", "Transports", "train", "gare,train,bus,arret,tram,transport,station", "station,halt,bus_stop,tram_stop,ferry_terminal", "railway:station,railway:halt,amenity:bus_station", 25, true),
  C("parking", "Parkings", "parking", "parking,stationnement,se garer", "parking", "amenity:parking", 10, true),
  C("toilets", "Toilettes", "toilets", "toilettes,wc,sanitaires", "toilets", "amenity:toilets", 10, true),
  C("picnic", "Pique-nique", "picnic", "pique nique,picnic,barbecue,table", "picnic_site,bbq", "tourism:picnic_site,leisure:picnic_table", 12, true),
  C("hospital", "Hôpitaux", "hospital", "hopital,hopitaux,urgence,urgences,clinique,chu,centre hospitalier", "hospital,clinic", "amenity:hospital,amenity:clinic", 60, true),
  C("doctor", "Médecins", "clinic", "medecin,docteur,cabinet medical,sante", "doctors,clinic", "amenity:doctors", 25),
  C("pharmacy", "Pharmacies", "pharmacy", "pharmacie,medicament", "pharmacy", "amenity:pharmacy", 30),
  C("airport", "Aéroports", "airport", "aeroport,aerodrome,altiport,avion,airport", "", "aeroway:aerodrome", 120),
  C("fuel", "Stations-service", "fuel", "essence,station service,carburant,gazole,diesel", "fuel", "amenity:fuel", 30),
  C("charge", "Bornes de recharge", "charging-station", "borne,recharge,recharge electrique,borne electrique", "charging_station", "amenity:charging_station", 25),
  C("bank", "Banques et distributeurs", "bank", "banque,distributeur,dab,retrait,atm", "bank,atm", "amenity:bank,amenity:atm", 20),
  C("post", "Postes", "mail", "poste,bureau de poste,courrier", "post_office", "amenity:post_office", 20),
  C("police", "Police et gendarmerie", "police", "police,gendarmerie,commissariat", "police", "amenity:police", 40),
  C("info", "Offices de tourisme", "information-office", "office de tourisme,office du tourisme,information,maison de la montagne", "office", "information:office", 30),
  C("museum", "Musées et monuments", "museum", "musee,monument,chateau,ruine,patrimoine", "museum,monument,castle,ruins,archaeological_site", "tourism:museum,historic:castle,historic:monument,historic:ruins", 30),
  C("worship", "Églises et chapelles", "christian", "eglise,chapelle,abbaye,monastere,cathedrale", "christian,place_of_worship", "amenity:place_of_worship", 15),
  C("ski", "Stations de ski", "cable-car", "ski,station de ski,remontee mecanique,telesiege,telecabine,telepherique", "", "landuse:winter_sports,aerialway:station", 40),
  C("fly", "Parapente et vol libre", "ff_takeoff", "parapente,deltaplane,vol libre,decollage,atterrissage,ffvl,decollage parapente,atterrissage parapente", "ff_takeoff,ff_landing,ff_training,ff_site", "", 60),
  C("peak", "Sommets", "peak", "sommet,montagne,pic,pics", "", "natural:peak", 15),
  C("pass", "Cols", "mountain-pass", "col,cols,passage", "", "mountain_pass:yes,natural:saddle", 20),
  C("lake", "Lacs", "swimming", "lac,lacs,etang", "", "water:lake,natural:water", 25),
  C("waterfall", "Cascades", "waterfall", "cascade,chute d eau", "waterfall", "waterway:waterfall", 30),
  C("cave", "Grottes", "cave", "grotte,gouffre,caverne", "cave_entrance", "natural:cave_entrance", 30),
  C("pool", "Piscines et baignade", "swimming", "piscine,baignade,plage,nager", "swimming_pool,swimming,beach_resort", "leisure:swimming_pool,leisure:swimming_area,natural:beach", 25),
  C("school", "Écoles", "school", "ecole,college,lycee,universite", "school,college,university", "amenity:school,amenity:college,amenity:university", 15),
  C("bike", "Vélo", "sports", "velo,location velo,reparation velo", "bicycle,bicycle_rental", "shop:bicycle,amenity:bicycle_rental", 25),
];
const near1 = (a, b) => { // au plus une faute de frappe
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
};
/** Catégories qui correspondent à ce qui est tapé ; `whole` = le texte ne désigne que la catégorie */
export function suggestCategories(text) {
  const q = norm(text);
  if (q.length < 2) return [];
  const out = [];
  for (const c of CATEGORIES) {
    let score = 0;
    for (const w of [norm(c.label), ...c.words]) {
      const forms = [w, `${w}s`, `${w}x`];
      if (forms.includes(q)) score = Math.max(score, 5);
      else if (w.startsWith(q)) score = Math.max(score, 3 + q.length / w.length);
      else if (q.length > 4 && near1(q, w)) score = Math.max(score, 3.5);
      else if (q.length > 4 && w.length > q.length && near1(q, w.slice(0, q.length))) score = Math.max(score, 2.5);
    }
    if (score) out.push([score, c]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, 4).map(([s, c]) => ({ ...c, whole: s >= 3.7 || s === 3.5 }));
}

/* ── Photon (komoot) : recherche OSM au fil de la frappe, biaisée par la position ── */
const PHOTON = "https://photon.komoot.io";
const LETTER = { N: 1, W: 2, R: 3 };
function fromPhoton(f) {
  const p = f.properties;
  const [lng, lat] = f.geometry.coordinates;
  const place = [p.city ?? p.district, p.county ?? p.state, p.countrycode !== "FR" ? p.country : null].filter((x, i, a) => x && x !== p.name && a.indexOf(x) === i);
  const value = p.osm_value;
  return {
    id: `${p.osm_type}${p.osm_id}`, name: p.name ?? [p.housenumber, p.street].filter(Boolean).join(" "), class: p.osm_key, subclass: value,
    where: place.slice(0, 2).join(", "), lng, lat, fid: p.osm_id * 10 + LETTER[p.osm_type], layer: "poi",
    bbox: p.extent ? [p.extent[3], p.extent[1], p.extent[0], p.extent[2]] : null, // sud, nord, ouest, est
  };
}
async function photon(path, signal) {
  const r = await fetch(`${PHOTON}/${path}&lang=fr`, { signal });
  if (!r.ok) throw new Error(`Recherche ${r.status}`);
  return (await r.json()).features.map(fromPhoton);
}
function dedupe(list, near = 700) {
  const out = [];
  const ids = new Set();
  const byName = new Map();
  for (const r of list) {
    if (r.fid && ids.has(r.fid)) continue;
    const n = norm(r.name);
    const twins = byName.get(n) ?? [];
    const lim = n ? near : 12;
    if (twins.some((o) => Math.abs(o.lat - r.lat) < lim / 1e5 && haversine([o.lng, o.lat], [r.lng, r.lat]) < lim)) continue;
    if (r.fid) ids.add(r.fid);
    twins.push(r); byName.set(n, twins);
    out.push(r);
  }
  return out;
}

/* Catégories où un objet sans nom n'apprend rien */
const NEED_NAME = new Set(["peak", "pass", "lake", "worship", "ski", "school"]);
const areaCache = new Map();
/** Tous les objets OpenStreetMap d'une catégorie dans la zone affichée (jusqu'à 800) */
async function overpassArea(cat, [w, s, e, n]) {
  const key = `${cat.id}|${[w, s, e, n].map((v) => v.toFixed(2))}`;
  if (areaCache.has(key)) return areaCache.get(key);
  const groups = new Map();
  for (const t of cat.tags) { const [k, v] = t.split(":"); groups.set(k, [...(groups.get(k) ?? []), v]); }
  const need = NEED_NAME.has(cat.id) ? '["name"]' : "";
  const body = [...groups].map(([k, v]) => `nwr["${k}"~"^(${v.join("|")})$"]${need};`).join("");
  const p = overpassRace(`[out:json][timeout:20][bbox:${[s, w, n, e].map((v) => v.toFixed(4)).join(",")}];(${body});out tags center 800;`, null, 22000, { tries: 3 }).then((j) => j.elements.map((el) => {
    const t = el.tags ?? {};
    const hit = cat.tags.map((x) => x.split(":")).find(([k, v]) => t[k] === v) ?? ["", ""];
    const id = el.id * 10 + ({ node: 1, way: 2, relation: 3 })[el.type];
    return { id: `o${id}`, fid: id, name: t["name:fr"] ?? t.name ?? "", class: hit[0], subclass: hit[1], layer: "poi", lng: el.lon ?? el.center?.lon, lat: el.lat ?? el.center?.lat, ele: /^\d+$/.test(t.ele ?? "") ? Number(t.ele) : null };
  }).filter((r) => r.lng != null));
  p.catch(() => areaCache.delete(key));
  areaCache.set(key, p);
  if (areaCache.size > 40) areaCache.delete(areaCache.keys().next().value);
  return p;
}

/** Tout ce qui correspond à une catégorie : d'abord la carte (immédiat), puis Photon, puis OpenStreetMap au complet.
    `onPartial` reçoit la liste à chaque ajout. */
export async function searchCategory(cat, { center, bounds, extras, prepare }, onPartial) {
  const found = new Map(); // source → liste
  const inside = (r) => r.lng >= bounds[0] && r.lng <= bounds[2] && r.lat >= bounds[1] && r.lat <= bounds[3];
  const merge = () => dedupe([...found.values()].flat().map((r) => ({ ...r, dist: haversine(center, [r.lng, r.lat]) })).filter((r) => r.name || !NEED_NAME.has(cat.id)).filter((r) => r.dist < cat.km * 1000 || inside(r)).sort((a, b) => a.dist - b.dist), 45).slice(0, 900);
  const own = () => (extras?.() ?? []).filter((f) => cat.subs.includes(f.properties.subclass)).map((f) => ({ ...f.properties, id: `x${f.id}`, name: f.properties.name ?? "", layer: "poi", lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
  let ok = false;
  const add = (key) => (list) => { ok = true; found.set(key, list); const m = merge(); if (m.length) onPartial?.(m); };
  const [w, s, e, n] = bounds;
  const wide = e - w > 0.9 || n - s > 0.7; // au-delà, la demande serait trop lourde : on se limite au centre
  const box = wide ? [Math.max(w, center[0] - 0.45), Math.max(s, center[1] - 0.33), Math.min(e, center[0] + 0.45), Math.min(n, center[1] + 0.33)] : bounds;
  const half = haversine(center, [e, n]) / 1000;
  const jobs = [
    cat.subs.length && poisNear(bounds, cat.subs, center, 600).then(add("tuiles")),
    cat.subs.length && (add("cases")(own()), Promise.race([prepare?.(), new Promise((r) => setTimeout(r, 9000))]).then(() => add("cases")(own()))),
    cat.tags.length && photon(`reverse?lat=${center[1].toFixed(4)}&lon=${center[0].toFixed(4)}&radius=${Math.min(300, Math.max(cat.km, half)).toFixed(0)}&limit=50${cat.tags.map((t) => `&osm_tag=${t}`).join("")}`).then(add("photon")),
    cat.tags.length && overpassArea(cat, box).then(add("osm")),
  ].filter(Boolean);
  await Promise.allSettled(jobs);
  const list = merge();
  if (!list.length && !ok) throw new Error("Carte non téléchargée et connexion absente.");
  return { list, wide };
}

const WEIGHT = { city: 2.4, town: 2, village: 1.4, peak: 1.2, volcano: 1.2, lake: 1, aerodrome: 1.2, alpine_hut: 1.2, saddle: 0.8, glacier: 0.8, hamlet: 0.8, station: 0.6, country: 2.5, state: 2, administrative: 1.2, wetland: -1, bus_stop: -2.5, platform: -2.5, guidepost: -2, map: -2, board: -2, yes: -2.5, house: -2, residential: -1.5, service: -2, parking: -1 };
const BIG = new Set(["city", "country", "state", "town", "peak", "volcano", "administrative"]);
/** Note de pertinence : ressemblance du nom, puis proximité, puis importance (petit = mieux) */
export function rank(list, text, center, categories = []) {
  const q = norm(text);
  const words = q.split(" ");
  const generic = categories.some((c) => c.whole);
  const out = [];
  for (const r of list) {
    const n = norm(r.name);
    if (!n) continue;
    const at = n.indexOf(q);
    const hits = words.filter((w) => n.includes(w)).length;
    const match = n === q ? 0 : at === 0 ? 1 + (n.length - q.length) * 0.03 : at > 0 && n[at - 1] === " " ? 1.8 : hits === words.length ? 2.2 : 3 + (words.length - hits);
    const km = haversine(center, [r.lng, r.lat]) / 1000;
    if (km > 150 && (generic || match >= 1.8 || !BIG.has(r.subclass))) continue; // loin : seulement un lieu majeur au nom demandé
    if (km > 60 && match >= 3) continue;
    out.push([match * 1.6 + Math.log2(1 + km / 6) * 0.95 - (WEIGHT[r.subclass] ?? 0), { ...r, dist: km * 1000 }]);
  }
  return dedupe(out.sort((a, b) => a[0] - b[0]).map((x) => x[1])).slice(0, 40);
}
export async function searchText(q, center, signal) {
  const at = `&lat=${center[1].toFixed(4)}&lon=${center[0].toFixed(4)}`;
  return photon(`api?q=${encodeURIComponent(q)}${at}&limit=25`, signal);
}

/* ── Wikipédia ──────────────────────────────────────────────── */
const wikiCache = new Map();
const getJson = async (url, tries = 3) => {
  for (let i = 1; ; i++) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    if (!j.error) return j;
    if (i >= tries) throw new Error(j.error.code); // « trop occupé » : on réessaie un peu plus tard
    await new Promise((ok) => setTimeout(ok, 500 * i));
  }
};
async function summary(lang, title) {
  const j = await getJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`);
  if (j.type === "disambiguation" || !j.extract) return null;
  return { title: j.title, about: j.description, text: j.extract, image: j.thumbnail?.source ?? null, url: j.content_urls?.desktop?.page, lang, at: j.coordinates };
}
const NO_WIKI = new Set(["bus_stop", "parking", "toilets", "guidepost", "board", "map", "drinking_water", "supermarket", "bakery", "pharmacy", "restaurant", "fast_food", "cafe", "bar", "point", "spot", "residential", "house", "charging_station", "bank", "picnic_site", "fuel"]);
/** Résumé d'un lieu important : étiquettes OSM si elles existent, sinon article voisin de même nom */
export async function wikiFor(obj, tags) {
  const key = `${obj.name}|${obj.lng.toFixed(3)}|${obj.lat.toFixed(3)}|${tags ? 1 : 0}`;
  if (wikiCache.has(key)) return wikiCache.get(key);
  const p = (async () => {
    if (tags?.wikipedia) {
      const [lang, ...t] = tags.wikipedia.split(":");
      if (lang === "fr") return summary("fr", t.join(":"));
    }
    if (tags?.wikidata) {
      const j = await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${tags.wikidata}&props=sitelinks&sitefilter=frwiki|enwiki&format=json&origin=*`);
      const s = j.entities?.[tags.wikidata]?.sitelinks;
      if (s?.frwiki) return summary("fr", s.frwiki.title);
      if (s?.enwiki) return summary("en", s.enwiki.title);
    }
    if (tags?.wikipedia) { const [lang, ...t] = tags.wikipedia.split(":"); return summary(lang, t.join(":")); }
    if (!obj.name || NO_WIKI.has(obj.subclass)) return null;
    const area = ["city", "town", "village", "lake", "glacier", "island"].includes(obj.subclass ?? obj.class);
    const radius = area ? 6000 : 1800;
    const n = norm(obj.name);
    try {
      const j = await getJson(`https://fr.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${obj.lat.toFixed(5)}%7C${obj.lng.toFixed(5)}&gsradius=${radius}&gslimit=30&format=json&origin=*`);
      const hit = (j.query?.geosearch ?? []).find((g) => { const t = norm(g.title.replace(/\(.*\)/, "")); return t === n || (n.length > 4 && t.length > 4 && (t.startsWith(`${n} `) || n.startsWith(`${t} `))); });
      return hit ? summary("fr", hit.title) : null;
    } catch { // secours : article du même nom, accepté seulement s'il est situé au même endroit
      const r = await summary("fr", obj.name);
      return r?.at && haversine([r.at.lon, r.at.lat], [obj.lng, obj.lat]) < radius * 1.5 ? r : null;
    }
  })();
  p.catch(() => wikiCache.delete(key));
  wikiCache.set(key, p);
  return p;
}

/* ── Identifier un chemin ───────────────────────────────────── */
const SAC = {
  hiking: ["Facile", "T1 · sentier bien tracé, sans difficulté", 1],
  mountain_hiking: ["Moyen", "T2 · sentier de montagne, parfois raide", 2],
  demanding_mountain_hiking: ["Difficile", "T3 · pied sûr nécessaire, passages exposés possibles", 3],
  alpine_hiking: ["Très difficile", "T4 · parcours alpin, usage des mains par endroits", 4],
  demanding_alpine_hiking: ["Expert", "T5 · terrain alpin exigeant, escalade facile", 5],
  difficult_alpine_hiking: ["Expert", "T6 · rocher et pentes très exposées", 5],
  strolling: ["Très facile", "Promenade", 1],
};
const VISIBILITY = { excellent: "Toujours visible", good: "Bien visible", intermediate: "Visible par endroits", bad: "Peu visible, orientation nécessaire", horrible: "Presque invisible", no: "Aucune trace au sol" };
const SURFACE = { asphalt: "Goudron", paved: "Revêtu", concrete: "Béton", gravel: "Gravier", fine_gravel: "Gravier fin", compacted: "Stabilisé", ground: "Terre", dirt: "Terre", earth: "Terre", grass: "Herbe", rock: "Rocher", stone: "Pierre", pebblestone: "Galets", unpaved: "Non revêtu", sand: "Sable", wood: "Bois", scree: "Éboulis", paving_stones: "Pavés", sett: "Pavés", mud: "Boue", snow: "Neige", metal: "Métal" };
const HIGHWAY = { path: "Sentier", footway: "Voie piétonne", track: "Piste ou chemin d'exploitation", steps: "Escalier", cycleway: "Piste cyclable", bridleway: "Chemin cavalier", pedestrian: "Rue piétonne", via_ferrata: "Via ferrata", service: "Voie de service", residential: "Rue", unclassified: "Petite route", tertiary: "Route locale", secondary: "Route secondaire", primary: "Route principale", trunk: "Voie rapide", motorway: "Autoroute", living_street: "Zone de rencontre", minor: "Petite route" };
const NETWORK = { iwn: "international", nwn: "national (GR)", rwn: "régional", lwn: "local" };
const TRACK = { grade1: "Très roulante", grade2: "Bonne", grade3: "Moyenne", grade4: "Mauvaise", grade5: "Très mauvaise" };

/** Balisage peint, d'après osmc:symbol (couleur:fond:forme…) */
const PAINT = { red: "rouge", white: "blanc", yellow: "jaune", blue: "bleu", green: "vert", black: "noir", orange: "orange", brown: "marron", purple: "violet", gray: "gris" };
function paintOf(sym) {
  if (!sym) return "";
  const cols = [];
  for (const part of sym.split(":")) for (const c of part.split("_")) if (PAINT[c] && !cols.includes(PAINT[c])) cols.push(PAINT[c]);
  return cols.slice(0, 3).join("-");
}
export function describeWay(tags, routes, known) {
  const t = tags ?? {};
  const type = t.highway ?? known.subclass ?? known.class;
  const sac = SAC[t.sac_scale];
  const walking = ["path", "footway", "track", "steps", "bridleway", "via_ferrata", "cycleway"].includes(type);
  const marked = routes.filter((r) => ["hiking", "foot", "walking"].includes(r.route));
  const rows = [];
  if (walking && tags) rows.push(["Balisage", marked.length ? marked.slice(0, 5).map((r) => [r.ref && r.name && !r.name.includes(r.ref) ? `${r.ref} · ${r.name}` : r.name ?? r.ref ?? "Itinéraire balisé", [NETWORK[r.network], paintOf(r["osmc:symbol"])].filter(Boolean).join(", ")].filter(Boolean).join(" — ")) : "Aucun itinéraire balisé connu"]);
  if (t.trail_visibility) rows.push(["Trace", VISIBILITY[t.trail_visibility]]);
  const surface = t.surface ?? known.surface;
  if (surface) rows.push(["Sol", SURFACE[surface] ?? (surface === "unpaved" ? "Non revêtu" : surface)]);
  if (t.tracktype) rows.push(["État", TRACK[t.tracktype]]);
  if (t.width) rows.push(["Largeur", `${String(t.width).replace(".", ",")} m`]);
  if (t.assisted_trail === "yes" || t.safety_rope === "yes" || t.ladder === "yes" || t.rungs === "yes") rows.push(["Équipement", "Câbles, échelles ou marches"]);
  const mtb = t["mtb:scale"] ?? known.mtb_scale;
  if (mtb != null) rows.push(["VTT", `Difficulté S${mtb}`]);
  if (t.bicycle === "no") rows.push(["Vélo", "Interdit"]);
  if (["no", "private"].includes(t.foot ?? t.access)) rows.push(["Accès", "Privé ou interdit aux piétons"]);
  const others = routes.filter((r) => ["bicycle", "mtb"].includes(r.route));
  if (others.length) rows.push(["Itinéraire vélo", others.slice(0, 3).map((r) => r.name ?? r.ref ?? "Balisé")]);
  return {
    type: HIGHWAY[type] ?? "Chemin", name: t["name:fr"] ?? t.name ?? known.name ?? "", rows: rows.filter((r) => r[1]?.length), walking,
    level: sac ? { label: sac[0], text: sac[1], grade: sac[2] } : walking && tags && type === "path" ? { label: "Difficulté non renseignée", text: "OpenStreetMap ne donne pas de cotation pour ce sentier", grade: 0 } : null,
    marked: marked.length > 0,
  };
}
const wayCache = new Map();
/** Lit autour du point cliqué la voie la plus proche et ses itinéraires (API OpenStreetMap, Overpass en secours) */
export async function identifyWay({ lng, lat }, wanted, signal) {
  const tag = wanted.class === "aerialway" ? "aerialway" : "highway";
  const key = `${tag}${lng.toFixed(4)}|${lat.toFixed(4)}`;
  if (wayCache.has(key)) return wayCache.get(key);
  // L'API ne renvoie une voie que si l'un de ses points est dans le cadre : on y inclut le sommet le plus proche du clic
  const near = (wanted.coords ?? []).reduce((b, c) => { const d = Math.hypot((c[0] - lng) * 0.7, c[1] - lat); return d < b[0] && d < 0.004 ? [d, c] : b; }, [Infinity, [lng, lat]])[1];
  const dy = 0.00016;
  const dx = dy / Math.cos((lat * Math.PI) / 180);
  let els;
  try {
    const r = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${(Math.min(lng, near[0]) - dx).toFixed(6)},${(Math.min(lat, near[1]) - dy).toFixed(6)},${(Math.max(lng, near[0]) + dx).toFixed(6)},${(Math.max(lat, near[1]) + dy).toFixed(6)}`, { signal });
    if (!r.ok) throw new Error(String(r.status));
    els = (await r.json()).elements;
    const nodes = new Map(els.filter((e) => e.type === "node").map((e) => [e.id, [e.lon, e.lat]]));
    els = els.map((e) => (e.type === "way" ? { ...e, coords: e.nodes.map((n) => nodes.get(n)).filter(Boolean) } : e));
    if (!els.some((e) => e.type === "way" && e.tags?.[tag])) throw new Error("vide");
  } catch (err) {
    if (err.name === "AbortError") throw err;
    const j = await overpassRace(`[out:json][timeout:12];way(around:25,${lat},${lng})[${tag}]->.w;.w out tags geom;rel(bw.w)[type=route];out body;`, signal, 14000);
    els = j.elements.map((e) => (e.type === "way" ? { ...e, coords: e.geometry.map((g) => [g.lon, g.lat]) } : e));
  }
  const k = Math.cos((lat * Math.PI) / 180);
  const distTo = (cs) => {
    let best = Infinity;
    for (let i = 1; i < cs.length; i++) {
      const ax = (cs[i - 1][0] - lng) * k; const ay = cs[i - 1][1] - lat;
      const bx = (cs[i][0] - lng) * k - ax; const by = cs[i][1] - lat - ay;
      const l = bx * bx + by * by;
      const t = l ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / l)) : 0;
      best = Math.min(best, Math.hypot(ax + t * bx, ay + t * by) * 111320);
    }
    return best;
  };
  const same = (h) => (wanted.class === "path" ? ["path", "footway", "steps", "cycleway", "bridleway", "pedestrian", "via_ferrata"].includes(h) : wanted.class === "track" ? h === "track" : !["path", "footway", "steps", "track"].includes(h));
  const ways = els.filter((e) => e.type === "way" && e.tags?.[tag] && e.coords.length > 1).map((e) => [distTo(e.coords) + (tag === "aerialway" || same(e.tags.highway) ? 0 : 12), e]).sort((a, b) => a[0] - b[0]);
  if (!ways.length || ways[0][0] > 40) return null;
  const way = ways[0][1];
  const routes = els.filter((e) => e.type === "relation" && e.tags?.type === "route" && e.members?.some((m) => m.type === "way" && m.ref === way.id)).map((e) => e.tags);
  const out = { id: way.id, tags: way.tags, coords: way.coords, routes };
  wayCache.set(key, out);
  return out;
}

/* ── Pistes de ski ──────────────────────────────────────────── */
export const PISTE_LEVEL = {
  novice: ["Verte", "#1FA32B"], easy: ["Bleue", "#0B4FDB"], intermediate: ["Rouge", "#E01B22"], advanced: ["Noire", "#14141A"],
  expert: ["Noire, très difficile", "#14141A"], freeride: ["Hors-piste balisé", "#E08A00"], extreme: ["Extrême", "#14141A"],
};
export const PISTE_TYPE = { downhill: "Piste de descente", nordic: "Piste de ski de fond", skitour: "Itinéraire de ski de randonnée", sled: "Piste de luge", connection: "Liaison", snow_park: "Snowpark", hike: "Raquettes ou marche sur neige", playground: "Jardin d'enfants", ski_jump: "Tremplin", ice_skate: "Patinoire" };
export const GROOMING = { classic: "Damée (classique)", skating: "Damée (skating)", "classic+skating": "Damée (classique et skating)", mogul: "À bosses", backcountry: "Non damée", scooter: "Tracée au scooter", yes: "Damée", no: "Non damée" };
const pisteQuery = (b, t) => `[out:json][timeout:${t}][bbox:${b.map((v) => v.toFixed(4)).join(",")}];way["piste:type"]["piste:abandoned"!="yes"]->.a;rel["route"~"^(piste|ski)$"]->.r;way(r.r)->.b;(.a;.b;);out tags geom qt;.r out body;`;
export async function fetchPistes(bbox, opts = {}) {
  const json = await overpassRace(pisteQuery(bbox, 50), null, 60000, opts);
  const extra = new Map(); // étiquettes portées par la relation
  for (const r of json.elements) if (r.type === "relation") for (const m of r.members ?? []) if (m.type === "way") extra.set(m.ref, { ...extra.get(m.ref), ...r.tags });
  const out = [];
  for (const el of json.elements) {
    if (el.type !== "way" || !el.geometry) continue;
    const t = { ...extra.get(el.id), ...el.tags };
    const type = (t["piste:type"] ?? "").split(";")[0];
    if (!type) continue;
    const coords = el.geometry.map((g) => [Math.round(g.lon * 1e5) / 1e5, Math.round(g.lat * 1e5) / 1e5]);
    const a = coords[0];
    const z = coords[coords.length - 1];
    const closed = a[0] === z[0] && a[1] === z[1] && coords.length > 3;
    const area = closed && (t.area === "yes" || type === "snow_park" || type === "playground" || (type === "downhill" && !t.highway && t.area !== "no"));
    const p = { kind: "piste", fid: el.id * 10 + 2, type, area: area ? 1 : 0 };
    const name = t["piste:name"] ?? t["name:fr"] ?? (type === "hike" || !t.highway ? t.name : null);
    if (name) p.name = name;
    if (t["piste:difficulty"]) p.level = t["piste:difficulty"];
    if (t["piste:ref"]) p.ref = t["piste:ref"];
    if (t["piste:grooming"]) p.grooming = t["piste:grooming"];
    if (t["piste:lit"] ?? t.lit) p.lit = t["piste:lit"] ?? t.lit;
    if (t["piste:oneway"] === "no") p.both = 1;
    p.label = [p.ref && name && !name.includes(p.ref) ? p.ref : "", name ?? p.ref ?? ""].filter(Boolean).join(" ");
    out.push({ type: "Feature", id: p.fid, properties: p, geometry: area ? { type: "Polygon", coordinates: [coords] } : { type: "LineString", coordinates: coords } });
  }
  return out;
}
/** Recolle les tronçons successifs d'une même piste, du haut vers le bas */
export function wholePiste(id, features) {
  const lines = features.filter((f) => f.geometry.type === "LineString");
  const start = lines.find((f) => f.id === id);
  if (!start) return null;
  const same = lines.filter((f) => f.id !== id && f.properties.label && f.properties.label === start.properties.label && f.properties.level === start.properties.level);
  const eq = (a, b) => Math.abs(a[0] - b[0]) < 2e-5 && Math.abs(a[1] - b[1]) < 2e-5;
  let coords = start.geometry.coordinates;
  const ids = [id];
  for (let go = true; go && ids.length < 60;) {
    go = false;
    for (const f of same) {
      if (ids.includes(f.id)) continue;
      const c = f.geometry.coordinates;
      if (eq(c[0], coords[coords.length - 1])) coords = [...coords, ...c.slice(1)];
      else if (eq(c[c.length - 1], coords[0])) coords = [...c, ...coords.slice(1)];
      else continue;
      ids.push(f.id); go = true;
    }
  }
  return { coords, ids };
}
export { norm };
