/* ═══════════════════════════════════════════════════════════════
   Calcul d'itinéraire sur l'appareil, selon la méthode d'Organic Maps :
   - le graphe des chemins est lu dans les tuiles de la carte (mêmes tuiles
     que l'affichage, donc déjà en cache ou téléchargées) ;
   - A* bidirectionnel ;
   - vitesses par type de voie et pénalité de pente reprises de
     libs/routing_common/pedestrian_model.cpp et libs/routing/edge_estimator.cpp
     (© Organic Maps Contributors, Apache 2.0).
═══════════════════════════════════════════════════════════════ */
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { loadTile } from "./offline.js";
import { elevSync, loadRelief } from "./dem.js";

const Z = 14;
const EXT = 4096;
const N = 2 ** Z;
const W = N * EXT;
const EARTH = 40075016.686;
const KMH = 1 / 3.6;
const VMAX = 5.5 * KMH;
const OFFROAD = 0.5 * KMH;
const MAX_TILES = 320;

/* Types de voie : 0 sentier, 1 piste, 2 voie piétonne, 3 petite route, 4 grande route */
export const WAY_KINDS = ["Sentier", "Piste", "Voie piétonne", "Petite route", "Route"];
const ROADS = { track: [1, 5], minor: [3, 4.5], service: [3, 4.5], tertiary: [3, 4], secondary: [4, 3], primary: [4, 2], trunk: [4, 1], pier: [2, 5] };
const PATHS = { steps: [2, 3], footway: [2, 5.5], pedestrian: [2, 5.5], platform: [2, 5], corridor: [2, 3], cycleway: [2, 4], bridleway: [0, 3] };
function wayOf(p) {
  const r = p.class === "path" ? PATHS[p.subclass] ?? [0, 5] : ROADS[p.class];
  if (!r) return null;
  const foot = p.foot;
  if (foot === "no" || foot === "private") return null;
  const ok = foot === "yes" || foot === "designated" || foot === "permissive";
  if (p.access === "no" && !ok) return null;
  let v = r[1];
  if (ok) v = Math.max(v, 5);
  if (p.service) v = Math.min(v, 3.5);
  if (Number.parseInt(p.mtb_scale, 10) >= 4) v *= 0.85;
  return [r[0], v];
}
/** Pénalité de pente d'Organic Maps (GetPedestrianClimbPenalty, Purpose::Weight) */
function climbPenalty(tan) {
  const t = Math.abs(tan);
  return t < 0.05 ? 1 : 1 + (5 * t + 7 * t * t) * (tan >= 0 ? 1 : 0.35);
}

/* ── Une tuile → nœuds et arêtes ─────────────────────────────── */
function clip(pts) {
  // Découpe au bord de la tuile : les tuiles voisines se rejoignent sur ces points
  const out = [];
  let cur = null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;
    let ok = true;
    for (const [p, q] of [[-dx, a.x], [dx, EXT - a.x], [-dy, a.y], [dy, EXT - a.y]]) {
      if (p === 0) { if (q < 0) ok = false; continue; }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    }
    if (!ok || t0 > t1) { cur = null; continue; }
    const A = [Math.round(a.x + dx * t0), Math.round(a.y + dy * t0)];
    const B = [Math.round(a.x + dx * t1), Math.round(a.y + dy * t1)];
    if (!cur || t0 > 0) { cur = [A]; out.push(cur); }
    const last = cur[cur.length - 1];
    if (last[0] !== B[0] || last[1] !== B[1]) cur.push(B);
    if (t1 < 1) cur = null;
  }
  return out.filter((l) => l.length > 1);
}
const CELL = 128;
const GRID = EXT / CELL + 1;
const SNAP = 2.6;
function buildTile(buf) {
  if (!buf.byteLength) return [];
  const layer = new VectorTile(new Pbf(buf)).layers.transportation;
  if (!layer) return [];
  const k = EXT / layer.extent;
  const lines = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 2) continue;
    const p = f.properties;
    const way = wayOf(p);
    if (!way) continue;
    const level = `${p.brunnel ?? ""}${p.layer ?? 0}`;
    for (const g of f.loadGeometry()) for (const pts of clip(k === 1 ? g : g.map((q) => ({ x: q.x * k, y: q.y * k })))) lines.push({ pts, way, level });
  }
  const S = []; // segments : [ligne, rang, ax, ay, bx, by]
  const cells = Array.from({ length: GRID * GRID }, () => []);
  lines.forEach((l, li) => {
    for (let i = 1; i < l.pts.length; i++) {
      const [ax, ay] = l.pts[i - 1];
      const [bx, by] = l.pts[i];
      const id = S.push([li, i - 1, ax, ay, bx, by, null]) - 1;
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - 3) / CELL));
      const x1 = Math.floor((Math.max(ax, bx) + 3) / CELL);
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - 3) / CELL));
      const y1 = Math.floor((Math.max(ay, by) + 3) / CELL);
      for (let y = y0; y <= Math.min(y1, GRID - 1); y++) for (let x = x0; x <= Math.min(x1, GRID - 1); x++) cells[y * GRID + x].push(id);
    }
  });
  const key = (x, y) => y * 8192 + x;
  const split = (s, t, x, y) => (s[6] ??= []).push([t, x, y]);
  const alias = new Map();
  // Extrémités posées sur une autre voie (le sommet commun a pu être simplifié)
  lines.forEach((l, li) => {
    for (const [px, py] of [l.pts[0], l.pts[l.pts.length - 1]]) {
      if (px <= 0 || py <= 0 || px >= EXT || py >= EXT) continue;
      for (const id of cells[Math.floor(py / CELL) * GRID + Math.floor(px / CELL)]) {
        const s = S[id];
        const [, , ax, ay, bx, by] = s;
        if ((ax === px && ay === py) || (bx === px && by === py)) continue;
        if (s[0] === li && l.pts.length < 5) continue;
        const dx = bx - ax;
        const dy = by - ay;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
        if (Math.hypot(ax + t * dx - px, ay + t * dy - py) > SNAP) continue;
        if (Math.hypot(ax - px, ay - py) <= SNAP) alias.set(key(px, py), [ax, ay]);
        else if (Math.hypot(bx - px, by - py) <= SNAP) alias.set(key(px, py), [bx, by]);
        else split(s, t, px, py);
      }
    }
  });
  // Croisements de même niveau = carrefours ; un pont ou un tunnel ne se raccorde pas
  for (let c = 0; c < cells.length; c++) {
    const list = cells[c];
    for (let i = 0; i < list.length; i++) {
      const a = S[list[i]];
      const r1 = a[4] - a[2];
      const r2 = a[5] - a[3];
      for (let j = i + 1; j < list.length; j++) {
        const b = S[list[j]];
        if (a[0] === b[0] || lines[a[0]].level !== lines[b[0]].level) continue;
        const s1 = b[4] - b[2];
        const s2 = b[5] - b[3];
        const den = r1 * s2 - r2 * s1;
        if (!den) continue;
        const t = ((b[2] - a[2]) * s2 - (b[3] - a[3]) * s1) / den;
        const u = ((b[2] - a[2]) * r2 - (b[3] - a[3]) * r1) / den;
        if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
        const x = Math.round(a[2] + t * r1);
        const y = Math.round(a[3] + t * r2);
        if (Math.min(GRID - 1, Math.floor(y / CELL)) * GRID + Math.min(GRID - 1, Math.floor(x / CELL)) !== c) continue;
        split(a, t, x, y);
        split(b, u, x, y);
      }
    }
  }
  const full = lines.map(() => null);
  const use = new Map();
  for (const s of S) {
    const out = (full[s[0]] ??= []);
    const add = (x, y) => {
      const al = alias.get(key(x, y));
      const p = al ?? [x, y];
      const q = out[out.length - 1];
      if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
    };
    if (s[1] === 0) add(s[2], s[3]);
    if (s[6]) for (const [, x, y] of s[6].sort((a, b) => a[0] - b[0])) add(x, y);
    add(s[4], s[5]);
  }
  for (const pts of full) if (pts) pts.forEach((p, i) => { const q = key(...p); use.set(q, (use.get(q) ?? 0) + (i === 0 || i === pts.length - 1 ? 2 : 1)); });
  const edges = [];
  full.forEach((pts, li) => {
    if (!pts) return;
    let from = 0;
    for (let i = 1; i < pts.length; i++) {
      if (use.get(key(...pts[i])) < 2) continue;
      edges.push({ pts: pts.slice(from, i + 1), way: lines[li].way });
      from = i;
    }
  });
  return edges;
}

/* ── Graphe global, complété tuile par tuile ─────────────────── */
let G;
function reset() { G = { tiles: new Map(), nodes: new Map(), border: new Map(), nx: [], ny: [], adj: [], edges: [], cells: new Map() }; }
reset();
function nodeId(X, Y) {
  const onX = X % EXT === 0;
  const onY = Y % EXT === 0;
  if (onX || onY) { // couture entre tuiles : tolérance de 3 unités (≈ 1,5 m) le long du bord
    for (let d = 0; d <= 3; d++) for (const s of d ? [d, -d] : [0]) {
      const hit = G.border.get(onX ? X * W + Y + s : (X + s) * W + Y);
      if (hit !== undefined) return hit;
    }
  }
  const k = X * W + Y;
  let id = G.nodes.get(k);
  if (id === undefined) {
    id = G.nx.length;
    G.nx.push(X); G.ny.push(Y); G.adj.push([]);
    G.nodes.set(k, id);
    if (onX || onY) G.border.set(k, id);
  }
  return id;
}
const latOf = (Y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / W)));
const lngOf = (X) => (X / W) * 360 - 180;
const xOf = (lng) => ((lng + 180) / 360) * W;
const yOf = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * W; };
const metre = (Y) => (EARTH / W) * Math.cos((latOf(Y) * Math.PI) / 180);

function addTile(x, y) {
  const k = y * N + x;
  if (!G.tiles.has(k)) {
    const g = G;
    const p = loadTile(Z, x, y).then((buf) => {
      const list = buildTile(buf);
      if (g !== G) return;
      const m = metre((y + 0.5) * EXT);
      const near = Array.from({ length: 64 }, () => []); // index 8 × 8 pour trouver la voie la plus proche
      for (const { pts, way } of list) {
        const P = new Float64Array(pts.length * 2);
        let len = 0;
        const seen = new Set();
        pts.forEach(([px, py], i) => {
          P[i * 2] = x * EXT + px;
          P[i * 2 + 1] = y * EXT + py;
          if (i) len += Math.hypot(px - pts[i - 1][0], py - pts[i - 1][1]);
        });
        const a = nodeId(P[0], P[1]);
        const b = nodeId(P[P.length - 2], P[P.length - 1]);
        if (a === b && len < 8) continue;
        const id = G.edges.length;
        G.edges.push({ a, b, P, len: len * m, kind: way[0], v: way[1] * KMH, wf: -1, wb: -1 });
        G.adj[a].push(id);
        if (b !== a) G.adj[b].push(id);
        for (let i = 1; i < pts.length; i++) {
          const [ax, ay] = pts[i - 1];
          const [bx, by] = pts[i];
          for (let cx = Math.floor(Math.min(ax, bx) / 512); cx <= Math.min(7, Math.floor(Math.max(ax, bx) / 512)); cx++) for (let cy = Math.floor(Math.min(ay, by) / 512); cy <= Math.min(7, Math.floor(Math.max(ay, by) / 512)); cy++) seen.add(cy * 8 + cx);
        }
        for (const c of seen) near[c].push(id);
      }
      G.cells.set(k, near);
    });
    p.catch(() => G.tiles.delete(k));
    G.tiles.set(k, p);
  }
  return G.tiles.get(k);
}
async function loadTiles(list, signal) {
  if (G.tiles.size > 1400) reset();
  const queue = list.filter(([x, y]) => !G.cells.has(y * N + x));
  let failed = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (queue.length) {
      if (signal?.aborted) throw new DOMException("Annulé", "AbortError");
      const [x, y] = queue.shift();
      try { await addTile(x, y); } catch { failed += 1; }
    }
  }));
  return failed;
}

/** Coût d'une arête dans chaque sens (secondes pondérées) */
function weigh(e) {
  const { P } = e;
  const m = metre(P[1]);
  let f = 0;
  let b = 0;
  let acc = 0;
  let h0 = elevSync(lngOf(P[0]), latOf(P[1]));
  for (let i = 2; i < P.length; i += 2) {
    const seg = Math.hypot(P[i] - P[i - 2], P[i + 1] - P[i - 1]) * m;
    const parts = Math.max(1, Math.round(seg / 80));
    for (let k = 1; k <= parts; k++) {
      acc += seg / parts;
      if (acc < 40 && !(i === P.length - 2 && k === parts)) continue;
      const t = k / parts;
      const h = elevSync(lngOf(P[i - 2] + (P[i] - P[i - 2]) * t), latOf(P[i - 1] + (P[i + 1] - P[i - 1]) * t));
      const tan = h == null || h0 == null || acc < 12 ? 0 : Math.max(-1.2, Math.min(1.2, (h - h0) / acc));
      f += acc * climbPenalty(tan);
      b += acc * climbPenalty(-tan);
      h0 = h;
      acc = 0;
    }
  }
  e.wf = f / e.v;
  e.wb = b / e.v;
}
const cost = (e, from) => { if (e.wf < 0) weigh(e); return e.a === from ? e.wf : e.wb; };

/** Voies les plus proches d'un point, avec la position sur chacune */
function nearest(X, Y, max = 8) {
  const m = metre(Y);
  const found = new Map();
  const cx = Math.floor(X / 512);
  const cy = Math.floor(Y / 512);
  let reach = Infinity;
  for (let r = 0; r <= 5; r++) { // jusqu'à ≈ 1,3 km
    if ((r - 1) * 512 * m > reach + 60) break;
    for (let gx = cx - r; gx <= cx + r; gx++) for (let gy = cy - r; gy <= cy + r; gy++) {
      if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== r) continue;
      const cell = G.cells.get(Math.floor(gy / 8) * N + Math.floor(gx / 8));
      if (!cell) continue;
      for (const id of cell[(gy & 7) * 8 + (gx & 7)]) {
        if (found.has(id)) continue;
        const e = G.edges[id];
        const { P } = e;
        let best = null;
        let along = 0;
        for (let i = 2; i < P.length; i += 2) {
          const dx = P[i] - P[i - 2];
          const dy = P[i + 1] - P[i - 1];
          const L = Math.hypot(dx, dy);
          const t = L ? Math.max(0, Math.min(1, ((X - P[i - 2]) * dx + (Y - P[i - 1]) * dy) / (L * L))) : 0;
          const x = P[i - 2] + t * dx;
          const y = P[i - 1] + t * dy;
          const d = Math.hypot(x - X, y - Y) * m;
          if (!best || d < best.d) best = { id, d, x, y, i, s: (along + t * L) * m };
          along += L;
        }
        best.f = Math.min(1, best.s / e.len);
        found.set(id, best);
        reach = Math.min(reach, best.d);
      }
    }
  }
  return [...found.values()].sort((a, b) => a.d - b.d).filter((c) => c.d <= reach + 60).slice(0, max);
}

class Heap {
  k = []; v = [];
  get size() { return this.k.length; }
  push(key, val) {
    const { k, v } = this;
    let i = k.length;
    k.push(key); v.push(val);
    while (i) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const { k, v } = this;
    const top = v[0];
    const key = k.pop();
    const val = v.pop();
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c += 1; if (k[c] >= key) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = key; v[i] = val;
    }
    return top;
  }
}

/** A* bidirectionnel à potentiels équilibrés ; `avoid` renchérit les voies déjà parcourues (boucle) */
function search(A, B, avoid) {
  const n = G.nx.length;
  const m = metre((A.Y + B.Y) / 2) / VMAX;
  const pot = (v) => ((Math.hypot(G.nx[v] - B.X, G.ny[v] - B.Y) - Math.hypot(G.nx[v] - A.X, G.ny[v] - A.Y)) * m) / 2;
  const mult = (id) => (avoid?.has(id) ? 4 : 1);
  const side = () => ({ d: new Float64Array(n).fill(Infinity), via: new Int32Array(n).fill(-1), done: new Uint8Array(n), q: new Heap() });
  const F = side();
  const R = side();
  let best = Infinity;
  let meet = -1;
  let direct = null;
  const seed = (S, cands, forward) => {
    for (const c of cands) {
      const e = G.edges[c.id];
      const w = mult(c.id);
      const off = c.d / OFFROAD;
      const toA = off + c.f * (cost(e, forward ? e.b : e.a)) * w; // vers (ou depuis) l'extrémité a
      const toB = off + (1 - c.f) * (cost(e, forward ? e.a : e.b)) * w;
      for (const [v, d] of [[e.a, toA], [e.b, toB]]) if (d < S.d[v]) { S.d[v] = d; S.via[v] = -2 - cands.indexOf(c); S.q.push(d + (forward ? pot(v) : -pot(v)), v); }
    }
  };
  seed(F, A.c, true);
  seed(R, B.c, false);
  for (const a of A.c) for (const b of B.c) if (a.id === b.id) { // même voie : trajet direct
    const e = G.edges[a.id];
    const w = Math.abs(a.f - b.f) * cost(e, b.f > a.f ? e.a : e.b) * mult(a.id) + (a.d + b.d) / OFFROAD;
    if (w < best) { best = w; direct = [a, b]; }
  }
  while (F.q.size && R.q.size && F.q.k[0] + R.q.k[0] < best) {
    const fwd = F.q.k[0] + 0 <= R.q.k[0] || F.q.size < R.q.size;
    const S = fwd ? F : R;
    const O = fwd ? R : F;
    const v = S.q.pop();
    if (S.done[v]) continue;
    S.done[v] = 1;
    const dv = S.d[v];
    for (const id of G.adj[v]) {
      const e = G.edges[id];
      const to = e.a === v ? e.b : e.a;
      const d = dv + cost(e, fwd ? v : to) * mult(id);
      if (d < S.d[to]) {
        S.d[to] = d;
        S.via[to] = id;
        S.q.push(d + (fwd ? pot(to) : -pot(to)), to);
      }
      if (S.d[to] + O.d[to] < best) { best = S.d[to] + O.d[to]; meet = to; direct = null; }
    }
    if (S.d[v] + O.d[v] < best) { best = S.d[v] + O.d[v]; meet = v; direct = null; }
  }
  if (best === Infinity) return null;
  if (direct) return { direct, best };
  const walk = (S, cands) => {
    const steps = [];
    let v = meet;
    while (S.via[v] >= 0) { const id = S.via[v]; const e = G.edges[id]; const prev = e.a === v ? e.b : e.a; steps.push([id, prev, v]); v = prev; }
    return { steps, end: v, cand: cands[-2 - S.via[v]] };
  };
  return { f: walk(F, A.c), r: walk(R, B.c), best };
}

/** Portion d'une arête entre deux positions (mètres) */
function part(e, s0, s1) {
  const m = metre(e.P[1]);
  const rev = s1 < s0;
  const [lo, hi] = rev ? [s1, s0] : [s0, s1];
  const out = [];
  let acc = 0;
  const { P } = e;
  for (let i = 0; i < P.length; i += 2) {
    const seg = i ? Math.hypot(P[i] - P[i - 2], P[i + 1] - P[i - 1]) * m : 0;
    for (const s of [lo, hi]) if (i && s > acc && s < acc + seg) { const t = (s - acc) / seg; out.push([P[i - 2] + (P[i] - P[i - 2]) * t, P[i - 1] + (P[i + 1] - P[i - 1]) * t]); }
    acc += seg;
    if (acc >= lo - 0.01 && acc <= hi + 0.01) out.push([P[i], P[i + 1]]);
  }
  return rev ? out.reverse() : out;
}

function assemble(A, B, res) {
  const pts = [];
  const kinds = [0, 0, 0, 0, 0];
  const used = new Set();
  const add = (id, list, len) => { for (const p of list) { const q = pts[pts.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) pts.push(p); } kinds[G.edges[id].kind] += len; used.add(id); };
  if (res.direct) {
    const [a, b] = res.direct;
    add(a.id, part(G.edges[a.id], a.s, b.s), Math.abs(a.s - b.s));
  } else {
    const { f, r } = res;
    const es = G.edges[f.cand.id];
    const s1 = f.end === es.a && !(f.end === es.b && f.cand.f > 0.5) ? 0 : es.len;
    add(f.cand.id, part(es, f.cand.s, s1), Math.abs(f.cand.s - s1));
    const whole = (id, from) => { const e = G.edges[id]; add(id, e.a === from ? part(e, 0, e.len) : part(e, e.len, 0), e.len); };
    for (const [id, from] of f.steps.reverse()) whole(id, from);
    for (const [id, , v] of r.steps) whole(id, v);
    const et = G.edges[r.cand.id];
    const s0 = r.end === et.a && !(r.end === et.b && r.cand.f > 0.5) ? 0 : et.len;
    add(r.cand.id, part(et, s0, r.cand.s), Math.abs(r.cand.s - s0));
  }
  const m = metre(A.Y);
  if (pts.length && Math.hypot(pts[0][0] - A.X, pts[0][1] - A.Y) * m > 25) pts.unshift([A.X, A.Y]);
  const z = pts[pts.length - 1];
  if (z && Math.hypot(z[0] - B.X, z[1] - B.Y) * m > 25) pts.push([B.X, B.Y]);
  return { coords: pts.map(([x, y]) => [lngOf(x), latOf(y)]), kinds, used };
}

/** Tuiles du couloir entre deux points */
function corridor(a, b, margin) {
  const ax = xOf(a.lng) / EXT; const ay = yOf(a.lat) / EXT;
  const bx = xOf(b.lng) / EXT; const by = yOf(b.lat) / EXT;
  const L = Math.hypot(bx - ax, by - ay);
  const r = Math.max(margin, L * 0.22 * margin);
  const out = [];
  for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.floor(Math.max(ax, bx) + r); x++) for (let y = Math.floor(Math.min(ay, by) - r); y <= Math.floor(Math.max(ay, by) + r); y++) {
    const t = L ? Math.max(0, Math.min(1, ((x + 0.5 - ax) * (bx - ax) + (y + 0.5 - ay) * (by - ay)) / (L * L))) : 0;
    if (Math.hypot(ax + t * (bx - ax) - x - 0.5, ay + t * (by - ay) - y - 0.5) <= r + 0.71) out.push([((x % N) + N) % N, y]);
  }
  return out;
}
const reliefOf = (tiles) => loadRelief([lngOf(Math.min(...tiles.map((t) => t[0])) * EXT), latOf((Math.max(...tiles.map((t) => t[1])) + 1) * EXT), lngOf((Math.max(...tiles.map((t) => t[0])) + 1) * EXT), latOf(Math.min(...tiles.map((t) => t[1])) * EXT)]);

export async function routeLeg(a, b, { signal, avoid } = {}) {
  for (const margin of [1, 2.6]) {
    const tiles = corridor(a, b, margin);
    if (tiles.length > MAX_TILES) break;
    const [failed] = await Promise.all([loadTiles(tiles, signal), reliefOf(tiles)]);
    if (signal?.aborted) throw new DOMException("Annulé", "AbortError");
    if (failed > tiles.length / 3) throw new Error("Carte absente sur ce trajet : connectez-vous ou téléchargez la région.");
    const A = { X: xOf(a.lng), Y: yOf(a.lat) };
    const B = { X: xOf(b.lng), Y: yOf(b.lat) };
    A.c = nearest(A.X, A.Y);
    B.c = nearest(B.X, B.Y);
    if (!A.c.length || !B.c.length) throw Object.assign(new Error("Pas de chemin à proximité de cette étape."), { far: true });
    const res = search(A, B, avoid);
    if (res) return assemble(A, B, res);
  }
  return null;
}
/** Prépare le graphe autour de la vue : le premier calcul est alors immédiat */
export function warm([w, s, e, n]) {
  const tiles = [];
  for (let x = Math.floor(xOf(w) / EXT); x <= Math.floor(xOf(e) / EXT); x++) for (let y = Math.floor(yOf(n) / EXT); y <= Math.floor(yOf(s) / EXT); y++) tiles.push([x, y]);
  if (tiles.length > 40) return Promise.resolve();
  return Promise.all([loadTiles(tiles), reliefOf(tiles)]).catch(() => {});
}
export const graphSize = () => ({ tiles: G.cells.size, nodes: G.nx.length, edges: G.edges.length });
export const _debug = { xOf, yOf, lngOf, latOf, graph: () => G };
