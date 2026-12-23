/* ═══════════════════════════════════════════════════════════════
   Itinéraire modifiable : calcul étape par étape, et déplacement en direct.
   Seules les portions touchées sont recalculées ; le reste ne bouge pas.
═══════════════════════════════════════════════════════════════ */
import { useCallback, useEffect, useRef, useState } from "react";
import { haversine, buildRoute, fetchRouteBRouter, fetchRouteORS } from "./core.jsx";
import { drape } from "./dem.js";
import { routeLeg } from "./router.js";

const at = (w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`;
export const legId = (a, b) => `${at(a)}>${at(b)}`;
export const stopsOf = (wps, loop) => (loop && wps.length > 1 ? [...wps, wps[0]] : wps);
const via = (c) => ({ id: crypto.randomUUID(), lng: Number(c[0].toFixed(6)), lat: Number(c[1].toFixed(6)), via: true });
const lengthOf = (c) => { let d = 0; for (let i = 1; i < c.length; i++) d += haversine(c[i - 1], c[i]); return d; };

/** Mémoire des portions : `pins` garde le dessin d'origine d'un tracé, `cache` les portions déjà calculées */
export class Book {
  pins = new Map();
  back = new Map();
  cache = new Map();
  /** `own` : portion d'un tracé importé, à conserver telle quelle le plus possible */
  pin(a, b, coords, own) {
    this.pins.set(legId(a, b), { coords, own });
    this.back.set(legId(b, a), { coords: [...coords].reverse(), own });
  }
  get(a, b, engine, last) { const id = legId(a, b); return this.pins.get(id) ?? this.back.get(id) ?? this.cache.get(engine + id + (last ? "~" : "")); }
  put(a, b, engine, last, leg) { if (this.cache.size > 400) this.cache.clear(); this.cache.set(engine + legId(a, b) + (last ? "~" : ""), leg); }
  /** Boucle rouverte : le retour sera recherché de nouveau si on la referme */
  forgetReturns() { for (const k of this.cache.keys()) if (k.endsWith("~")) this.cache.delete(k); }
}

/** Un tracé importé porte ses propres altitudes : les portions recalculées s'y raccordent sans marche */
function matchHeights(coords, cuts, own) {
  if (!own.includes(true)) return;
  for (let l = 0; l < own.length; l++) {
    if (own[l]) continue;
    let e = l;
    while (e + 1 < own.length && !own[e + 1]) e++;
    const [i, j] = [cuts[l], cuts[e + 1]];
    const d0 = l > 0 && i + 1 < coords.length ? coords[i][2] - coords[i + 1][2] : null; // le premier point appartient à la portion d'origine
    const d1 = e + 1 < own.length && j + 1 < coords.length ? coords[j + 1][2] - coords[j][2] : null;
    const [a, b] = [d0 ?? d1 ?? 0, d1 ?? d0 ?? 0];
    for (let k = l > 0 ? i + 1 : i; k <= j; k++) coords[k][2] += a + ((b - a) * (k - i)) / Math.max(1, j - i);
    l = e;
  }
}
const straight = (a, b) => ({ coords: [[a.lng, a.lat], [b.lng, b.lat]], straight: true });
const soon = (p, ms) => Promise.race([p, new Promise((_, ko) => setTimeout(() => ko(new Error("Trop long")), ms))]);

async function computeLeg(a, b, { engine, orsKey, signal, avoid }) {
  const online = async (e) => ({ coords: (await (e === "ors" ? fetchRouteORS([a, b], orsKey, signal) : fetchRouteBRouter([a, b], signal))).coordinates });
  if (engine !== "local") return online(engine);
  let why = null;
  try {
    const leg = await routeLeg(a, b, { signal, avoid });
    if (leg) return leg.coords.length > 1 ? { ...leg, coords: await drape(leg.coords) } : { ...leg, coords: await drape(straight(a, b).coords) };
  } catch (e) { if (e.name === "AbortError") throw e; why = e; }
  try { return await soon(online("brouter"), 9000); } catch (e) { if (e.name === "AbortError") throw e; } // secours en ligne
  if ((why && !why.far) || haversine([a.lng, a.lat], [b.lng, b.lat]) > 6000) throw why ?? new Error("Aucun chemin ne relie ces étapes.");
  const s = straight(a, b); // hors sentier : on passe tout droit
  return { ...s, coords: await drape(s.coords) };
}

export function useRoute(waypoints, loop, engine, orsKey, book) {
  const [state, setState] = useState({ route: null, status: "idle", error: null });
  const [nonce, setNonce] = useState(0);
  const key = waypoints.map(at).join("|");
  useEffect(() => { if (!loop) book.forgetReturns(); }, [loop, book]);
  useEffect(() => {
    if (waypoints.length < 2) { setState({ route: null, status: "idle", error: null }); return undefined; }
    if (engine === "ors" && !orsKey) { setState({ route: null, status: "error", error: "Ajoutez votre clé OpenRouteService, ou repassez au calcul sur l'appareil." }); return undefined; }
    const ctrl = new AbortController();
    const stops = stopsOf(waypoints, loop);
    const all = stops.every((s, i) => !i || book.get(stops[i - 1], s, engine, loop && i === stops.length - 1));
    const timer = setTimeout(async () => {
      if (!all) setState((s) => ({ ...s, status: "loading", error: null }));
      const t0 = performance.now();
      try {
        const legs = [];
        const used = new Set();
        for (let i = 1; i < stops.length; i++) {
          const last = loop && i === stops.length - 1;
          const [a, b] = [stops[i - 1], stops[i]];
          let leg = book.get(a, b, engine, last);
          if (!leg) { leg = await computeLeg(a, b, { engine, orsKey, signal: ctrl.signal, avoid: last ? used : null }); if (ctrl.signal.aborted) return; book.put(a, b, engine, last, leg); }
          if (leg.coords[0].length < 3) { leg = { ...leg, coords: await drape(leg.coords) }; book.put(a, b, engine, last, leg); }
          leg.used?.forEach((e) => used.add(e));
          legs.push(leg);
        }
        if (ctrl.signal.aborted) return;
        const coords = [];
        const cuts = [0];
        for (const l of legs) { for (let k = coords.length ? 1 : 0; k < l.coords.length; k++) coords.push([...l.coords[k]]); cuts.push(coords.length - 1); }
        matchHeights(coords, cuts, legs.map((l) => !!l.own));
        const route = buildRoute(coords);
        if (route.distance < 1) throw new Error("Ces étapes sont au même endroit.");
        const kinds = legs.every((l) => l.kinds) ? legs.reduce((s, l) => s.map((v, i) => v + l.kinds[i]), [0, 0, 0, 0, 0]) : null;
        setState({ route: { ...route, kinds, cuts, own: legs.map((l) => !!l.own), straight: legs.some((l) => l.straight), ms: Math.round(performance.now() - t0) }, status: "idle", error: null });
      } catch (err) {
        if (err.name !== "AbortError" && !ctrl.signal.aborted) setState({ route: null, status: "error", error: err.message });
      }
    }, all ? 0 : engine === "local" ? 30 : 450);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [key, loop, engine, orsKey, nonce, book]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, retry: useCallback(() => setNonce((n) => n + 1), []) };
}

/** Point du tracé le plus proche : { d, i, point } — i : début du segment dans route.coordinates */
export function nearestOn(coords, { lng, lat }) {
  const k = Math.cos((lat * Math.PI) / 180) * 111320;
  let best = { d: Infinity };
  for (let i = 1; i < coords.length; i++) {
    const [p, q] = [coords[i - 1], coords[i]];
    const ax = (p[0] - lng) * k; const ay = (p[1] - lat) * 111320;
    const dx = (q[0] - p[0]) * k; const dy = (q[1] - p[1]) * 111320;
    const l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.d) best = { d, i: i - 1, point: p.map((v, n) => v + ((q[n] ?? v) - v) * t) };
  }
  return best;
}

/** Partie d'une portion à garder intacte : tout, sauf les `w` derniers mètres. null s'il n'en reste presque rien */
function keepFar(coords, w) {
  let d = 0;
  for (let i = coords.length - 1; i > 0; i--) {
    d += haversine(coords[i], coords[i - 1]);
    if (d >= w) { const keep = coords.slice(0, i); return keep.length > 1 && lengthOf(keep) > 120 ? keep : null; }
  }
  return null;
}
const keepFarStart = (coords, w) => { const k = keepFar([...coords].reverse(), w); return k && k.reverse(); };

/** Prépare une modification : `target` = { move: indice d'étape } ou { leg, i, point } (tracé saisi entre deux étapes).
    Renvoie, pour chaque position p, la nouvelle liste d'étapes et les portions à conserver.
    Sur un tracé importé, on ne recalcule qu'autour du point : le reste garde son dessin exact. */
export function planEdit({ wps, loop, route, target }) {
  const n = wps.length;
  const stops = stopsOf(wps, loop);
  const legOf = (l) => route.coordinates.slice(route.cuts[l], route.cuts[l + 1] + 1);
  const moving = target.move != null;
  const m = target.move;
  const into = moving ? (m > 0 ? m - 1 : loop ? n - 1 : null) : target.leg;
  const out = moving ? (m < n - 1 || loop ? m : null) : target.leg;
  const id = crypto.randomUUID();
  const from = moving ? [wps[m].lng, wps[m].lat] : target.point;
  let left = null; let right = null;
  if (into != null && route.own[into]) { left = legOf(into); if (!moving) left = [...route.coordinates.slice(route.cuts[into], target.i + 1), target.point]; }
  if (out != null && route.own[out]) { right = legOf(out); if (!moving) right = [target.point, ...route.coordinates.slice(target.i + 1, route.cuts[out + 1] + 1)]; }
  return (p) => {
    const gone = haversine(from, [p.lng, p.lat]);
    const P = moving ? { id: wps[m].id, lng: p.lng, lat: p.lat, ...(p.name ? { name: p.name } : wps[m].via ? { via: true } : {}), ...(wps[m].dest ? { dest: true } : {}) } : { id, lng: p.lng, lat: p.lat, ...(p.name ? { name: p.name } : { via: true }) };
    const keep = []; // [a, b, coords]
    const before = []; const after = [];
    if (!moving && gone < 3 && left) keep.push([stops[into], P, left], [P, stops[out + 1], right]); // simple point posé sur le tracé
    else {
      const w = Math.max(250, gone * 1.4);
      const a = left && keepFar(left, w);
      const b = right && keepFarStart(right, w);
      if (a) { const A = via(a[a.length - 1]); before.push(A); keep.push([stops[into], A, a]); }
      if (b) { const B = via(b[0]); after.push(B); keep.push([B, stops[out + 1], b]); }
    }
    const list = moving && m === 0 && loop ? [P, ...after, ...wps.slice(1), ...before]
      : moving ? [...wps.slice(0, m), ...before, P, ...after, ...wps.slice(m + 1)]
        : [...wps.slice(0, target.leg + 1), ...before, P, ...after, ...wps.slice(target.leg + 1)];
    return { wps: list, keep, P };
  };
}

/** Déplacement en direct : recalcule les portions touchées pendant le geste, la dernière position l'emporte */
export function liveEdit({ wps, loop, route, target, book, engine, onDraw }) {
  const plan = planEdit({ wps, loop, route, target });
  const stops0 = stopsOf(wps, loop);
  const known = new Map(); // portions dont aucune extrémité ne bouge
  for (let l = 0; l + 1 < stops0.length; l++) known.set(`${stops0[l].id}>${stops0[l + 1].id}`, l);
  const legAt = (l) => ({ coords: route.coordinates.slice(route.cuts[l], route.cuts[l + 1] + 1), used: book.get(stops0[l], stops0[l + 1], engine, loop && l === wps.length - 1)?.used });
  const kept = new Map();
  let hot = new Map();
  let want = null; let busy = false; let done = false; let raf = 0; let drawn = null;
  const ctrl = new AbortController();
  const run = async () => {
    if (busy) return;
    busy = true;
    while (want && !done) {
      const p = want; want = null;
      const pl = plan(p);
      const stops = stopsOf(pl.wps, loop);
      const mine = new Map(pl.keep.map(([a, b, c]) => [`${a.id}>${b.id}`, { coords: c }]));
      const next = new Map(); const used = new Set(); const coords = []; let ends = null;
      for (let i = 1; i < stops.length && !done; i++) {
        const [a, b] = [stops[i - 1], stops[i]];
        const k = `${a.id}>${b.id}`;
        const last = loop && i === stops.length - 1;
        let leg = mine.get(k) ?? (a.id !== pl.P.id && b.id !== pl.P.id && known.has(k) ? kept.get(k) ?? (kept.set(k, legAt(known.get(k))), kept.get(k)) : null);
        if (!leg) {
          const id = legId(a, b) + (last ? "~" : "");
          leg = hot.get(id);
          if (!leg) { try { leg = await routeLeg(a, b, { signal: ctrl.signal, avoid: last ? used : null }); } catch { leg = null; } if (!leg || leg.coords.length < 2) leg = straight(a, b); }
          next.set(id, leg);
        }
        leg.used?.forEach((e) => used.add(e));
        if (b.id === pl.P.id) ends = leg.coords[leg.coords.length - 1];
        else if (a.id === pl.P.id && !ends) ends = leg.coords[0];
        for (let q = coords.length ? 1 : 0; q < leg.coords.length; q++) coords.push(leg.coords[q]);
      }
      if (done) break;
      hot = next; drawn = { p, pl, ends };
      onDraw(coords, lengthOf(coords));
    }
    busy = false;
  };
  return {
    move(p) { want = p; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (!done) run(); }); },
    /** Fin du geste : le point se cale sur le chemin s'il en est tout près, et rien n'est à recalculer */
    end(p, place) {
      done = true; cancelAnimationFrame(raf); ctrl.abort();
      const same = drawn && !place && drawn.p.lng === p.lng && drawn.p.lat === p.lat;
      const pl = same ? drawn.pl : plan(place ?? p);
      if (same) {
        const old = { ...pl.P };
        if (drawn.ends && haversine(drawn.ends, [p.lng, p.lat]) <= 26) { pl.P.lng = Number(drawn.ends[0].toFixed(6)); pl.P.lat = Number(drawn.ends[1].toFixed(6)); }
        if (engine === "local") {
          const stops = stopsOf(pl.wps, loop);
          const was = (w) => (w.id === old.id ? old : w);
          for (let i = 1; i < stops.length; i++) { const last = loop && i === stops.length - 1; const leg = hot.get(legId(was(stops[i - 1]), was(stops[i])) + (last ? "~" : "")); if (leg && !leg.straight) book.put(stops[i - 1], stops[i], engine, last, leg); }
        }
      }
      for (const [a, b, c] of pl.keep) book.pin(a, b, c, true);
      return pl.wps;
    },
    cancel() { done = true; cancelAnimationFrame(raf); ctrl.abort(); },
  };
}

/** Étapes d'un tracé enregistré ou importé, avec le dessin exact de chaque portion mis de côté dans `book` */
export function openForEdit(track, book) {
  const c = track.coords;
  const end = c.length - 1;
  const mk = (i, more) => ({ id: crypto.randomUUID(), lng: Number(c[i][0].toFixed(6)), lat: Number(c[i][1].toFixed(6)), ...more });
  if (track.wps?.length > 1) {
    const wps = track.wps.map(({ k, own, ...w }) => ({ ...w, id: crypto.randomUUID() }));
    const loop = !!track.loop;
    let idx = track.wps.map((w) => w.k);
    if (idx.some((k) => k == null || k > end)) { // tracé enregistré avant cette version : on retrouve les étapes sur le dessin
      let from = 0;
      idx = wps.map((w, i) => { if (i === 0) return 0; if (i === wps.length - 1 && !loop) return end; const n = nearestOn(c.slice(from), w); from += n.i ?? 0; return n.d < 60 ? from : NaN; });
    }
    const ok = idx.every((k, i) => Number.isFinite(k) && (!i || k > idx[i - 1]));
    if (ok) wps.forEach((w, i) => { const last = i === wps.length - 1; if (last && !loop) return; const part = c.slice(idx[i], (last ? end : idx[i + 1]) + 1); if (part.length > 1) book.pin(w, last ? wps[0] : wps[i + 1], part, !!track.wps[i].own); });
    return { wps, loop };
  }
  const ring = haversine(c[0], c[end]) < 60 && c.length > 8;
  if (!ring) { const wps = [mk(0), mk(end)]; book.pin(wps[0], wps[1], c, true); return { wps, loop: false }; }
  const [a, b] = [Math.floor(end / 3), Math.floor((2 * end) / 3)];
  const wps = [mk(0), mk(a, { via: true }), mk(b, { via: true })];
  book.pin(wps[0], wps[1], c.slice(0, a + 1), true); book.pin(wps[1], wps[2], c.slice(a, b + 1), true); book.pin(wps[2], wps[0], [...c.slice(b), c[0]], true);
  return { wps, loop: true };
}
/** Étapes à enregistrer : `k`, position sur le dessin ; `own`, portion suivante d'origine */
export const wpsToSave = (wps, route) => wps.map(({ id, ...w }, i) => ({ ...w, k: route.cuts[i], ...(route.own[i] ? { own: true } : {}) }));
