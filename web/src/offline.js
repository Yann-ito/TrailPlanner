/* ═══════════════════════════════════════════════════════════════
   Cartes hors-ligne, à la manière d'Organic Maps
   - tuiles vectorielles OpenFreeMap + relief Terrarium dans IndexedDB
   - téléchargement par région, reprenable, dans les limites d'OpenFreeMap
     (≤ 3 000 tuiles et ≤ 50 Mo par téléchargement lancé par l'utilisateur,
      ≤ 4 requêtes simultanées)
   - sentiers reconstruits aux zooms 11–13, où les tuiles les omettent
   - index de recherche local
═══════════════════════════════════════════════════════════════ */
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { fromGeojsonVt } from "vt-pbf";
import REGION_TREE from "./gen/regions.json";

const TILEJSON = "https://tiles.openfreemap.org/planet";
const FONT_URL = (font, range) => `https://tiles.openfreemap.org/fonts/${encodeURIComponent(font)}/${range}.pbf`;
const DEM_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const FONTS = ["Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"];
const FONT_RANGES = ["0-255", "256-511", "512-767", "8192-8447"];
export const MAX_ZOOM = 14;
export const DEM_ZOOM = 12;
export const PART_TILES = 3000;
export const PART_BYTES = 50 * 1024 * 1024;
const PARALLEL = 4;

const isAbort = (e) => e?.name === "AbortError";
const abortErr = () => new DOMException("Annulé", "AbortError");

/* ── IndexedDB ───────────────────────────────────────────────── */
let dbPromise = null;
function openDB() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("trailplanner-offline", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("tiles");
      db.createObjectStore("regions", { keyPath: "id" });
      db.createObjectStore("names");
      db.createObjectStore("extras");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
const wrap = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
export const idbGet = async (store, key) => wrap((await openDB()).transaction(store).objectStore(store).get(key));
const idbAll = async (store) => wrap((await openDB()).transaction(store).objectStore(store).getAll());
export async function idbWrite(store, fn) {
  const tx = (await openDB()).transaction(store, "readwrite");
  fn(tx.objectStore(store));
  return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error ?? new Error("Stockage plein")); });
}

const pipe = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
const gzip = (d) => pipe(d, new CompressionStream("gzip"));
const gunzip = (d) => pipe(d, new DecompressionStream("gzip"));

/* On n'interroge la base que si une région est présente */
let hasLocal = false;
async function readLocal(key) {
  if (!hasLocal) return null;
  try { return (await idbGet("tiles", key)) ?? null; } catch { return null; }
}

/* ── Accès aux tuiles : local d'abord, réseau ensuite ────────── */
let template = null;
let templatePromise = null;
const TPL_KEY = "trailplanner.tileTemplate";
export function getTemplate() {
  if (template) return Promise.resolve(template);
  templatePromise ??= fetch(TILEJSON).then(async (r) => {
    if (!r.ok) throw new Error(`OpenFreeMap ${r.status}`);
    template = (await r.json()).tiles[0];
    try { localStorage.setItem(TPL_KEY, template); } catch { /* stockage indisponible */ }
    return template;
  }).catch((e) => { templatePromise = null; throw e; });
  return templatePromise;
}
/** Date des données OSM, lue dans l'adresse des tuiles (…/20261214_190122_pt/…) */
export const templateDate = (tpl) => {
  const m = /\/(\d{4})(\d{2})(\d{2})_/.exec(tpl ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

async function netTile(z, x, y, signal) {
  const tpl = await getTemplate();
  const res = await fetch(tpl.replace("{z}", z).replace("{x}", x).replace("{y}", y), { signal });
  if (res.status === 204 || res.status === 404) return new Uint8Array(0);
  if (!res.ok) throw Object.assign(new Error(`Tuile ${res.status}`), { status: res.status });
  return new Uint8Array(await res.arrayBuffer());
}

const mem = new Map(); // petit cache mémoire (tuiles décompressées)
export function loadTile(z, x, y) {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(new Uint8Array(0));
  x = ((x % n) + n) % n;
  const key = `${z}/${x}/${y}`;
  const hit = mem.get(key);
  if (hit) { mem.delete(key); mem.set(key, hit); return hit; }
  const p = (async () => {
    const local = await readLocal(`v/${key}`);
    return local ? gunzip(local) : netTile(z, x, y);
  })();
  p.catch(() => mem.delete(key));
  mem.set(key, p);
  if (mem.size > 400) mem.delete(mem.keys().next().value);
  return p;
}

export async function loadDemBlob(z, x, y, signal) {
  const local = await readLocal(`d/${z}/${x}/${y}`);
  if (local) return new Blob([local], { type: "image/png" });
  const res = await fetch(DEM_URL(z, x, y), { signal });
  if (!res.ok) throw new Error(`Relief ${res.status}`);
  return res.blob();
}

async function loadGlyphs(font, range) {
  const local = await readLocal(`g/${font}/${range}`);
  if (local) return local;
  const res = await fetch(FONT_URL(font, range));
  if (!res.ok) throw new Error(`Police ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/* ── Sentiers : une seule source du zoom 11 au zoom 14 ───────────
   Les tuiles OpenMapTiles n'ont presque aucun sentier sous le zoom 14, y compris
   celles que MapLibre choisit pour le lointain en 3D. On reconstruit donc chaque
   tuile à partir des tuiles z14 (z13 pour les vues d'ensemble au zoom 11). */
const HIKE_POI = new Set(["drinking_water", "alpine_hut", "wilderness_hut", "shelter", "camp_site", "camp_pitch", "viewpoint", "station", "halt", "picnic_site"]);
const TRAIL_CLASSES = new Set(["path", "track"]);
const SKIP_SUB = new Set(["platform", "corridor"]);
const KEEP = ["class", "subclass", "surface", "mtb_scale", "brunnel"];
const trailCache = new Map();
const partCache = new Map();
/* Rend la main entre deux tuiles pour que la carte reste fluide */
const breathe = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; c.port2.postMessage(0); });

/** Sentiers et points de randonnée d'une tuile, gardés pour les zooms voisins */
function trailPart(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!partCache.has(key)) {
    const p = (async () => {
      const lines = [];
      const points = [];
      const lifts = [];
      const buf = await loadTile(z, x, y);
      if (!buf.byteLength) return { lines, points, lifts };
      await breathe();
      const layers = new VectorTile(new Pbf(buf)).layers;
      const t = layers.transportation;
      for (let k = 0; t && k < t.length; k++) {
        const f = t.feature(k);
        const p2 = f.properties;
        if (p2.class === "aerialway" && f.type === 2) { cutLift(f, t.extent, x, y, lifts); continue; }
        if (f.type !== 2 || !TRAIL_CLASSES.has(p2.class) || SKIP_SUB.has(p2.subclass) || p2.indoor) continue;
        const tags = {};
        for (const q of KEEP) if (p2[q] != null) tags[q] = p2[q];
        lines.push([tags, f.loadGeometry().map((g) => g.map((q) => [(q.x * 4096) / t.extent, (q.y * 4096) / t.extent]))]);
      }
      const poi = layers.poi;
      for (let k = 0; poi && k < poi.length; k++) {
        const f = poi.feature(k);
        const q = f.properties;
        if (f.type !== 1 || !HIKE_POI.has(q.subclass)) continue;
        const g = f.loadGeometry()[0][0];
        if (g.x < 0 || g.y < 0 || g.x >= poi.extent || g.y >= poi.extent) continue;
        const tags = { class: q.class, subclass: q.subclass, rank: q.rank ?? 99 };
        for (const nk of ["name", "name:fr", "name:latin"]) if (q[nk]) tags[nk] = q[nk];
        points.push([f.id, (g.x * 4096) / poi.extent, (g.y * 4096) / poi.extent, tags]);
      }
      return { lines, points, lifts };
    })();
    p.catch(() => partCache.delete(key));
    partCache.set(key, p);
    if (partCache.size > 900) partCache.delete(partCache.keys().next().value);
  }
  return partCache.get(key);
}
/* Niveau de difficulté : les tuiles ne l'ont pas. Les chemins cotés d'OpenStreetMap (case « s ») sont superposés
   aux tracés des tuiles, morceau par morceau : un même trait peut être facile puis difficile. */
const gradeCells = new Map(); // case → { sig, ways: [{ g, box, p }] }
let gradeVer = 0;
export function setGrades(id, list) {
  const sig = `${list.length}:${list.reduce((s, w) => (s * 31 + w.length * w[0] + w[1] + w[w.length - 1]) | 0, 7)}`;
  const old = gradeCells.get(id);
  if (old?.sig === sig) return;
  gradeCells.set(id, { sig, ways: list.map((w) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 1; i < w.length; i += 2) { b[0] = Math.min(b[0], w[i]); b[1] = Math.min(b[1], w[i + 1]); b[2] = Math.max(b[2], w[i]); b[3] = Math.max(b[3], w[i + 1]); } return { g: w[0], box: b, p: w }; }) });
  if (!list.length && !old) return;
  gradeVer += 1;
  trailCache.clear();
  trailEvents.onGrades?.();
}
const HASH = 128;
function gradeLines(z, x, y, lines) {
  const n = 2 ** z;
  const lngAt = (v) => (v / n) * 360 - 180;
  const latAt = (v) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n)));
  const box = [lngAt(x), latAt(y + 1), lngAt(x + 1), latAt(y)].map((v) => v * 1e5);
  const near = [];
  for (const { ways } of gradeCells.values()) for (const w of ways) if (w.box[0] <= box[2] && w.box[2] >= box[0] && w.box[1] <= box[3] && w.box[3] >= box[1]) near.push(w);
  if (!near.length) return lines;
  const perM = 4096 / ((40075016.7 * Math.cos((latAt(y + 0.5) * Math.PI) / 180)) / n);
  const tol = Math.max(3, 7 * perM);
  const grid = new Map();
  const X = (v) => ((v / 1e5 + 180) / 360 * n - x) * 4096;
  const Y = (v) => { const s = Math.sin((v / 1e5 * Math.PI) / 180); return ((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - y) * 4096; };
  for (const w of near) {
    let ax = X(w.p[1]); let ay = Y(w.p[2]);
    for (let i = 3; i < w.p.length; i += 2) {
      const bx = X(w.p[i]); const by = Y(w.p[i + 1]);
      const [x0, x1, y0, y1] = [Math.min(ax, bx) - tol, Math.max(ax, bx) + tol, Math.min(ay, by) - tol, Math.max(ay, by) + tol];
      if (x1 > -300 && x0 < 4396 && y1 > -300 && y0 < 4396) {
        const seg = [ax, ay, bx, by, w.g];
        for (let gx = Math.floor(Math.max(x0, -300) / HASH); gx <= Math.floor(Math.min(x1, 4396) / HASH); gx++) for (let gy = Math.floor(Math.max(y0, -300) / HASH); gy <= Math.floor(Math.min(y1, 4396) / HASH); gy++) { const k = gx * 1000 + gy; const c = grid.get(k); if (c) c.push(seg); else grid.set(k, [seg]); }
      }
      ax = bx; ay = by;
    }
  }
  const levelAt = (a, b) => {
    const mx = (a[0] + b[0]) / 2; const my = (a[1] + b[1]) / 2;
    const dx = b[0] - a[0]; const dy = b[1] - a[1]; const len = Math.hypot(dx, dy) || 1;
    let best = tol; let g = 0;
    for (const s of grid.get(Math.floor(mx / HASH) * 1000 + Math.floor(my / HASH)) ?? []) {
      const ex = s[2] - s[0]; const ey = s[3] - s[1]; const l = ex * ex + ey * ey;
      if (!l || (len > tol && Math.abs(dx * ex + dy * ey) < 0.75 * len * Math.sqrt(l))) continue; // un chemin qui croise n'est pas le même chemin
      const t = Math.max(0, Math.min(1, ((mx - s[0]) * ex + (my - s[1]) * ey) / l));
      const d = Math.hypot(s[0] + t * ex - mx, s[1] + t * ey - my);
      if (d < best) { best = d; g = s[4]; }
    }
    return g;
  };
  const out = [];
  for (const [tags, rings] of lines) {
    const by = [[], [], []];
    for (const r of rings) {
      let g = levelAt(r[0], r[1] ?? r[0]); let run = [r[0]];
      for (let i = 1; i < r.length; i++) {
        const h = levelAt(r[i - 1], r[i]);
        if (h !== g) { if (run.length > 1) by[g].push(run); run = [r[i - 1]]; g = h; }
        run.push(r[i]);
      }
      if (run.length > 1) by[g].push(run);
    }
    by.forEach((list, g) => { if (list.length) out.push([g ? { ...tags, grade: g } : tags, list]); });
  }
  return out;
}

/** Longueur difficile et experte d'un tracé, en mètres ; `known` : la difficulté des chemins de la zone est connue */
export function gradesAlong(coords) {
  const out = { hard: 0, expert: 0, known: false };
  if (coords.length < 2) return out;
  const [cx, cy] = coords[coords.length >> 1];
  out.known = gradeCells.has(`s/${Math.floor(cx / CELL)},${Math.floor(cy / CELL)}`);
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of coords) { b[0] = Math.min(b[0], x * 1e5); b[1] = Math.min(b[1], y * 1e5); b[2] = Math.max(b[2], x * 1e5); b[3] = Math.max(b[3], y * 1e5); }
  const kx = Math.cos((cy * Math.PI) / 180) * 1.1132; const ky = 1.1132; // 1e-5 degré en mètres
  const S = 60; // m
  const grid = new Map();
  for (const { ways } of gradeCells.values()) for (const w of ways) {
    if (w.box[0] > b[2] + 20 || w.box[2] < b[0] - 20 || w.box[1] > b[3] + 20 || w.box[3] < b[1] - 20) continue;
    for (let i = 3; i < w.p.length; i += 2) {
      const s = [w.p[i - 2] * kx, w.p[i - 1] * ky, w.p[i] * kx, w.p[i + 1] * ky, w.g];
      for (let gx = Math.floor((Math.min(s[0], s[2]) - 12) / S); gx <= Math.floor((Math.max(s[0], s[2]) + 12) / S); gx++) for (let gy = Math.floor((Math.min(s[1], s[3]) - 12) / S); gy <= Math.floor((Math.max(s[1], s[3]) + 12) / S); gy++) { const k = `${gx},${gy}`; const c = grid.get(k); if (c) c.push(s); else grid.set(k, [s]); }
    }
  }
  if (!grid.size) return out;
  for (let i = 1; i < coords.length; i++) {
    const [ax, ay, bx, by] = [coords[i - 1][0] * 1e5 * kx, coords[i - 1][1] * 1e5 * ky, coords[i][0] * 1e5 * kx, coords[i][1] * 1e5 * ky];
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(len / 25));
    for (let q = 0; q < n; q++) {
      const t = (q + 0.5) / n; const mx = ax + (bx - ax) * t; const my = ay + (by - ay) * t;
      let best = 12; let g = 0;
      for (const s of grid.get(`${Math.floor(mx / S)},${Math.floor(my / S)}`) ?? []) {
        const ex = s[2] - s[0]; const ey = s[3] - s[1]; const l = ex * ex + ey * ey;
        if (!l || (len > 6 && Math.abs((bx - ax) * ex + (by - ay) * ey) < 0.7 * len * Math.sqrt(l))) continue;
        const u = Math.max(0, Math.min(1, ((mx - s[0]) * ex + (my - s[1]) * ey) / l));
        const d = Math.hypot(s[0] + u * ex - mx, s[1] + u * ey - my);
        if (d < best) { best = d; g = s[4]; }
      }
      if (g === 1) out.hard += len / n; else if (g === 2) out.expert += len / n;
    }
  }
  return out;
}

export const trailEvents = { onPartial: null, onGrades: null };
async function buildTrailTile(z, x, y) {
  const from = z === 11 ? 13 : MAX_ZOOM;
  const n = 2 ** (from - z);
  const coords = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) coords.push([i, j]);
  const total = coords.length;
  const lines = [];
  const points = [];
  let failed = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (coords.length) {
      const [i, j] = coords.shift();
      let part;
      try { part = await trailPart(from, x * n + i, y * n + j); } catch { failed += 1; continue; }
      if (part.ver !== gradeVer) { part.graded = gradeCells.size ? gradeLines(from, x * n + i, y * n + j, part.lines) : part.lines; part.ver = gradeVer; }
      for (const [tags, rings] of part.graded) {
        const geometry = [];
        for (const ring of rings) {
          const out = [];
          let lx = NaN;
          let ly = NaN;
          ring.forEach(([gx, gy], q) => {
            const px = Math.round((i * 4096 + gx) / n);
            const py = Math.round((j * 4096 + gy) / n);
            if (n > 1 && q && q < ring.length - 1 && Math.abs(px - lx) + Math.abs(py - ly) < 3) return;
            if (px === lx && py === ly) return;
            out.push([px, py]); lx = px; ly = py;
          });
          if (out.length > 1) geometry.push(out);
        }
        if (geometry.length) lines.push({ type: 2, geometry, tags });
      }
      if (z >= 12) for (const [id, gx, gy, tags] of part.points) points.push({ id, type: 1, geometry: [[Math.round((i * 4096 + gx) / n), Math.round((j * 4096 + gy) / n)]], tags });
    }
  }));
  if (failed === total) throw new Error("Sentiers indisponibles hors connexion");
  const out = {};
  if (lines.length) out.trails = { features: lines };
  if (points.length) out.poi = { features: points };
  return { data: fromGeojsonVt(out, { version: 2, extent: 4096 }), partial: failed > 0 };
}
const retried = new Map();
function loadTrails(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!trailCache.has(key)) {
    const p = buildTrailTile(z, x, y).then(({ data, partial }) => {
      if (partial) { // tuile incomplète : on l'affiche, puis on la redemande au lieu de la garder ainsi
        trailCache.delete(key);
        const k = (retried.get(key) ?? 0) + 1;
        retried.set(key, k);
        if (k <= 5 && navigator.onLine !== false) setTimeout(() => trailEvents.onPartial?.({ z, x, y }), 1500 * k);
      } else retried.delete(key);
      return data;
    });
    p.catch(() => trailCache.delete(key));
    trailCache.set(key, p);
    if (trailCache.size > 260) trailCache.delete(trailCache.keys().next().value);
  }
  return trailCache.get(key);
}

/** Lieux d'une catégorie dans un cadre, du plus proche au plus lointain (marche hors connexion) */
export async function poisNear([w, s, e, n], subs, [clng, clat], limit = 60) {
  const N = 2 ** MAX_ZOOM;
  const cx = Math.floor(lng2x(clng, MAX_ZOOM));
  const cy = Math.floor(lat2y(clat, MAX_ZOOM));
  const R = 7; // au plus 15 × 15 tuiles autour du centre
  const tiles = [];
  for (let x = Math.max(cx - R, Math.floor(lng2x(w, MAX_ZOOM))); x <= Math.min(cx + R, Math.floor(lng2x(e, MAX_ZOOM))); x++) {
    for (let y = Math.max(cy - R, Math.floor(lat2y(n, MAX_ZOOM))); y <= Math.min(cy + R, Math.floor(lat2y(s, MAX_ZOOM))); y++) tiles.push([x, y]);
  }
  tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  const want = new Set(subs);
  const seen = new Set();
  const out = [];
  let failed = 0;
  const total = tiles.length;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (tiles.length) {
      const [x, y] = tiles.shift();
      let buf;
      try { buf = await loadTile(MAX_ZOOM, x, y); } catch { failed += 1; continue; }
      if (!buf.byteLength) continue;
      const l = new VectorTile(new Pbf(buf)).layers.poi;
      for (let i = 0; l && i < l.length; i++) {
        const f = l.feature(i);
        const p = f.properties;
        if (f.type !== 1 || !want.has(p.subclass) || seen.has(f.id)) continue;
        const g = f.loadGeometry()[0][0];
        if (g.x < 0 || g.y < 0 || g.x > l.extent || g.y > l.extent) continue;
        seen.add(f.id);
        const lng = ((x + g.x / l.extent) / N) * 360 - 180;
        const lat = (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / l.extent)) / N)));
        if (lng < w || lng > e || lat < s || lat > n) continue;
        const k = Math.cos((clat * Math.PI) / 180);
        out.push({ id: `p${f.id}`, name: p["name:fr"] ?? p.name ?? "", layer: "poi", subclass: p.subclass, class: p.class, fid: f.id, lng, lat, dist: Math.hypot((lng - clng) * k, lat - clat) * 111320 });
      }
    }
  }));
  if (total && failed === total) throw new Error("Carte non téléchargée et connexion absente.");
  return out.sort((a, b) => a.dist - b.dist).slice(0, limit);
}

/* ── Compléments OpenStreetMap par cases d'un quart de degré ──────
   « m » : pistes, lignes électriques, sources, cabanes, vol libre
   « d » : horaires, services et contacts des lieux
   « s » : chemins difficiles ou peu visibles
   Gardées sur l'appareil ; en ligne, une copie de plus d'un jour est relue en arrière-plan. */
export const CELL = 0.25;
const DAY = 864e5;
const CELLS_V = 5; // à augmenter quand le contenu des cases « m » change : les régions se recomplètent seules
const cellKey = (kind, x, y) => `${kind === "m" ? "c4" : "c3"}/${kind}/${x},${y}`;
const oldCell = async (kind, x, y) => (await idbGet("extras", cellKey(kind, x, y)).catch(() => null)) ?? (kind === "m" ? await idbGet("extras", `c3/m/${x},${y}`).then((r) => r && { ...r, t: 1 }).catch(() => null) : null);
const cellBox = (x, y) => [y * CELL, x * CELL, (y + 1) * CELL, (x + 1) * CELL]; // sud, ouest, nord, est
export const cellHooks = { fetch: null, onData: null }; // fournis par l'app
const fresh = new Set();
export async function readCell(kind, x, y) {
  const key = cellKey(kind, x, y);
  const id = `${kind}/${x},${y}`;
  const old = await oldCell(kind, x, y);
  const pull = async () => {
    const v = await cellHooks.fetch(kind, cellBox(x, y));
    fresh.add(id);
    idbWrite("extras", (s) => s.put({ t: Date.now(), v }, key)).catch(() => {});
    cellHooks.onData?.(kind, id, v, Date.now());
  };
  if (!old) { await pull(); return true; }
  cellHooks.onData?.(kind, id, old.v, old.t);
  if (!fresh.has(id) && Date.now() - old.t > DAY && navigator.onLine !== false) { fresh.add(id); pull().catch(() => fresh.delete(id)); }
  return true;
}
/** Lit sur l'appareil la case d'un point, sans réseau */
export async function peekCell(kind, lng, lat) {
  const [x, y] = [Math.floor(lng / CELL), Math.floor(lat / CELL)];
  const old = await oldCell(kind, x, y);
  if (old) cellHooks.onData?.(kind, `${kind}/${x},${y}`, old.v, old.t);
}
/** Cases traversées par une région */
function cellsOf(region) {
  const set = new Set();
  const N = 2 ** DEM_ZOOM;
  for (const [z, x, y] of planRegion(region).dem) {
    if (z !== DEM_ZOOM) continue;
    for (const [i, j] of [[0.02, 0.02], [0.98, 0.02], [0.02, 0.98], [0.98, 0.98]]) {
      const lng = ((x + i) / N) * 360 - 180;
      const lat = (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + j)) / N)));
      set.add(`${Math.floor(lng / CELL)},${Math.floor(lat / CELL)}`);
    }
  }
  return [...set].map((k) => k.split(",").map(Number));
}

/* ── Remontées mécaniques : tronçons des tuiles recollés en lignes entières ── */
/** Découpe une ligne au bord de sa tuile */
function cutLift(f, E, x, y, dst) {
  for (const g of f.loadGeometry()) {
    let cur = null;
    for (let j = 1; j < g.length; j++) {
      const { x: ax, y: ay } = g[j - 1]; const { x: bx, y: by } = g[j];
      let t0 = 0; let t1 = 1; let ok = true;
      for (const [d, q] of [[ax - bx, ax], [bx - ax, E - ax], [ay - by, ay], [by - ay, E - ay]]) { if (!d) { if (q < 0) ok = false; } else if (d < 0) t0 = Math.max(t0, q / d); else t1 = Math.min(t1, q / d); }
      if (!ok || t0 >= t1) { cur = null; continue; }
      const at = (t) => [x + (ax + (bx - ax) * t) / E, y + (ay + (by - ay) * t) / E];
      if (!cur || t0 > 0) { cur = { type: f.properties.subclass, pts: [at(t0)] }; dst.push(cur); }
      cur.pts.push(at(t1));
      if (t1 < 1) cur = null;
    }
  }
}
const liftStore = new Map(); // ligne entière → même objet d'un appel à l'autre (profil conservé)
export async function liftsIn([w, s, e, n]) {
  const N = 2 ** MAX_ZOOM;
  const todo = [];
  for (let x = Math.floor(lng2x(w, MAX_ZOOM)); x <= Math.floor(lng2x(e, MAX_ZOOM)); x++) for (let y = Math.floor(lat2y(n, MAX_ZOOM)); y <= Math.floor(lat2y(s, MAX_ZOOM)); y++) todo.push([x, y]);
  if (todo.length > 90) return [];
  const seen = new Set(todo.map((t) => t.join("/")));
  const segs = [];
  for (let list = todo, round = 0; list.length && round < 5; round++) {
    const next = [];
    await Promise.all(list.map(async ([x, y]) => {
      const t = await trailPart(MAX_ZOOM, x, y).catch(() => null);
      if (!t?.lifts?.length) return;
      segs.push(...t.lifts);
      // une ligne coupée au bord continue dans la tuile voisine
      for (const g of t.lifts) for (const [px, py] of [g.pts[0], g.pts[g.pts.length - 1]]) {
        for (const [nx, ny, hit] of [[x - 1, y, px <= x + 1e-6], [x + 1, y, px >= x + 1 - 1e-6], [x, y - 1, py <= y + 1e-6], [x, y + 1, py >= y + 1 - 1e-6]]) {
          const k = `${nx}/${ny}`;
          if (hit && !seen.has(k)) { seen.add(k); next.push([nx, ny]); }
        }
      }
    }));
    list = next;
  }
  const near = (a, b) => Math.abs(a[0] - b[0]) < 0.0012 && Math.abs(a[1] - b[1]) < 0.0012;
  const edge = (p) => Math.abs(p[0] - Math.round(p[0])) < 1e-6 || Math.abs(p[1] - Math.round(p[1])) < 1e-6;
  const left = segs.map((g) => ({ type: g.type, pts: g.pts }));
  const out = [];
  while (left.length) {
    const cur = left.pop();
    for (let go = true; go;) {
      go = false;
      for (let i = 0; i < left.length; i++) {
        const o = left[i];
        if (o.type !== cur.type) continue;
        const A = cur.pts[0]; const Z = cur.pts[cur.pts.length - 1]; const a = o.pts[0]; const z = o.pts[o.pts.length - 1];
        if (edge(Z) && near(Z, a)) cur.pts = [...cur.pts, ...o.pts.slice(1)];
        else if (edge(Z) && near(Z, z)) cur.pts = [...cur.pts, ...[...o.pts].reverse().slice(1)];
        else if (edge(A) && near(A, z)) cur.pts = [...o.pts, ...cur.pts.slice(1)];
        else if (edge(A) && near(A, a)) cur.pts = [...[...o.pts].reverse(), ...cur.pts.slice(1)];
        else continue;
        left.splice(i, 1); go = true; break;
      }
    }
    const toLL = ([x, y]) => [(x / N) * 360 - 180, (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N)))];
    const coords = cur.pts.map(toLL);
    const k = `${cur.type}|${coords[0].map((v) => v.toFixed(4))}|${coords[coords.length - 1].map((v) => v.toFixed(4))}`;
    if (!liftStore.has(k)) liftStore.set(k, { type: cur.type, coords });
    out.push(liftStore.get(k));
  }
  return out;
}

/** Protocoles MapLibre : omt:// (carte), trails:// (sentiers), glyphs:// (polices) */
export function registerProtocols(maplibregl) {
  const zxy = (url) => url.split("/").slice(-3).map(Number);
  const copy = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  maplibregl.addProtocol("omt", async ({ url }) => ({ data: copy(await loadTile(...zxy(url))) }));
  maplibregl.addProtocol("trails", async ({ url }) => ({ data: copy(await loadTrails(...zxy(url))) }));
  maplibregl.addProtocol("glyphs", async ({ url }) => {
    const [font, range] = url.replace("glyphs://", "").split("/").map(decodeURIComponent);
    return { data: copy(await loadGlyphs(font, range.replace(".pbf", ""))) };
  });
}

/* ═══════════════════════════════════════════════════════════════
   RÉGIONS
═══════════════════════════════════════════════════════════════ */
function decodeRings(str) {
  return str.split(" ").map((s) => {
    const v = [];
    let cur = 0;
    let shift = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i) - 63;
      cur |= (c & 31) << shift;
      if (c >= 32) shift += 5; else { v.push(cur & 1 ? ~(cur >> 1) : cur >> 1); cur = 0; shift = 0; }
    }
    const ring = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < v.length; i += 2) { x += v[i]; y += v[i + 1]; ring.push([x / 100, y / 100]); }
    return ring;
  });
}

const frCountries = (() => { try { return new Intl.DisplayNames(["fr"], { type: "region" }); } catch { return null; } })();
const cleanName = (n) => { const s = n.replace(/^canton (de la |de |du |des |d['’])/i, ""); return s.charAt(0).toUpperCase() + s.slice(1); };

const usedIds = new Set();
const uid = (id) => { let k = id; for (let i = 2; usedIds.has(k); i++) k = `${id} (${i})`; usedIds.add(k); return k; };
/** Arbre pays → (région) → unités téléchargeables */
export const COUNTRIES = REGION_TREE.map(([admin, iso, groups]) => {
  let name = admin;
  const main = !REGION_TREE.some(([b, i, g]) => b !== admin && i === iso && g.flatMap((x) => x[1]).length > groups.flatMap((x) => x[1]).length);
  try { if (main && /^[A-Z]{2}$/.test(iso)) name = frCountries?.of(iso) ?? admin; } catch { /* code inconnu */ }
  const code = iso || admin;
  return {
    id: code, name,
    groups: groups.map(([g, units]) => ({
      name: g,
      units: units.map(([n, km2, enc]) => ({ id: uid(`${code}/${g}/${n}`), name: units.length === 1 && groups.length === 1 ? name : cleanName(n), country: name, km2, enc })),
    })),
  };
}).sort((a, b) => a.name.localeCompare(b.name, "fr"));

const lng2x = (lng, z) => ((lng + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
};

/** Cases de la grille z touchées par des anneaux (règle pair-impair + bords) */
function coverRings(rings, z) {
  const set = new Set();
  const n = 2 ** z;
  const add = (x, y) => { if (y >= 0 && y < n) set.add(y * n + (((x % n) + n) % n)); };
  const px = rings.map((r) => r.map(([lng, lat]) => [lng2x(lng, z), lat2y(lat, z)]));
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const r of px) {
    for (let i = 0; i < r.length; i++) {
      const [ax, ay] = r[i];
      const [bx, by] = r[(i + 1) % r.length];
      y0 = Math.min(y0, ay); y1 = Math.max(y1, ay);
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 4));
      for (let k = 0; k <= steps; k++) add(Math.floor(ax + ((bx - ax) * k) / steps), Math.floor(ay + ((by - ay) * k) / steps));
    }
  }
  for (let y = Math.floor(y0); y <= Math.floor(y1); y++) {
    const xs = [];
    const c = y + 0.5;
    for (const r of px) {
      for (let i = 0; i < r.length; i++) {
        const [ax, ay] = r[i];
        const [bx, by] = r[(i + 1) % r.length];
        if ((ay > c) !== (by > c)) xs.push(ax + ((c - ay) * (bx - ax)) / (by - ay));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.floor(xs[i]); x <= Math.floor(xs[i + 1]); x++) add(x, y);
  }
  return set;
}

/** Régions contenant un point (pour « Télécharger ici ») */
let index = null;
export function regionsAt(lng, lat) {
  index ??= COUNTRIES.flatMap((c) => c.groups.flatMap((g) => g.units)).map((u) => [u, boundsOf(u)]);
  return index.filter(([u, b]) => {
    if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) return false;
    let inside = false;
    for (const r of ringsOf(u)) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > lat) !== (r[j][1] > lat) && lng < ((r[j][0] - r[i][0]) * (lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
    return inside;
  }).map(([u]) => u);
}
/** Taille estimée en Mo, avant téléchargement */
export function estimateMB(region) {
  const lat = region.lat ??= ringsOf(region)[0][0][1];
  const cell = (2.446 * Math.cos((lat * Math.PI) / 180)) ** 2;
  const tiles = (region.km2 / cell) * 1.42 + 25;
  const map = tiles * 0.02; // ≈ 14 Ko par tuile mesurés en Savoie, davantage en ville
  const relief = ((region.km2 / cell / 16) * 1.5 + 15) * 0.11;
  return { mb: Math.max(2, Math.round(map + relief)), parts: Math.max(1, Math.ceil(tiles / PART_TILES), Math.ceil(map / 50)) };
}

export const ringsOf = (region) => (region.enc ? decodeRings(region.enc) : region.rings);
export function boundsOf(region) {
  let w = Infinity; let s = Infinity; let e = -Infinity; let n = -Infinity;
  for (const r of ringsOf(region)) for (const [x, y] of r) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [w, s, e, n];
}

/** Liste ordonnée des tuiles : vues d'ensemble d'abord, puis détail secteur par secteur */
const planCache = new Map();
export function planRegion(region) {
  if (planCache.has(region.id)) return planCache.get(region.id);
  const rings = ringsOf(region);
  const detail = [...coverRings(rings, MAX_ZOOM)].map((v) => [v % 2 ** MAX_ZOOM, Math.floor(v / 2 ** MAX_ZOOM)]);
  const map = [];
  const dem = new Set();
  for (let z = 0; z < MAX_ZOOM; z++) {
    const seen = new Set();
    const k = 2 ** (MAX_ZOOM - z);
    for (const [x, y] of detail) {
      const px = Math.floor(x / k);
      const py = Math.floor(y / k);
      const key = `${z}/${px}/${py}`;
      if (seen.has(key)) continue;
      seen.add(key);
      map.push([z, px, py]);
      if (z >= 5 && z <= DEM_ZOOM) dem.add(key);
    }
  }
  const morton = (x, y) => { let r = 0; for (let b = MAX_ZOOM - 1; b >= 0; b--) r = r * 4 + (((y >> b) & 1) * 2 + ((x >> b) & 1)); return r; };
  detail.sort((a, b) => morton(...a) - morton(...b));
  for (const [x, y] of detail) map.push([MAX_ZOOM, x, y]);
  const plan = { map, dem: [...dem].map((s) => s.split("/").map(Number)), parts: Math.ceil(map.length / PART_TILES) };
  planCache.set(region.id, plan);
  return plan;
}

/* ── Téléchargeur ────────────────────────────────────────────── */
const NAME_LAYERS = { place: 0, mountain_peak: 1, poi: 2, water_name: 3 };
const normalize = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function collectNames(buf, x, y, out, seen) {
  if (!buf.byteLength) return;
  const layers = new VectorTile(new Pbf(buf)).layers;
  for (const L of Object.keys(NAME_LAYERS)) {
    const l = layers[L];
    if (!l) continue;
    for (let i = 0; i < l.length; i++) {
      const f = l.feature(i);
      const p = f.properties;
      const name = p["name:fr"] ?? p.name;
      if (!name || (L !== "water_name" && f.type !== 1)) continue;
      const g = f.loadGeometry()[0][0];
      if (g.x < 0 || g.y < 0 || g.x > l.extent || g.y > l.extent) continue;
      const lng = ((x + g.x / l.extent) / 2 ** MAX_ZOOM) * 360 - 180;
      const lat = (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / l.extent)) / 2 ** MAX_ZOOM)));
      const kind = p.subclass ?? p.class ?? "";
      const key = `${name}|${kind}|${lng.toFixed(2)}|${lat.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([name, L, kind, Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5, p.ele ?? null, f.id ?? null, p.class ?? ""]);
    }
  }
}

class OfflineStore {
  regions = new Map(); // id → fiche enregistrée
  active = null; // { id, ctrl }
  error = null;
  listeners = new Set();
  snapshot = { regions: [], activeId: null, error: null, ready: false };
  names = null;

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = () => this.snapshot;
  emit(ready = this.snapshot.ready) {
    this.snapshot = { regions: [...this.regions.values()], activeId: this.active?.id ?? null, error: this.error, ready };
    this.listeners.forEach((f) => f());
  }

  async init() {
    try {
      for (const r of await idbAll("regions")) this.regions.set(r.id, r);
      hasLocal = this.regions.size > 0;
      try { template ??= null; this.lastTemplate = localStorage.getItem(TPL_KEY); } catch { /* rien */ }
      this.emit(true);
      idbWrite("extras", (st) => st.delete(IDBKeyRange.bound("cell2/", "cell2/\uffff"))).catch(() => {});
      for (const r of this.regions.values()) if (!r.cells || r.cells.done < r.cells.total) { const f = await idbGet("extras", r.id); if (f) cellHooks.onData?.("m", `ancien/${r.id}`, f, r.at); }
      window.addEventListener("online", () => this.completeAll());
      setTimeout(() => this.completeAll(), 4000);
    } catch (e) {
      this.error = "Le stockage local est indisponible dans ce navigateur (navigation privée ?).";
      console.warn("[hors-ligne]", e);
      this.emit(true);
    }
  }

  /** Lance une partie du téléchargement (l'utilisateur relance les suivantes) */
  async start(region) {
    if (this.active) return;
    const ctrl = new AbortController();
    this.active = { id: region.id, ctrl };
    this.error = null;
    const plan = planRegion(region);
    let rec = this.regions.get(region.id);
    try {
      this.emit();
      const tpl = await getTemplate();
      if (!rec || rec.status === "done") { // nouvelle région ou mise à jour
        rec = { id: region.id, name: region.name, country: region.country, km2: region.km2, enc: region.enc, rings: region.rings, next: 0, demDone: false, bytes: 0, total: plan.map.length, status: "partial", template: tpl, at: Date.now() };
      }
      this.regions.set(region.id, rec);
      hasLocal = true;
      navigator.storage?.persist?.().catch(() => {});
      await idbWrite("regions", (s) => s.put(rec));
      this.emit();

      const names = rec.next ? (await idbGet("names", rec.id)) ?? [] : [];
      const seen = new Set(names.map((n) => `${n[0]}|${n[2]}|${n[3].toFixed(2)}|${n[4].toFixed(2)}`));
      const need = async (fn) => {
        for (let k = 0; ; k++) {
          if (ctrl.signal.aborted) throw abortErr();
          try { return await fn(); } catch (e) {
            if (isAbort(e) || k >= 3) throw e;
            await new Promise((r) => setTimeout(r, 800 * 2 ** k));
          }
        }
      };
      const inParallel = async (items, fn) => {
        const queue = [...items];
        await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await fn(queue.shift()); }));
      };

      if (!rec.demDone) {
        const fonts = FONTS.flatMap((f) => FONT_RANGES.map((r) => [f, r]));
        const put = [];
        await inParallel(fonts, async ([f, r]) => put.push([`g/${f}/${r}`, await need(() => loadGlyphs(f, r))]));
        await idbWrite("tiles", (s) => put.forEach(([k, v]) => s.put(v, k)));
        for (let i = 0; i < plan.dem.length; i += 24) {
          const batch = [];
          await inParallel(plan.dem.slice(i, i + 24), async ([z, x, y]) => {
            const res = await need(() => fetch(DEM_URL(z, x, y), { signal: ctrl.signal }));
            if (res.ok) batch.push([`d/${z}/${x}/${y}`, new Uint8Array(await res.arrayBuffer())]);
          });
          await idbWrite("tiles", (s) => batch.forEach(([k, v]) => s.put(v, k)));
          rec.bytes += batch.reduce((a, b) => a + b[1].byteLength, 0);
          this.regions.set(rec.id, { ...rec }); this.emit();
        }
        rec.demDone = true;
      }

      let partTiles = 0;
      let partBytes = 0;
      while (rec.next < plan.map.length && partTiles < PART_TILES && partBytes < PART_BYTES) {
        const slice = plan.map.slice(rec.next, rec.next + Math.min(48, PART_TILES - partTiles));
        const batch = [];
        await inParallel(slice, async ([z, x, y]) => {
          const raw = await need(() => netTile(z, x, y, ctrl.signal));
          if (z === MAX_ZOOM) collectNames(raw, x, y, names, seen);
          batch.push([`v/${z}/${x}/${y}`, await gzip(raw)]);
        });
        const bytes = batch.reduce((a, b) => a + b[1].byteLength, 0);
        rec = { ...rec, next: rec.next + slice.length, bytes: rec.bytes + bytes };
        await idbWrite("tiles", (s) => batch.forEach(([k, v]) => s.put(v, k)));
        await idbWrite("regions", (s) => s.put(rec));
        partTiles += slice.length;
        partBytes += bytes;
        if ((rec.next / 48) % 8 < 1) await idbWrite("names", (s) => s.put(names, rec.id));
        this.regions.set(rec.id, rec);
        this.emit();
      }
      await idbWrite("names", (s) => s.put(names, rec.id));
      this.names = null;
      if (rec.next >= plan.map.length) rec = { ...rec, status: "done", at: Date.now() };
      await idbWrite("regions", (s) => s.put(rec));
      this.regions.set(rec.id, rec);
      trailCache.clear();
      partCache.clear();
      this.onMap?.();
      if (rec.status === "done") setTimeout(() => this.completeAll(rec.id), 0);
    } catch (e) {
      if (!isAbort(e)) {
        console.warn("[téléchargement]", e);
        this.error = /quota|plein|storage/i.test(`${e?.name} ${e?.message}`)
          ? "Espace de stockage insuffisant : supprimez une région ou libérez de la place."
          : "Connexion interrompue. Le téléchargement reprendra là où il s'est arrêté.";
      }
    } finally {
      this.active = null;
      this.emit();
    }
  }

  pause() { this.active?.ctrl.abort(); }

  /** Horaires, services, refuges, sources, lignes électriques… des régions téléchargées.
      Reprend seul là où il s'est arrêté ; `renew` = région que l'on vient de (re)télécharger. */
  async completeAll(renew) {
    if (this.completing || navigator.onLine === false || !cellHooks.fetch) return;
    this.completing = true;
    clearTimeout(this.retry);
    let missing = false;
    try {
      for (const id of [...this.regions.keys()]) {
        const start = this.regions.get(id);
        if (!start || start.status !== "done") continue;
        const week = Date.now() - (id === renew ? DAY / 24 : 7 * DAY); // tenue à jour chaque semaine
        if (id !== renew && start.cells?.v === CELLS_V && start.cells.done === start.cells.total && start.cells.at > week) continue;
        const todo = cellsOf(start).flatMap(([x, y]) => [["s", x, y], ["m", x, y], ["d", x, y]]);
        let done = 0;
        let failed = 0;
        const note = async (extra = {}) => {
          const now = this.regions.get(id);
          if (!now) return false;
          const rec = { ...now, cells: { done, total: todo.length, busy: true, v: CELLS_V, at: now.cells?.at ?? 0, ...extra } };
          this.regions.set(id, rec);
          this.emit();
          return rec;
        };
        for (const [kind, x, y] of todo) {
          const key = cellKey(kind, x, y);
          const old = await idbGet("extras", key).catch(() => null);
          if (!old || old.t < week) {
            try {
              const v = await cellHooks.fetch(kind, cellBox(x, y), true);
              await idbWrite("extras", (st) => st.put({ t: Date.now(), v }, key));
              fresh.add(`${kind}/${x},${y}`);
              cellHooks.onData?.(kind, `${kind}/${x},${y}`, v, Date.now());
              await new Promise((r) => setTimeout(r, 400)); // serveurs bénévoles : on espace les demandes
            } catch (e) { console.warn("[complément]", key, e?.message); if (!old) { failed += 1; continue; } }
          }
          done += 1;
          if (!(await note())) break;
        }
        const rec = await note({ busy: false, at: failed ? 0 : Date.now() });
        if (rec) await idbWrite("regions", (st) => st.put(rec));
        if (!failed) await idbWrite("extras", (st) => st.delete(id)).catch(() => {});
        missing ||= failed > 0;
      }
    } finally {
      this.completing = false;
      if (missing) this.retry = setTimeout(() => this.completeAll(), 120000);
    }
  }

  async remove(id) {
    if (this.active?.id === id) this.pause();
    const rec = this.regions.get(id);
    if (!rec) return;
    this.regions.delete(id);
    this.emit();
    const keep = new Set();
    for (const r of this.regions.values()) {
      const p = planRegion(r);
      p.map.forEach((t) => keep.add(`v/${t.join("/")}`));
      p.dem.forEach((t) => keep.add(`d/${t.join("/")}`));
    }
    const plan = planRegion(rec);
    const drop = [...plan.map.map((t) => `v/${t.join("/")}`), ...plan.dem.map((t) => `d/${t.join("/")}`)].filter((k) => !keep.has(k));
    for (let i = 0; i < drop.length; i += 1000) await idbWrite("tiles", (s) => drop.slice(i, i + 1000).forEach((k) => s.delete(k)));
    await idbWrite("names", (s) => s.delete(id));
    const others = new Set([...this.regions.values()].flatMap((r) => cellsOf(r).map(String)));
    await idbWrite("extras", (s) => { s.delete(id); for (const c of cellsOf(rec)) if (!others.has(String(c))) { s.delete(cellKey("m", ...c)); s.delete(`c3/m/${c}`); s.delete(cellKey("d", ...c)); s.delete(cellKey("s", ...c)); } });
    await idbWrite("regions", (s) => s.delete(id));
    this.names = null;
    mem.clear();
    trailCache.clear();
    partCache.clear();
    hasLocal = this.regions.size > 0;
  }

  /** Recherche dans les régions téléchargées, sans connexion */
  async search(q, near, limit = 12) {
    if (!this.regions.size) return [];
    if (!this.names) {
      this.names = [];
      for (const id of this.regions.keys()) for (const n of (await idbGet("names", id)) ?? []) this.names.push([normalize(n[0]), n]);
    }
    const nq = normalize(q.trim());
    const hits = [];
    for (const [key, n] of this.names) {
      const at = key.indexOf(nq);
      if (at < 0) continue;
      const d = near ? Math.hypot((n[3] - near[0]) * 0.7, n[4] - near[1]) : 0;
      const kind = n[1] === "place" ? -3 : n[1] === "mountain_peak" ? -2 : 0;
      hits.push([(at === 0 ? 0 : key[at - 1] === " " ? 2 : 6) + (key.length - nq.length) * 0.05 + d * 2 + kind, n]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    return hits.slice(0, limit).map(([, n]) => ({ id: `${n[0]}${n[3]}${n[4]}`, name: n[0], layer: n[1], subclass: n[2], lng: n[3], lat: n[4], ele: n[5], fid: n[6], class: n[7], offline: true }));
  }
}
export const offline = new OfflineStore();
