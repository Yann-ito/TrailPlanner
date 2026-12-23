/* ═══════════════════════════════════════════════════════════════
   TrailPlanner — interface plein écran inspirée d'Organic Maps
═══════════════════════════════════════════════════════════════ */
import { useState, useEffect, useCallback, useRef, useMemo, useSyncExternalStore } from "react";
import * as maplibregl from "maplibre-gl";
import mlcontour from "maplibre-contour";
import workerSource from "./maplibre-worker.txt";
import "maplibre-gl/dist/maplibre-gl.css";
import "./app.css";
import {
  ROUTE_COLOR, spotKind, glyphSvg, haversine, nf, fmtDist, fmtDur, fmtCoord, bboxDims, downloadText, slugify,
  GPX_SYM, buildGPX, distanceToTrack, parseGpxSpots, buildRoute, PoiDetails, ElevationProfile, Switch,
} from "./core.jsx";
import { offline, registerProtocols, loadDemBlob, poisNear, readCell, peekCell, cellHooks, trailEvents, setGrades, CELL, COUNTRIES, regionsAt, estimateMB, boundsOf, ringsOf, templateDate, getTemplate, PART_TILES } from "./offline.js";
import { elevationAt, drape } from "./dem.js";
import { warm, WAY_KINDS } from "./router.js";
import { Book, useRoute, liveEdit, planEdit, nearestOn, openForEdit, wpsToSave } from "./routeEdit.js";
import { buildStyle, addImages, traceColors, trackLayers, POI_LAYERS, PISTE_LAYERS, WAY_LAYERS, LIFT_LAYERS, THEMES, symbolSvg } from "./omStyle.js";
import { fetchGrades, fetchExtras, fetchDetails, fetchTags, knownTags, storeDetails } from "./sectorData.js";
import { CATEGORIES, suggestCategories, searchCategory, searchText, rank, wikiFor, identifyWay, describeWay, fetchPistes, wholePiste, PISTE_LEVEL, PISTE_TYPE, GROOMING } from "./places.js";
import { groundAt, slopeAt, aroundOsm } from "./ground.js";
import { tameCamera, steadyDrag, farDetail, adaptQuality, liftLayer } from "./map3d.js";
import { I, Sym, SpotBadge, EyeButton, pinSvg, Panel, WindRose, ResultRow, kindLabel, iconFor } from "./ui.jsx";
import { LibraryPanel, Swatches, DEFAULT_FOLDER, COLORS } from "./Library.jsx";
import { Stats, TraceFacts, steepest } from "./Trace.jsx";
import { LinkedPlaces, Grip, slide, useDrag, along, sameRef, NEARBY_M } from "./Linked.jsx";
import { OutingPanel, useGps, Tracker, useClock, clock } from "./Outing.jsx";
import { gps, recTime } from "./gps.js";
import { native, haptic } from "./native.js";
import { onHold, mirror, recovered } from "./vault.js";
import { printLayers, printOverlay, indexOf } from "./printStyle.js";
import { PrintPanel, SheetViewer, layout, gridFeatures, renderSheets, bboxOf, zoneKm, MAX_SHEETS } from "./Print.jsx";

const MAX_PARTS = 16;
const EMPTY = { type: "FeatureCollection", features: [] };
const load = (k, d) => { try { const v = localStorage.getItem(`trailplanner.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } };
const save = (k, v) => { if (onHold(k)) return; const json = JSON.stringify(v); mirror(k, json); try { localStorage.setItem(`trailplanner.${k}`, json); } catch { /* stockage indisponible */ } };
const loadRaw = (k, d) => { try { return localStorage.getItem(`trailplanner.${k}`) || d; } catch { return d; } };

const guessKind = (o) => (/water|spring|fountain/.test(o.subclass) ? "water" : /hut|shelter/.test(o.subclass) ? "refuge" : /camp/.test(o.subclass) ? "bivouac" : o.subclass === "viewpoint" ? "viewpoint" : o.subclass === "parking" ? "parking" : "marker");

/* ── Moteur de carte ─────────────────────────────────────────── */
maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })));
registerProtocols(maplibregl);
const dem = new mlcontour.DemSource({ url: "dem/{z}/{x}/{y}", encoding: "terrarium", maxzoom: 12, worker: false, cacheSize: 80, timeoutMs: 40000 });
dem.manager.getTile = async (url, ctrl) => ({ data: await loadDemBlob(...url.split("/").slice(-3).map(Number), ctrl?.signal) });
dem.setupMaplibre(maplibregl);
const RELIEF = {
  dem: dem.sharedDemProtocolUrl,
  every: (step) => dem.contourProtocolUrl({ thresholds: { 1: [step, indexOf(step)] }, elevationKey: "ele", levelKey: "level", contourLayer: "contours" }), // écart choisi pour l'impression
  screen: [ // à l'écran : peu, normal, beaucoup
    { 9: [1000], 10: [500, 1000], 11: [200, 1000], 12: [100, 500], 13: [50, 200, 1000], 14: [20, 100, 500] },
    { 9: [500, 1000], 10: [200, 1000], 11: [100, 500], 12: [50, 100, 500], 13: [20, 100, 500], 14: [10, 50, 100, 500] },
    { 9: [500, 1000], 10: [100, 500, 1000], 11: [50, 200, 1000], 12: [20, 100, 500], 13: [10, 50, 100, 500], 14: [5, 25, 100, 500] },
  ].map((thresholds) => dem.contourProtocolUrl({ thresholds, elevationKey: "ele", levelKey: "level", contourLayer: "contours" })),
};
cellHooks.fetch = async (kind, box, gentle) => {
  if (kind === "s") return fetchGrades(box, { gentle });
  if (kind === "d") return fetchDetails(box, { gentle });
  if (gentle) { const a = await fetchExtras(box, { gentle }); return [...a, ...(await fetchPistes(box, { gentle }))]; }
  return (await Promise.all([fetchExtras(box), fetchPistes(box)])).flat();
};

const line = (coords, properties = {}) => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates: coords } });
const point = (lng, lat, properties = {}) => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [lng, lat] } });
const fc = (features) => ({ type: "FeatureCollection", features });
const rectRing = (b) => [[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]];

/** Bornes kilométriques le long d'un tracé */
function kmFeatures(coords, color = ROUTE_COLOR) {
  const c = traceColors(color).ink;
  const out = [];
  let d = 0;
  let next = 1000;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const seg = haversine(a, b);
    while (seg && d + seg >= next) { const t = (next - d) / seg; out.push(point(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, { k: next / 1000, c })); next += 1000; }
    d += seg;
  }
  return fc(out);
}

/** Style complet : fond + calques propres à l'app (itinéraire, traces, sélection, feuilles…) */
function composeStyle(opts, data) {
  const st = buildStyle({ ...opts, relief: { dem: RELIEF.dem, contours: RELIEF.screen[opts.density ?? 1] ?? RELIEF.screen[1] } });
  st.sources.extra.data = data.extra;
  for (const k of ["regions", "tracks", "route", "km", "zone", "sheets", "results", "linked", "highlight", "selected", "me", "rec"]) st.sources[k] = { type: "geojson", data: data[k] ?? EMPTY };
  const symbolAt = st.layers.findIndex((l) => l.type === "symbol");
  const round = { "line-cap": "round", "line-join": "round" };
  const under = [
    { id: "regions-fill", type: "fill", source: "regions", paint: { "fill-color": "#006C35", "fill-opacity": ["case", ["get", "focus"], 0.16, 0.07] } },
    { id: "regions-line", type: "line", source: "regions", paint: { "line-color": "#006C35", "line-width": ["case", ["get", "focus"], 2.4, 1.4] } },
    ...trackLayers("tracks", "tracks", [4, 7, 8.8]),
    ...trackLayers("route", "route", [5.5, 9.5, 11.6]),
    ...trackLayers("rec", "rec", [4.5, 8, 9.6]),
    { id: "me-area", type: "fill", source: "me", paint: { "fill-color": "#1480E6", "fill-opacity": 0.13 } },
    { id: "me-edge", type: "line", source: "me", paint: { "line-color": "#1480E6", "line-opacity": 0.4, "line-width": 1 } },
    { id: "sheets-fill", type: "fill", source: "sheets", paint: { "fill-color": "#B3261E", "fill-opacity": 0.05 } },
    { id: "sheets-line", type: "line", source: "sheets", paint: { "line-color": "#B3261E", "line-width": 1.8 } },
    { id: "zone-fill", type: "fill", source: "zone", paint: { "fill-color": "#249CF2", "fill-opacity": 0.12 } },
    { id: "zone-line", type: "line", source: "zone", paint: { "line-color": "#0F6FB8", "line-width": 2, "line-dasharray": [3, 2] } },
  ];
  st.layers.splice(symbolAt < 0 ? st.layers.length : symbolAt, 0, ...under);
  // Le surlignage passe sous les chemins et les pistes, dont la couleur reste visible
  const low = st.layers.findIndex((l) => ["track-halo", "piste-area"].includes(l.id));
  st.layers.splice(low < 0 ? st.layers.findIndex((l) => l.id === "regions-fill") : low, 0, { id: "highlight-line", type: "line", source: "highlight", layout: round, paint: { "line-color": "#FFC800", "line-width": ["interpolate", ["linear"], ["zoom"], 12, 8, 16, 15], "line-opacity": 0.7 } });
  // Les bâtiments passent après toutes les lignes posées au sol : sinon le relief est dessiné deux fois par image
  const b3 = st.layers.findIndex((l) => l.id === "building-3d");
  if (b3 >= 0) { const [b] = st.layers.splice(b3, 1); const sym = st.layers.findIndex((l) => l.type === "symbol"); st.layers.splice(sym < 0 ? st.layers.length : sym, 0, b); }
  const icon = ["coalesce", ["get", "icon"], ""];
  const name = (size) => ({ "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": size, "text-anchor": "top", "text-optional": true, "text-max-width": 9 });
  const dots = (id, r, source = "results") => ({ id, type: "circle", source, paint: { "circle-radius": r, "circle-color": ["case", ["==", icon, ""], "#249CF2", "#FFFFFF"], "circle-stroke-color": ["case", ["==", icon, ""], "#FFFFFF", "#249CF2"], "circle-stroke-width": 2 } });
  st.layers.push(
    { id: "route-arrows", type: "symbol", source: "route", minzoom: 11, layout: { "symbol-placement": "line", "symbol-spacing": 95, "icon-image": "route-arrow", "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.7, 16, 1.05], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true } },
    { id: "km-dot", type: "circle", source: "km", filter: ["any", [">=", ["zoom"], 12.5], ["all", [">=", ["zoom"], 10.5], ["==", ["%", ["get", "k"], 5], 0]], ["==", ["%", ["get", "k"], 10], 0]], paint: { "circle-radius": 9.5, "circle-color": "#FFFFFF", "circle-stroke-color": ["get", "c"], "circle-stroke-width": 2.4 } },
    { id: "km-text", type: "symbol", source: "km", filter: ["any", [">=", ["zoom"], 12.5], ["all", [">=", ["zoom"], 10.5], ["==", ["%", ["get", "k"], 5], 0]], ["==", ["%", ["get", "k"], 10], 0]], layout: { "text-field": ["to-string", ["get", "k"]], "text-font": ["Noto Sans Bold"], "text-size": 10.5, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#16161C" } },
    { id: "sheets-n", type: "symbol", source: "sheets", layout: { "text-field": ["get", "n"], "text-font": ["Noto Sans Bold"], "text-size": 22, "text-allow-overlap": true }, paint: { "text-color": "#B3261E", "text-halo-color": "#FFFFFF", "text-halo-width": 2.5 } },
    dots("linked-dot", 13, "linked"),
    { id: "linked-icon", type: "symbol", source: "linked", layout: { "icon-image": icon, "icon-size": 0.95, "icon-allow-overlap": true, ...name(11.5), "text-offset": [0, 1.3] }, paint: { "text-color": "#1C211E", "text-halo-color": "#FFFFFF", "text-halo-width": 1.8 } },
    dots("results-dot", ["interpolate", ["linear"], ["zoom"], 9, 5, 11.5, 8, 13.5, 13]),
    { id: "results-icon", type: "symbol", source: "results", layout: { "icon-image": icon, "icon-size": ["interpolate", ["linear"], ["zoom"], 9, 0.35, 11.5, 0.58, 13.5, 0.95], "icon-allow-overlap": true, "icon-ignore-placement": true, ...name(11.5), "text-offset": [0, 1.4] }, paint: { "text-color": "#0F4F85", "text-halo-color": "#FFFFFF", "text-halo-width": 1.6 } },
  );
  return st;
}


/* ═══════════════════════════════════════════════════════════════
   PANNEAUX
═══════════════════════════════════════════════════════════════ */
const SHOWN = 120; // lignes de la liste ; la carte, elle, montre tout
function SearchPanel({ memo, getView, onUserMove, onPick, onResults, onClose }) {
  const [q, setQ] = useState(memo.current.q ?? "");
  const [cat, setCat] = useState(memo.current.cat ?? null);
  const [state, setState] = useState(memo.current.state ? { ...memo.current.state, busy: false } : { list: null, busy: false, note: "" });
  const back = useRef(!!memo.current.state?.list); // retour depuis une fiche : on garde les résultats
  const seq = useRef(0);
  const text = q.trim();
  const hints = useMemo(() => suggestCategories(text), [text]);
  const whole = cat ?? hints.find((h) => h.whole) ?? null;
  useEffect(() => { memo.current = { q, cat, state }; }, [memo, q, cat, state]);

  const runCat = useCallback(async (c, frame = true) => {
    const id = ++seq.current;
    setState((s) => ({ list: frame ? null : s.list, busy: true, note: "" }));
    try {
      const { list, wide } = await searchCategory(c, getView(), (part) => { if (id !== seq.current) return; setState({ list: part, busy: true, note: "" }); onResults(part); });
      if (id !== seq.current) return;
      setState({ list, busy: false, note: !list.length ? "Rien dans les environs. Déplacez la carte." : wide ? "Zone très large : zoomez pour voir absolument tout." : "" });
      onResults(list, frame);
    } catch (e) { if (id === seq.current) setState({ list: [], busy: false, note: e.message }); }
  }, [getView, onResults]);

  useEffect(() => {
    if (cat) return undefined;
    if (back.current) { back.current = false; return undefined; }
    const id = ++seq.current;
    if (text.length < 2) { setState({ list: null, busy: false, note: "" }); onResults([]); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const all = hints.find((h) => h.whole);
      if (all) { runCat(all); return; } // « hôpital » → tous les hôpitaux autour
      const { center } = getView();
      const put = (list, busy, note = "") => { setState({ list, busy, note }); onResults(list); };
      setState((s) => ({ ...s, busy: true, note: "" }));
      const local = await offline.search(text, center, 60).catch(() => []);
      if (id !== seq.current) return;
      if (local.length) put(rank(local, text, center, hints), true);
      let web = [];
      let note = "";
      try { web = await searchText(text, center, ctrl.signal); } catch (e) {
        if (e.name === "AbortError") return;
        note = local.length ? "Hors connexion : résultats des cartes téléchargées." : "Recherche en ligne indisponible. Téléchargez une région pour chercher sans connexion.";
      }
      if (id !== seq.current) return;
      const list = rank([...local, ...web], text, center, hints);
      put(list, false, note || (list.length ? "" : "Aucun résultat proche. Précisez le nom, ou déplacez la carte vers la zone voulue."));
    }, 180);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [text, cat, hints, getView, onResults, runCat]);
  // La carte bouge : les résultats de la catégorie suivent la zone affichée
  useEffect(() => { if (!whole) return undefined; let t = 0; const stop = onUserMove(() => { clearTimeout(t); t = setTimeout(() => runCat(whole, false), 700); }); return () => { clearTimeout(t); stop(); }; }, [whole?.id, onUserMove, runCat]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (c) => { setCat(c); runCat(c); };
  const reset = () => { seq.current += 1; setCat(null); setQ(""); setState({ list: null, busy: false, note: "" }); onResults([]); };
  const n = state.list?.length ?? 0;
  return (
    <Panel title={cat ? cat.label : "Rechercher"} onClose={onClose} onBack={cat ? reset : null}>
      {!cat && (
        <label className="field"><I n="search" s={20} />
          <input type="search" autoFocus={!back.current && window.innerWidth > 760} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Lieu, sommet, hôpital, refuge…" aria-label="Rechercher un lieu" />
        </label>
      )}
      {!cat && hints.some((h) => !h.whole) && <div className="hints">{hints.filter((h) => !h.whole).map((h) => <button key={h.id} type="button" onClick={() => choose(h)}><Sym n={h.icon} s={22} /><span><b>{h.label}</b> à proximité</span><I n="chevron" s={16} /></button>)}</div>}
      {state.busy && !n && <p className="hint busy">Recherche…</p>}
      {n > 0 && <p className={`hint ${state.busy ? "busy" : ""}`}>{nf.format(n)} {n > 1 ? "résultats, tous affichés" : "résultat, affiché"} sur la carte{n > SHOWN ? `. Les ${SHOWN} plus proches :` : ""}</p>}
      {state.note && <p className="hint">{state.note}</p>}
      {state.list ? <ul className="list">{state.list.slice(0, SHOWN).map((r) => <ResultRow key={r.id} r={r} onPick={onPick} />)}</ul> : !cat && text.length < 2 && (
        <div className="cats">{CATEGORIES.filter((c) => c.home).map((c) => <button key={c.id} type="button" onClick={() => choose(c)}><Sym n={c.icon} s={30} />{c.label}</button>)}</div>
      )}
    </Panel>
  );
}

const Facts = ({ rows }) => <dl className="facts">{rows.filter((r) => r[1] != null && r[1] !== "").map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{Array.isArray(v) ? v.map((x) => <div key={x}>{x}</div>) : v}</dd></div>)}</dl>;
const useDrape = (coords) => {
  const [p, setP] = useState(null);
  useEffect(() => { let on = true; setP(null); if (coords?.length > 1) drape(coords, 20).then((c) => on && setP(buildRoute(c))).catch(() => {}); return () => { on = false; }; }, [coords]);
  return p;
};

function Wiki({ obj, tags }) {
  const [w, setW] = useState(null);
  useEffect(() => { let on = true; setW(null); wikiFor(obj, null).then((r) => on && r && setW(r)).catch(() => {}); return () => { on = false; }; }, [obj]);
  useEffect(() => { let on = true; if (tags?.wikidata || tags?.wikipedia) wikiFor(obj, tags).then((r) => on && r && setW(r)).catch(() => {}); return () => { on = false; }; }, [obj, tags]);
  if (!w) return null;
  return (
    <div className="wiki">
      {w.image && <img src={w.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.hidden = true; }} />}
      <p lang={w.lang}>{w.text}</p>
      <a href={w.url} target="_blank" rel="noreferrer">Lire sur Wikipédia</a><small> · CC BY-SA</small>
    </div>
  );
}

/** Site de vol libre : orientations, consignes et lien vers la fiche officielle */
function FlyInfo({ tags: t, landing }) {
  const official = t.network === "FFVL" || t["free_flying:official"] === "yes";
  const ffvl = [t.source_ref, t.website, t["contact:website"]].find((u) => /ffvl/.test(u ?? ""));
  const uses = [t["free_flying:paragliding"] !== "no" && "Parapente", (t["free_flying:hanggliding"] === "yes" || t["free_flying:hang_gliding"] === "yes") && "Deltaplane", t["free_flying:tandem"] === "yes" && "Biplace"].filter(Boolean);
  const text = [t["description:fr"] ?? t.description, t["free_flying:rules"], t["free_flying:guest_guidelines"], t.note].filter((x, i, a) => x && a.indexOf(x) === i);
  return (
    <>
      <div className="fly">
        {t["free_flying:site_orientation"] && <WindRose value={t["free_flying:site_orientation"]} />}
        <div><b>{official ? "Site officiel FFVL" : "Site non officiel ou non vérifié"}</b><span>{uses.join(", ")}</span>
          {t["free_flying:site_orientation"] && <span>{landing ? "Orientations d'approche" : "Vents favorables"} en vert</span>}</div>
      </div>
      {t.status && t.status !== "active" && <div className="alert">Statut signalé : {t.status}.</div>}
      {text.map((x) => <p key={x} className="fly__text">{x}</p>)}
      <Facts rows={[["Gestion", t.operator], ["Accès", t.access === "private" ? "Privé" : t.access === "no" ? "Interdit" : null], ["Sol", t.surface === "grass" ? "Herbe" : null]]} />
      <p className="hint">Avant de voler, vérifiez la fiche officielle, la météo et les restrictions du jour.</p>
      {ffvl && <div className="actions"><a className="btn btn--soft" href={ffvl} target="_blank" rel="noreferrer">Fiche FFVL</a></div>}
    </>
  );
}

/** Terrain sous un point quelconque : la carte répond tout de suite, OpenStreetMap complète */
function useGround(obj, on) {
  const [g, setG] = useState({});
  useEffect(() => {
    setG({});
    if (!on) return undefined;
    const ctrl = new AbortController();
    const add = (k) => (v) => { if (!ctrl.signal.aborted) setG((o) => ({ ...o, [k]: v })); };
    groundAt(obj.lng, obj.lat).then(add("map"), () => add("map")(null));
    slopeAt(obj.lng, obj.lat).then(add("slope"), () => add("slope")(null));
    const t = setTimeout(() => { if (navigator.onLine === false) add("osm")(null); else aroundOsm(obj.lng, obj.lat, ctrl.signal).then(add("osm"), () => add("osm")(null)); }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [obj, on]);
  return g;
}
const about = (x) => x && `${x.label}, à ${x.d < 10 ? "moins de 10 m" : fmtDist(Math.round(x.d / 10) * 10)}`;
function Ground({ g }) {
  const { map, osm } = g;
  const slope = map === undefined || map?.wet ? null : g.slope; // sur l'eau, la pente n'a pas de sens
  const same = osm && (!map?.title || map.title === osm.title || (map.wood && osm.kind === "wood")); // le bois voisin ne décrit pas la prairie
  return (
    <>
      <Facts rows={[["Arbres", same ? osm.trees : null], ["Lieu", same ? osm.name : null], ["Commune", osm?.town && [osm.town, osm.region].filter(Boolean).join(", ")], ["Espace protégé", osm?.park ?? map?.park],
        ["Pente", slope?.text], ["Orientation", slope?.face], ["Chemin le plus proche", about(map?.path)], ["Eau la plus proche", about(map?.water)]]} />
      {slope?.deg >= 30 && <p className="hint">Au-delà de 30°, une pente enneigée peut partir en avalanche.</p>}
      {(map === undefined || osm === undefined) && <p className="hint busy">Identification du terrain…</p>}
      {map === null && !osm && osm !== undefined && <p className="hint">Terrain inconnu : cette zone n'est pas téléchargée et il n'y a pas de connexion.</p>}
    </>
  );
}

function PlacePanel({ obj, eye, targets, onLink, onClose, onFrom, onTo, onSave, onEditSpot }) {
  const [tags, setTags] = useState(null);
  const [status, setStatus] = useState("idle");
  const [ele, setEle] = useState(null);
  const [at, setAt] = useState(null); // date de la copie locale affichée, null = version du jour
  useEffect(() => {
    let live = true;
    setTags(null); setEle(null); setAt(null);
    if (obj.ele == null) elevationAt(obj.lng, obj.lat).then((v) => live && setEle(v)).catch(() => {});
    if (!obj.fid) { setStatus("idle"); return () => { live = false; }; }
    // Copie locale tout de suite, puis version du jour si l'on est en ligne
    let known = null;
    let fresh = false;
    const show = (k) => { if (!k || !live || fresh) return; known = k; setTags(k.tags); setAt(k.live ? null : k.at || null); setStatus("done"); };
    setStatus("loading");
    show(obj.tags ? { tags: obj.tags, at: 0 } : knownTags(obj.fid));
    if (!known) peekCell("d", obj.lng, obj.lat).then(() => show(knownTags(obj.fid)));
    if (navigator.onLine === false && known) return () => { live = false; };
    fetchTags(obj.fid).then((r) => { if (!live) return; fresh = true; if (r) { setTags((old) => ({ ...(obj.tags ? old : {}), ...r.tags })); setAt(null); } setStatus("done"); }).catch(() => { if (live && !known) setStatus("error"); });
    return () => { live = false; };
  }, [obj]);

  const bare = obj.subclass === "point" && !obj.spot;
  const ground = useGround(obj, bare);
  const land = bare ? ground.map?.title ?? ground.osm?.title ?? (ground.map === undefined || ground.osm === undefined ? "Point sur la carte" : "Terrain non renseigné") : null;
  const official = Number.parseFloat(String(tags?.ele ?? "").replace(",", "."));
  const alt = obj.ele ?? (Number.isFinite(official) ? Math.round(official) : ele);
  const icon = iconFor(obj);
  const osm = obj.fid && ["", "node", "way", "relation"][obj.fid % 10];
  const natural = ["place", "mountain_peak", "water_name"].includes(obj.layer) || !["", null, undefined].includes(tags?.place) || !!tags?.natural;
  const facts = tags ? [
    ["Population", tags.population && `${nf.format(Number(tags.population))} habitants`],
    ["Couchages", tags.capacity && ["alpine_hut", "wilderness_hut"].includes(tags.tourism) ? tags.capacity : null],
    ["Hauteur", tags.height && `${tags.height} m`], ["Proéminence", tags.prominence && `${nf.format(Number(tags.prominence))} m`],
    ["Époque", tags.start_date], ["Cuisine", tags.cuisine?.split(";").join(", ").replace(/_/g, " ")],
    ["Eau", tags.drinking_water === "no" ? "Non potable" : tags.drinking_water === "yes" ? "Potable" : null],
    ["Potabilité", obj.subclass === "spring" && !tags.drinking_water ? "Non indiquée : traitez l'eau" : null],
    ["Débit", tags.intermittent === "yes" || tags.seasonal === "yes" ? "Peut être à sec selon la saison" : null],
    ["Accès", tags.access === "private" ? "Privé" : null],
  ] : [];
  const fly = obj.subclass?.startsWith("ff_");
  const useful = tags && Object.keys(tags).some((k) => /opening_hours|phone|website|email|description|operator|internet|shower|fee|seasonal|contact|wheelchair|capacity|beds/.test(k));
  return (
    <Panel title={obj.name || land || kindLabel(obj)} onClose={onClose} tools={eye} footer={(
      <>
        <button type="button" className="btn" onClick={() => onFrom(obj)}><I n="from" s={18} />Depuis ici</button>
        <button type="button" className="btn btn--main" onClick={() => onTo(obj)}><I n="to" s={18} />Vers ici</button>
      </>
    )}>
      <div className="place">
        {obj.spot ? <SpotBadge kind={obj.spot.kind} s={52} /> : <span className="place__sym">{icon ? <Sym n={icon} s={27} /> : <i />}</span>}
        <div className="place__what"><b>{obj.spot ? spotKind(obj.spot.kind).label : bare ? "Point choisi" : kindLabel(obj)}</b>
          {obj.where && <span className="muted">{obj.where}</span>}
          <button type="button" className="coord" title="Copier" onClick={() => { navigator.clipboard?.writeText(`${fmtCoord(obj.lat)}, ${fmtCoord(obj.lng)}`); }}>{fmtCoord(obj.lat)}, {fmtCoord(obj.lng)}</button></div>
        {alt != null && <div className="place__alt"><b>{nf.format(alt)} m</b><small>altitude</small></div>}
      </div>
      {obj.spot?.note && <p className="hint">{obj.spot.note}</p>}
      {!obj.spot && !fly && obj.subclass !== "point" && <Wiki obj={obj} tags={tags} />}
      {bare && <Ground g={ground} />}
      <Facts rows={facts} />
      {status === "loading" && !natural && <p className="hint busy">Horaires et services…</p>}
      {status === "error" && !natural && <p className="hint">Horaires et services indisponibles sans connexion pour ce lieu. Téléchargez la région pour les garder.</p>}
      {fly && tags && <FlyInfo tags={tags} landing={obj.subclass === "ff_landing"} />}
      {tags && !fly && (useful || !natural) && <PoiDetails tags={tags} />}
      {at && status === "done" && <p className="hint">Informations enregistrées le {new Date(at).toLocaleDateString("fr-FR")}.</p>}
      <div className="actions">
        {obj.spot ? <button type="button" className="btn btn--soft" onClick={() => onEditSpot(obj.spot.id)}><I n="edit" s={18} />Modifier</button>
          : <button type="button" className="btn btn--soft" onClick={() => onSave(obj)}><I n="star" s={18} />Enregistrer</button>}
        {targets.length > 0 && <label className="btn btn--soft pick"><I n="route" s={18} />Associer à un tracé<select value="" aria-label="Associer à un tracé" onChange={(e) => onLink(e.target.value, obj)}><option value="" disabled>Choisir un tracé</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.linked ? "✓ " : ""}{t.name}</option>)}</select></label>}
        {osm && <a className="btn btn--soft" href={`https://www.openstreetmap.org/${osm}/${Math.floor(obj.fid / 10)}`} target="_blank" rel="noreferrer">Voir sur OSM</a>}
      </div>
    </Panel>
  );
}

const GRADE = ["#6f7772", "#1FA32B", "#C98A00", "#D9480F", "#B3261E", "#14141A"];
/** Fiche d'un chemin, d'une route ou d'une remontée mécanique */
function WayPanel({ obj, onClose, onVia, onHover, onGeometry }) {
  const [info, setInfo] = useState(null);
  const [status, setStatus] = useState("loading");
  useEffect(() => {
    let live = true;
    const ctrl = new AbortController();
    setInfo(null); setStatus("loading");
    identifyWay(obj, obj, ctrl.signal).then((r) => { if (!live) return; setInfo(r); setStatus(r ? "done" : "none"); if (r) onGeometry(r.coords); }).catch((e) => { if (live && e.name !== "AbortError") setStatus("error"); });
    return () => { live = false; ctrl.abort(); };
  }, [obj, onGeometry]);
  const lift = obj.class === "aerialway";
  const d = describeWay(info?.tags, info?.routes ?? [], obj);
  const coords = info?.coords ?? obj.coords;
  const prof = useDrape(coords);
  const t = info?.tags ?? {};
  const LIFT = { cable_car: "Téléphérique", gondola: "Télécabine", mixed_lift: "Télémix", chair_lift: "Télésiège", drag_lift: "Téléski", "t-bar": "Téléski", "j-bar": "Téléski", platter: "Téléski", rope_tow: "Fil neige", magic_carpet: "Tapis roulant", zip_line: "Tyrolienne", goods: "Monte-charge" };
  const type = lift ? LIFT[t.aerialway ?? obj.subclass] ?? "Remontée mécanique" : d.type;
  const name = lift ? t.name ?? "" : d.name;
  const drop = prof ? Math.abs(prof.profile[0].ele - prof.profile[prof.profile.length - 1].ele) : 0;
  return (
    <Panel title={name || type} onClose={onClose} footer={lift ? null : <button type="button" className="btn btn--main" onClick={() => onVia(obj)}><I n="route" s={18} />Passer par ici</button>}>
      {name && <p className="muted">{type}</p>}
      {!lift && d.level && <div className="level" style={{ "--c": GRADE[d.level.grade] }}><b>{d.level.label}</b><span>{d.level.text}</span></div>}
      {status === "loading" && <p className="hint busy">Identification…</p>}
      {status === "error" && <p className="hint">Difficulté et balisage indisponibles : ils nécessitent une connexion.</p>}
      {lift ? <Facts rows={[["Longueur", prof && fmtDist(prof.distance)], ["Dénivelé", prof && `${nf.format(drop)} m`], ["Places", t["aerialway:occupancy"]], ["Débit", t["aerialway:capacity"] && `${nf.format(Number(t["aerialway:capacity"]))} personnes/h`], ["Durée", t["aerialway:duration"] && `${t["aerialway:duration"]} min`], ["Horaires", t.opening_hours]]} />
        : <Facts rows={d.rows} />}
      {prof && !lift && (
        <>
          <h3>Ce tronçon</h3>
          <Facts rows={[["Longueur", fmtDist(prof.distance)], ["Dénivelé", `↗ ${nf.format(prof.ascent)} m · ↘ ${nf.format(prof.descent)} m`], ["Pente maximale", prof.distance > 80 ? `${steepest(prof.profile)} %` : null]]} />
          {prof.distance > 200 && <ElevationProfile profile={prof.profile} onHover={(i) => onHover(i == null ? null : prof.coordinates[i])} />}
        </>
      )}
      {info && <div className="actions"><a className="btn btn--soft" href={`https://www.openstreetmap.org/way/${info.id}`} target="_blank" rel="noreferrer">Voir sur OSM</a></div>}
    </Panel>
  );
}

function PistePanel({ obj, onClose, onHover }) {
  const p = obj.props;
  const [label, color] = PISTE_LEVEL[p.level] ?? ["Difficulté inconnue", "#6f7772"];
  const raw = useDrape(p.area ? null : obj.coords);
  const prof = useMemo(() => { // du haut vers le bas
    if (!raw) return null;
    const c = raw.coordinates;
    return p.type === "downhill" && c[0][2] < c[c.length - 1][2] - 3 ? buildRoute([...c].reverse()) : raw;
  }, [raw, p.type]);
  const top = prof && Math.max(...prof.profile.map((x) => x.ele));
  const low = prof && Math.min(...prof.profile.map((x) => x.ele));
  return (
    <Panel title={p.label || PISTE_TYPE[p.type] || "Piste"} onClose={onClose}>
      <div className="level" style={{ "--c": color }}><b>{p.level ? `${label}` : PISTE_TYPE[p.type] ?? "Piste"}</b><span>{p.level ? PISTE_TYPE[p.type] ?? "" : "Difficulté non renseignée"}</span></div>
      <Facts rows={[
        ["Dénivelé", prof && `${nf.format(Math.round(top - low))} m`], ["Altitude", prof && `de ${nf.format(Math.round(top))} m à ${nf.format(Math.round(low))} m`],
        ["Longueur", prof && fmtDist(prof.distance)], ["Pente", prof && prof.distance > 80 ? `${Math.round(((top - low) / prof.distance) * 100)} % en moyenne, ${steepest(prof.profile)} % au maximum` : null],
        ["Numéro", p.ref], ["Damage", GROOMING[p.grooming] ?? null], ["Éclairage", p.lit === "yes" ? "Oui, piste nocturne" : null], ["Sens", p.both ? "Double sens" : null],
      ]} />
      {prof && <ElevationProfile profile={prof.profile} onHover={(i) => onHover(i == null ? null : prof.coordinates[i])} />}
      <p className="hint">Tracé OpenStreetMap. L'ouverture du jour dépend de la station.</p>
      <div className="actions"><a className="btn btn--soft" href={`https://www.openstreetmap.org/way/${Math.floor(p.fid / 10)}`} target="_blank" rel="noreferrer">Voir sur OSM</a></div>
    </Panel>
  );
}

function TrackPanel({ onFollow, track, linked, route, load, hidden, onEye, onColor, onClose, onHover, onEdit, onReshape, onReverse, onPrint, onExport }) {
  return (
    <Panel title={track.name} onClose={onClose} tools={<EyeButton hidden={hidden} name={track.name} onClick={onEye} />} footer={<><button type="button" className="btn btn--main only-phone" onClick={onFollow}><I n="locate" s={18} />Suivre</button><button type="button" className="btn" onClick={onPrint}><I n="print" s={18} />Imprimer</button><button type="button" className="btn btn--end" onClick={onExport}><I n="download" s={18} />GPX</button></>}>
      <Stats route={track.time ? { ...route, distance: track.distance, duration: track.time } : route} label={track.time ? "durée" : undefined} />
      <ElevationProfile color={traceColors(track.color).ink} profile={route.profile} onHover={(i) => onHover(i == null ? null : route.coordinates[i])} />
      <TraceFacts route={route} load={load} />
      {hidden && <p className="hint">Masqué sur la carte dès que vous fermez cette fiche.</p>}
      <Swatches value={track.color} onPick={onColor} />
      <button type="button" className="btn btn--soft btn--wide" onClick={onReshape}><I n="route" s={18} />{track.id === "route" ? "Modifier l'itinéraire" : "Modifier le tracé"}</button>
      {onEdit && <div className="actions">
        <button type="button" className="btn btn--soft" onClick={onEdit}><I n="edit" s={18} />Nom et dossier</button>
        <button type="button" className="btn btn--soft" onClick={onReverse}><I n="swap" s={18} />Inverser le sens</button>
      </div>}
      {linked}
    </Panel>
  );
}

function RoutePanel({ onFollow, edit, onSaveEdit, onCancelEdit, history, onFocusStop, linked, color, onColor, waypoints, setWaypoints, loop, setLoop, route, status, error, retry, engine, setEngine, orsKey, setOrsKey, onHover, onSaveTrack, onExport, onPrint, onClear, onClose }) {
  const [nearby, setNearby] = useState(true);
  const n = waypoints.length;
  const names = stopLabels(waypoints, loop);
  const label = (w, i) => names[i].label;
  const move = (from, to) => setWaypoints((l) => { if (to < 0 || to >= l.length) return l; const a = [...l]; const [x] = a.splice(from, 1); a.splice(to, 0, x); return a; });
  const { drag, props: dragProps } = useDrag((item, over) => move(item.i, Number(over.slice(5))));
  const kinds = route?.kinds?.map((m, i) => [WAY_KINDS[i], Math.round((m / route.distance) * 100)]).filter((k) => k[1] >= 3).sort((a, b) => b[1] - a[1]);
  return (
    <Panel title={edit ? "Modifier le tracé" : "Itinéraire"} onClose={onClose} tools={(history.canUndo || history.canRedo) && <><button type="button" className="ib" disabled={!history.canUndo} onClick={history.undo} aria-label="Annuler la dernière modification" title="Annuler (Ctrl+Z)"><I n="undo" /></button><button type="button" className="ib" disabled={!history.canRedo} onClick={history.redo} aria-label="Rétablir" title="Rétablir (Ctrl+Y)"><I n="redo" /></button></>} footer={edit ? <><button type="button" className="btn" onClick={onCancelEdit}>Annuler</button><button type="button" className="btn btn--main" disabled={!route || status === "loading"} onClick={onSaveEdit}><I n="check" s={18} />Enregistrer</button></> : route && <><button type="button" className="btn only-phone" onClick={onSaveTrack}><I n="star" s={18} />Enregistrer</button><button type="button" className="btn btn--main only-phone" onClick={onFollow}><I n="locate" s={18} />Suivre</button></>}>
      {edit && <p className="hint">« {edit.name} »</p>}

      {n === 0 && <div className="empty"><b>Touchez la carte pour poser le départ</b>Ajoutez ensuite les étapes une à une. Le tracé suit les sentiers et les pistes.</div>}
      {n === 1 && <p className="hint">{waypoints[0].dest ? "Touchez la carte pour choisir le départ." : "Touchez la carte pour ajouter l'étape suivante."}</p>}
      {route && (
        <>
          <Stats route={route} busy={status === "loading"} />
          {n >= 2 && n < 4 && <p className="hint">Tirez le tracé ou un point sur la carte pour passer ailleurs.</p>}
          {route.straight && <p className="hint">Une partie est en ligne droite : aucun chemin connu à cet endroit.</p>}
          {kinds?.length > 0 && <p className="mix">{kinds.map(([k, v]) => `${k} ${v} %`).join(" · ")}</p>}
          <ElevationProfile color={traceColors(color).ink} profile={route.profile} onHover={(i) => onHover(i == null ? null : route.coordinates[i])} />
          <Swatches value={color} onPick={onColor} />
        </>
      )}
      {!route && status === "loading" && <p className="hint busy">Lecture des chemins…</p>}
      {error && <div className="alert">{error} <button type="button" onClick={retry}>Réessayer</button></div>}
      {n > 0 && (
        <>
          <ol className="stops">
            {waypoints.map((w, i) => (
              <li key={w.id} data-drop={`stop:${i}`} {...dragProps({ type: "stop", i, label: label(w, i) })} style={slide(drag, i, n)} className={drag?.item.i === i ? "is-held" : ""}>
                <Grip />
                <span className={`stop ${names[i].kind}`}>{names[i].n}</span>
                <button type="button" className="row__main stop__name" onClick={() => onFocusStop(w)}><b>{label(w, i)}</b><small>{route?.cuts?.[i] != null && route.cuts.length === n + (loop ? 1 : 0) ? `km ${(route.profile[route.cuts[i]].d / 1000).toFixed(1).replace(".", ",")}` : `${fmtCoord(w.lat)}, ${fmtCoord(w.lng)}`}</small></button>
                <button type="button" className="ib ib--s" disabled={i === 0} aria-label={`Monter ${label(w, i)}`} onClick={() => move(i, i - 1)}><I n="up" s={18} /></button>
                <button type="button" className="ib ib--s" disabled={i === n - 1} aria-label={`Descendre ${label(w, i)}`} onClick={() => move(i, i + 1)}><I n="down" s={18} /></button>
                <button type="button" className="ib ib--s" aria-label={`Retirer ${label(w, i)}`} onClick={() => setWaypoints((l) => l.filter((x) => x.id !== w.id))}><I n="close" s={18} /></button></li>
            ))}
            {loop && n > 1 && <li><span className="stop is-end" /><span className="row__main"><b>Retour au départ</b><small>Par un autre chemin si possible</small></span></li>}
          </ol>
          <div className="actions">
            <button type="button" className="btn btn--soft" aria-pressed={loop} disabled={n < 2} onClick={() => setLoop(!loop)}><I n="loop" s={18} />{loop ? "Boucle fermée" : "Fermer la boucle"}</button>
            <button type="button" className="btn btn--soft" disabled={n < 2} onClick={() => setWaypoints((l) => (loop ? [l[0], ...l.slice(1).reverse()] : [...l].reverse()))}><I n="swap" s={18} />Inverser</button>
            {!edit && <button type="button" className="btn btn--soft" onClick={() => { setWaypoints([]); setLoop(false); onClear(); }}><I n="trash" s={18} />Effacer</button>}
          </div>
        </>
      )}
      {route && (
        <div className="block">
          <div className="actions">{!edit && <button type="button" className="btn btn--main only-wide" onClick={onSaveTrack}><I n="star" s={18} />Enregistrer</button>}<button type="button" className="btn" onClick={onPrint}><I n="print" s={18} />Carte</button><button type="button" className="btn" onClick={() => onExport(nearby)}><I n="download" s={18} />GPX</button></div>
          {linked}
          <label className="check"><input type="checkbox" checked={nearby} onChange={(e) => setNearby(e.target.checked)} />Joindre au GPX l'eau, les refuges et mes lieux à moins de {NEARBY_M} m</label>
        </div>
      )}
      <details className="block"><summary>Calcul : {{ local: "sur l'appareil", brouter: "BRouter", ors: "OpenRouteService" }[engine]}</summary>
        <div className="seg seg--3">{[["local", "Appareil"], ["brouter", "BRouter"], ["ors", "ORS"]].map(([k, l]) => <button key={k} type="button" aria-pressed={engine === k} onClick={() => setEngine(k)}>{l}</button>)}</div>
        {engine === "ors" && <label className="field"><input value={orsKey} onChange={(e) => setOrsKey(e.target.value.trim())} placeholder="Clé OpenRouteService" aria-label="Clé OpenRouteService" autoComplete="off" spellCheck={false} /></label>}
        <p className="hint">Sur l'appareil : immédiat, et sans connexion dans une région téléchargée. BRouter sert de secours pour les très longs trajets.</p>
      </details>
    </Panel>
  );
}

/** Nom, numéro et aspect de chaque point : départ, étapes numérotées, points de passage, arrivée */
function stopLabels(wps, loop) {
  let k = 0;
  return wps.map((w, i) => {
    if (i === 0 && !w.dest) return { label: w.name ?? "Départ", kind: "is-start", n: "" };
    if ((i === wps.length - 1 && !loop) || w.dest) return { label: w.name ?? "Arrivée", kind: "is-end", n: "" };
    if (w.via) return { label: w.name ?? "Passage", kind: "is-via", n: "" };
    k += 1;
    return { label: w.name ?? `Étape ${k}`, kind: "", n: k };
  });
}

const NavClock = ({ rec }) => { useClock(!rec.paused); return <span className="nav__clock">{clock(recTime(rec))}</span>; };

/* ── Cartes hors-ligne ───────────────────────────────────────── */
const mo = (b) => `${nf.format(Math.max(1, Math.round(b / 1048576)))} Mo`;
function RegionRow({ region, st, onFocus, live }) {
  const rec = st.regions.find((r) => r.id === region.id);
  const active = st.activeId === region.id;
  const est = useMemo(() => (rec ? null : estimateMB(region)), [rec, region]);
  const pct = rec ? Math.floor((rec.next / rec.total) * 100) : 0;
  const tooBig = !rec && est.parts > MAX_PARTS;
  const parts = rec ? Math.ceil(rec.total / PART_TILES) : est.parts;
  const outdated = rec?.status === "done" && live && templateDate(live) > templateDate(rec.template);
  const k = rec?.cells;
  const extra = !k ? "" : k.busy ? ` · horaires, refuges, sources… ${Math.floor((k.done / k.total) * 100)} %` : k.done < k.total ? " · horaires et refuges incomplets, nouvel essai automatique" : "";
  const status = active ? (rec?.demDone ? `${pct} % · ${mo(rec.bytes)}` : `Relief et polices…${rec?.bytes ? ` ${mo(rec.bytes)}` : ""}`) : rec?.status === "done" ? `${mo(rec.bytes)} · données du ${new Date(templateDate(rec.template) ?? rec.at).toLocaleDateString("fr-FR")}${extra}` : rec ? `En attente · ${pct} % · ${mo(rec.bytes)}` : tooBig ? "Trop vaste : dessinez une zone plus petite" : `≈ ${nf.format(est.mb)} Mo${parts > 1 ? ` · en ${parts} étapes` : ""}`;
  return (
    <li className="with-end region">
      <button type="button" className="row" onClick={() => onFocus(region)}><span className="row__main"><b>{region.name}</b><small className={extra ? "wrap" : ""}>{status}</small></span></button>
      {active ? <button type="button" className="ib" onClick={() => offline.pause()} aria-label="Mettre en pause"><I n="pause" /></button>
        : rec?.status === "done" ? (<>{outdated && <button type="button" className="ib is-accent" disabled={!!st.activeId} onClick={() => offline.start(region)} aria-label={`Mettre à jour ${region.name}`} title="Données plus récentes disponibles"><I n="refresh" /></button>}<button type="button" className="ib" onClick={() => window.confirm(`Supprimer la carte « ${region.name} » de cet appareil ?`) && offline.remove(region.id)} aria-label={`Supprimer ${region.name}`}><I n="trash" s={20} /></button></>)
          : (<>{rec && <button type="button" className="ib" onClick={() => window.confirm(`Supprimer la carte « ${region.name} » ?`) && offline.remove(region.id)} aria-label={`Supprimer ${region.name}`}><I n="trash" s={20} /></button>}
            <button type="button" className={`ib is-accent ${rec ? "ib--text" : ""}`} disabled={!!st.activeId || tooBig} onClick={() => offline.start(region)} aria-label={rec ? `Continuer ${region.name}` : `Télécharger ${region.name}`}>{rec ? "Continuer" : <I n="download" />}</button></>)}
      {(active || rec?.status === "partial") && <span className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></span>}
    </li>
  );
}
function MapsPanel({ onPrint, here, onFocus, onDraw, drawing, zone, onUseZone, onClose }) {
  const st = useSyncExternalStore(offline.subscribe, offline.getSnapshot);
  const [q, setQ] = useState("");
  const [country, setCountry] = useState(null);
  const [live, setLive] = useState(null);
  const [quota, setQuota] = useState(null);
  useEffect(() => { getTemplate().then(setLive).catch(() => {}); }, []);
  useEffect(() => { navigator.storage?.estimate?.().then(setQuota).catch(() => {}); }, [st.activeId, st.regions.length]);
  const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const found = useMemo(() => {
    const k = norm(q.trim());
    if (k.length < 2) return null;
    const countries = COUNTRIES.filter((c) => norm(c.name).includes(k));
    const units = COUNTRIES.flatMap((c) => c.groups.flatMap((g) => g.units.filter((u) => norm(u.name).includes(k) || (g.name && norm(g.name).includes(k)))));
    return { countries: countries.slice(0, 6), units: units.sort((a, b) => norm(a.name).indexOf(k) - norm(b.name).indexOf(k)).slice(0, 40) };
  }, [q]);
  const row = (u) => <RegionRow key={u.id} region={u} st={st} onFocus={onFocus} live={live} />;
  const total = st.regions.reduce((a, r) => a + r.bytes, 0);
  const missing = here.filter((h) => !st.regions.some((r) => r.id === h.id));
  const countryBtn = (c) => { const n = c.groups.reduce((a, g) => a + g.units.length, 0); return n === 1 ? row(c.groups[0].units[0]) : <li key={c.id}><button type="button" className="row" onClick={() => { setCountry(c); setQ(""); }}><span className="row__main"><b>{c.name}</b><small>{n} régions</small></span><I n="chevron" s={18} /></button></li>; };

  if (country) {
    return (
      <Panel title={country.name} onClose={onClose} onBack={() => setCountry(null)}>
        {st.error && <div className="alert">{st.error}</div>}
        {country.groups.map((g) => <div key={g.name}>{g.name && <h3>{g.name}</h3>}<ul className="list">{g.units.map(row)}</ul></div>)}
      </Panel>
    );
  }
  return (
    <Panel title="Cartes hors-ligne" onClose={onClose}>
      <button type="button" className="btn btn--soft btn--wide only-phone" onClick={onPrint}><I n="print" s={18} />Imprimer une carte</button>
      <label className="field"><I n="search" s={20} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pays, région, département…" aria-label="Chercher une région" /></label>
      {st.error && <div className="alert">{st.error}</div>}
      {found ? (found.countries.length + found.units.length ? <ul className="list">{found.countries.map(countryBtn)}{found.units.map(row)}</ul> : <p className="hint">Aucune région de ce nom.</p>) : (
        <>
          {st.regions.length > 0 && <><h3>Sur cet appareil · {mo(total)}</h3><ul className="list">{st.regions.map(row)}</ul></>}
          {missing.length > 0 && <><h3>À l'écran</h3><ul className="list">{missing.map(row)}</ul></>}
          <h3>Zone sur mesure</h3>
          {zone ? (() => { const d = bboxDims(zone); const u = zoneRegion(zone); const e = estimateMB(u); return (
            <div className="zone"><b>{nf.format(d.widthKm)} × {nf.format(d.heightKm)} km</b><small>≈ {nf.format(e.mb)} Mo{e.parts > 1 ? ` · en ${e.parts} étapes` : ""}</small>
              <div className="actions">{e.parts > MAX_PARTS && <div className="alert">Zone trop vaste. Tracez un rectangle plus petit.</div>}<button type="button" className="btn btn--main" disabled={!!st.activeId || e.parts > MAX_PARTS} onClick={() => onUseZone(u)}><I n="download" s={18} />Télécharger</button><button type="button" className="btn btn--soft" onClick={onDraw}>Redessiner</button></div></div>); })()
            : <button type="button" className="btn btn--soft btn--wide" aria-pressed={drawing} onClick={onDraw}><I n="frame" s={18} />{drawing ? "Tracez un rectangle sur la carte…" : "Dessiner une zone"}</button>}
          <h3>Tous les pays</h3>
          <ul className="list">{COUNTRIES.map(countryBtn)}</ul>
          <p className="hint">Une région contient la carte complète, le relief et la recherche. Le serveur gratuit OpenFreeMap limite chaque téléchargement à {nf.format(PART_TILES)} tuiles : les grandes régions se font en plusieurs étapes.{quota?.quota ? ` Espace libre : ${nf.format(Math.round((quota.quota - quota.usage) / 1073741824))} Go.` : ""}</p>
        </>
      )}
    </Panel>
  );
}
const zoneRegion = (z) => {
  const d = bboxDims(z);
  return { id: `zone/${z.west.toFixed(3)},${z.south.toFixed(3)},${z.east.toFixed(3)},${z.north.toFixed(3)}`, name: `Zone ${nf.format(d.widthKm)} × ${nf.format(d.heightKm)} km`, country: "", km2: Math.round(d.areaKm2), rings: [rectRing(z).slice(0, 4)] };
};

/** Boussole : l'aiguille rouge montre toujours le nord ; un clic réoriente la carte */
function Compass({ map }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!map) return undefined;
    const turn = () => { ref.current?.parentElement.classList.toggle("is-north", Math.abs(map.getBearing()) < 0.5 && map.getPitch() < 1); if (ref.current) ref.current.style.transform = `rotateX(${Math.min(55, map.getPitch() * 0.8)}deg) rotateZ(${-map.getBearing()}deg)`; };
    turn();
    map.on("rotate", turn); map.on("pitch", turn); map.on("moveend", turn);
    return () => { map.off("rotate", turn); map.off("pitch", turn); map.off("moveend", turn); };
  }, [map]);
  const north = () => { if (!map) return; const b = map.getBearing(); if (Math.abs(b) > 0.5) map.easeTo({ bearing: 0, duration: 450 }); else if (!map.getTerrain()) map.easeTo({ pitch: 0, duration: 450 }); };
  return (
    <button type="button" className="compass" onClick={north} aria-label="Remettre le nord en haut" title="Remettre le nord en haut">
      <svg ref={ref} width="46" height="46" viewBox="0 0 46 46" aria-hidden="true"><path d="M23 2 28 23 23 44 18 23z" fill="#fff" stroke="#fff" strokeWidth="3" strokeLinejoin="round" /><path d="M23 2 28 23H18z" fill="#E0301E" /><path d="M23 44 28 23H18z" fill="#59645E" /></svg>
    </button>
  );
}

const BASES = [["organic", "Extérieur"], ["osm", "OpenStreetMap"], ["ign", "Plan IGN"], ["topo", "OpenTopoMap"], ["sat", "Satellite"]];
function BaseThumb({ id }) {
  const T = id === "osm" ? THEMES.carto : THEMES.outdoors;
  if (id === "sat") return <svg viewBox="0 0 60 44"><rect width="60" height="44" fill="#46543A" /><path d="M0 30Q18 18 34 28T60 20V44H0Z" fill="#6E6A55" /><path d="M8 0Q20 14 14 44" stroke="#2C4654" strokeWidth="5" fill="none" /></svg>;
  const P = id === "ign" ? { ...T, bg: "#FAF7EE", forest: "#D5E8BF", water: "#A7D8EF", path: "#444", primary: "#F6C64B" } : id === "topo" ? { ...T, bg: "#F1E9D0", forest: "#C5DDA4", water: "#A5C9DB", path: "#333", primary: "#E98D6B" } : T;
  return (
    <svg viewBox="0 0 60 44"><rect width="60" height="44" fill={P.bg} /><path d="M0 0H34Q26 16 12 18T0 28Z" fill={P.forest} /><path d="M60 44H38Q42 32 60 30Z" fill={P.water} />
      {id !== "osm" && <path d="M0 36Q20 26 34 14T58 2M8 44Q28 32 42 20T60 12" stroke={P.contour} strokeWidth=".8" fill="none" opacity=".7" />}
      <path d="M0 40Q26 38 36 24T60 16" stroke={P.primary} strokeWidth="3.4" fill="none" /><path d="M6 4Q18 14 26 12T48 38" stroke={P.path} strokeWidth="1.7" strokeDasharray="4 2.400" fill="none" /></svg>
  );
}
function LayersPanel({ opts, setOpts, onClose }) {
  const vector = opts.base === "organic" || opts.base === "osm";
  const t = (k, label, note, disabled) => <label className={`toggle ${disabled ? "is-off" : ""}`}><span>{label}<small>{note}</small></span><Switch checked={!!opts[k] && !disabled} onChange={(v) => !disabled && setOpts({ ...opts, [k]: v })} label={label} /></label>;
  return (
    <div className="layers" role="dialog" aria-label="Calques">
      <header><h2>Calques</h2><button type="button" className="ib" onClick={onClose} aria-label="Fermer"><I n="close" /></button></header>
      <div className="bases">{BASES.map(([id, name]) => <button key={id} type="button" aria-pressed={opts.base === id} onClick={() => setOpts({ ...opts, base: id })}><BaseThumb id={id} />{name}</button>)}</div>
      {opts.base !== "ign" && opts.base !== "topo" && <ul className="paths" aria-label="Légende des chemins">{[["Chemin normal", ""], ["Difficile ou peu visible", "is-hard"], ["Expert ou sans trace", "is-expert"]].map(([l, c]) => <li key={l}><svg viewBox="0 0 56 10" width="56" height="10" aria-hidden="true"><path className={c} d="M2 5h52" /></svg>{l}</li>)}</ul>}
      {t("contours", "Courbes de niveau", vector ? "Disponibles hors-ligne" : "Seulement sur les fonds vectoriels", !vector)}
      {vector && opts.contours && <div className="seg seg--3" role="group" aria-label="Précision des courbes">{["Peu", "Normal", "Beaucoup"].map((l, i) => <button key={l} type="button" aria-pressed={(opts.density ?? 1) === i} onClick={() => setOpts({ ...opts, density: i })}>{l}</button>)}</div>}
      {t("hillshade", "Ombrage du relief", "Disponible hors-ligne")}
      {t("relief3d", "Relief 3D", "Clic droit ou deux doigts pour tourner")}
      {t("buildings3d", "Bâtiments 3D", opts.relief3d ? "En volume, à partir du zoom village" : "Seulement avec le relief 3D", !opts.relief3d || opts.base === "ign" || opts.base === "topo" || opts.base === "sat")}
      {t("pistes", "Pistes de ski", "Couleurs, noms et sens, en zoomant")}
      {t("flying", "Parapente", "Décollages et atterrissages, sites FFVL")}
      {t("waymarked", "Sentiers balisés", "GR, PR… · en ligne, Waymarked Trails")}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   APPLICATION
═══════════════════════════════════════════════════════════════ */
const NAV = [["search", "search", "Chercher", "wide"], ["route", "route", "Itinéraire"], ["outing", "outing", "Sortie", "phone"], ["places", "star", "Mes lieux"], ["maps", "download", "Cartes"], ["print", "print", "Imprimer", "wide"]];
const safe = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const POINT_KINDS = new Set(["point", "result", "house"]);

export default function App() {
  const el = useRef(null);
  const mapRef = useRef(null);
  const data = useRef({ regions: EMPTY, tracks: EMPTY, route: EMPTY, km: EMPTY, zone: EMPTY, sheets: EMPTY, results: EMPTY, linked: EMPTY, highlight: EMPTY, selected: EMPTY, me: EMPTY, rec: EMPTY, extra: EMPTY });
  const [ready, setReady] = useState(false);
  const [panel, setPanel] = useState(null);
  const [obj, setObj] = useState(null); // sélection : lieu, chemin, piste ou tracé (obj.kind)
  const [layersOpen, setLayersOpen] = useState(false);
  const [opts, setOpts] = useState(() => ({ base: "organic", contours: true, hillshade: false, relief3d: false, waymarked: false, pistes: true, buildings3d: true, flying: true, ...load("layers", {}) }));
  const [toast, setToast] = useState(null);
  const [draw, setDraw] = useState(null); // "print" | "offline"
  const [printZone, setPrintZoneOnly] = useState(null);
  const setPrintZone = useCallback((z) => { setPrintZoneOnly(z); setPrintOpts((o) => (o.format === "free" && !o.custom ? { ...o, scale: 0 } : o)); }, []); // nouvelle zone : échelle conseillée
  const [offZone, setOffZone] = useState(null);
  const [here, setHere] = useState([]);
  const [focusRegion, setFocusRegion] = useState(null);
  const off = useSyncExternalStore(offline.subscribe, offline.getSnapshot);

  const notify = useCallback((msg) => setToast({ msg, id: Date.now() }), []);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 4500); return () => clearTimeout(t); }, [toast]);
  const setData = useCallback((key, d) => { data.current[key] = d; mapRef.current?.getSource(key)?.setData(d); }, []);

  /* — Itinéraire — */
  const [waypoints, setWaypoints] = useState([]);
  const [loop, setLoop] = useState(false);
  const [engine, setEngineState] = useState(() => { const e = loadRaw("engine2", "local"); return ["local", "brouter", "ors"].includes(e) ? e : "local"; });
  const setEngine = (e) => { setEngineState(e); try { localStorage.setItem("trailplanner.engine2", e); } catch { /* rien */ } };
  const [orsKey, setOrsKeyState] = useState(() => loadRaw("orsKey", ""));
  const setOrsKey = (k) => { setOrsKeyState(k); try { localStorage.setItem("trailplanner.orsKey", k); } catch { /* rien */ } };
  const [routeColor, setRouteColor] = useState(() => { const c = load("routeColor", ROUTE_COLOR); return COLORS.includes(c) ? c : ROUTE_COLOR; });
  useEffect(() => save("routeColor", routeColor), [routeColor]);
  const book = useRef(null);
  book.current ??= new Book();
  const { route, status: routeStatus, error: routeError, retry } = useRoute(waypoints, loop, engine, orsKey, book.current);
  /* Annuler / rétablir : chaque changement d'étapes est retenu */
  const hist = useRef({ past: [], future: [], last: { waypoints, loop }, mute: false });
  const [, bump] = useState(0);
  useEffect(() => {
    const h = hist.current;
    if (h.last.waypoints === waypoints && h.last.loop === loop) return;
    if (h.mute) h.mute = false; else { h.past = [...h.past.slice(-60), h.last]; h.future = []; }
    h.last = { waypoints, loop };
    bump((n) => n + 1);
  }, [waypoints, loop]);
  const travel = useCallback((from, to) => { const h = hist.current; const s = h[from].at(-1); if (!s) return; h[from] = h[from].slice(0, -1); h[to] = [...h[to], h.last]; h.mute = true; setWaypoints(s.waypoints); setLoop(s.loop); }, []);
  const undo = useCallback(() => travel("past", "future"), [travel]);
  const redo = useCallback(() => travel("future", "past"), [travel]);
  const [editTrack, setEditTrack] = useState(null); // tracé enregistré en cours de modification : { id, name, color }
  const addPoint = useCallback((p, where = "end") => setWaypoints((l) => {
    const w = { id: crypto.randomUUID(), lng: p.lng, lat: p.lat, ...(p.name ? { name: p.name } : {}) };
    if (where === "dest" && !l.length) return [{ ...w, dest: true }]; // arrivée choisie d'abord : le prochain point sera le départ
    return where === "start" || (l.length === 1 && l[0].dest) ? [w, ...l.map(({ dest, ...x }) => x)] : [...l, w];
  }), []);
  useEffect(() => { if (waypoints.length < 2 && loop) setLoop(false); }, [waypoints.length, loop]);

  /* — Dossiers, lieux et tracés — */
  const [folders, setFolders] = useState(() => { const f = load("folders", null); return Array.isArray(f) && f.length ? f : [DEFAULT_FOLDER]; });
  useEffect(() => save("folders", folders), [folders]);
  const lastFolder = useRef(loadRaw("lastFolder", "main"));
  const inFolder = useCallback(() => (folders.some((f) => f.id === lastFolder.current) ? lastFolder.current : folders[0].id), [folders]);
  const rememberFolder = (id) => { lastFolder.current = id; try { localStorage.setItem("trailplanner.lastFolder", id); } catch { /* rien */ } };
  const createFolder = useCallback((name) => { const id = crypto.randomUUID(); setFolders((l) => [...l, { id, name: name.slice(0, 40), color: COLORS[l.length % COLORS.length] }]); return id; }, []);
  useEffect(() => { // données absentes à l'ouverture : on remet la copie de secours, sans perdre ce qui vient d'être ajouté
    let on = true;
    recovered.then((r) => {
      if (!on) return;
      const join = (old) => (l) => [...l, ...old.filter((x) => !l.some((y) => y.id === x.id))];
      setFolders((l) => (Array.isArray(r.folders) ? join(r.folders)(l).map((f) => r.folders.find((x) => x.id === f.id) ?? f) : [...l]));
      setSpots((l) => (Array.isArray(r.spots) ? join(r.spots)(l) : [...l]));
      setTracks((l) => (Array.isArray(r.tracks) ? join(r.tracks)(l) : [...l]));
    });
    return () => { on = false; };
  }, []);
  const [spots, setSpots] = useState(() => { const s = load("spots", []); return Array.isArray(s) ? s : []; });
  useEffect(() => save("spots", spots), [spots]);
  const [tracks, setTracks] = useState(() => { const t = load("tracks", []); return Array.isArray(t) ? t : []; });
  const [guideId, setGuideId] = useState(() => load("guide", null)); // tracé suivi pendant la sortie
  useEffect(() => save("guide", guideId), [guideId]);
  const [routeHidden, setRouteHidden] = useState(false); // itinéraire en cours masqué depuis « Mes lieux »
  const hiddenFolders = useMemo(() => new Set(folders.filter((f) => f.hidden).map((f) => f.id)), [folders]);
  const folderOf = useCallback((x) => (folders.some((f) => f.id === x.folder) ? x.folder : folders[0].id), [folders]);
  const isShown = useCallback((x) => !x.hidden && !hiddenFolders.has(folderOf(x)), [hiddenFolders, folderOf]);
  /** Œil d'un lieu ou d'un tracé. Dans un dossier masqué, montrer un élément rouvre le dossier et laisse les autres masqués. */
  const toggleShown = (x) => {
    if (x.id === "route") { setRouteHidden((v) => !v); return; }
    const on = !isShown(x);
    const id = folderOf(x);
    const rest = on && hiddenFolders.has(id);
    const next = (l) => l.map((y) => (y.id === x.id ? { ...y, hidden: !on } : rest && folderOf(y) === id && !y.hidden ? { ...y, hidden: true } : y));
    setSpots(next); setTracks(next);
    if (rest) setFolders((l) => l.map((f) => (f.id === id ? { ...f, hidden: false } : f)));
  };
  const openTrack = obj?.kind === "track" && obj.id !== editTrack?.id ? tracks.find((t) => t.id === obj.id) : null;
  const trackRoute = useMemo(() => (openTrack ? buildRoute(openTrack.coords) : null), [openTrack]);
  useEffect(() => { try { localStorage.setItem("trailplanner.tracks", JSON.stringify(tracks)); } catch { notify("Espace du navigateur plein : ce tracé ne sera pas conservé. Exportez-le en GPX."); } }, [tracks, notify]);
  useEffect(() => setData("tracks", fc(tracks.filter((t) => (isShown(t) || t.id === guideId) && t.id !== openTrack?.id && t.id !== editTrack?.id).map((t) => line(t.coords, { ...traceColors(t.color), id: t.id })))), [tracks, isShown, guideId, openTrack, editTrack, setData]);
  /* Lieux associés : une copie du lieu est gardée avec le tracé ; mes lieux restent liés à l'original */
  const [routePlaces, setRoutePlaces] = useState([]);
  const openRoute = !!route && obj?.kind === "track" && (obj.id === "route" || obj.id === editTrack?.id);
  const hideRoute = routeHidden && !openRoute && panel !== "route" && guideId !== "route";
  useEffect(() => { if (!waypoints.length) setRouteHidden(false); }, [waypoints.length]);
  const live = useCallback((list) => (list ?? []).map((p) => { const o = p.spotId && spots.find((x) => x.id === p.spotId); return o ? { ...p, name: o.name, kind: o.kind, lng: o.lng, lat: o.lat, note: o.note } : p; }), [spots]);
  const refOf = (o) => { const sp = o.spot ?? (o.kind && !o.subclass ? o : null); return { id: crypto.randomUUID(), name: o.name ?? "", lng: o.lng, lat: o.lat, ...(sp ? { spotId: sp.id, kind: sp.kind } : { class: o.class, subclass: o.subclass, fid: o.fid ?? null, ele: o.ele ?? null, ...(o.tags ? { tags: o.tags } : {}) }) }; };
  const setTrackPlaces = useCallback((id, places) => setTracks((l) => l.map((t) => (t.id === id ? { ...t, places } : t))), []);
  const linkTo = (id, o) => {
    const t = id === "route" ? { name: "l'itinéraire en cours", places: routePlaces } : tracks.find((x) => x.id === id);
    const ref = refOf(o);
    const has = (t.places ?? []).some((p) => sameRef(p, ref));
    const next = has ? t.places.filter((p) => !sameRef(p, ref)) : [...(t.places ?? []), ref];
    if (id === "route") setRoutePlaces(next); else setTrackPlaces(id, next);
    notify(has ? `Retiré de ${id === "route" ? t.name : `« ${t.name} »`}.` : `Associé à ${id === "route" ? t.name : `« ${t.name} »`}.`);
  };
  const [adding, setAdding] = useState(null); // tracé que l'on complète depuis la carte (« route » : itinéraire en cours)
  const [opened, setOpened] = useState(() => new Set()); // tracés dépliés dans « Mes lieux »
  const changePlaces = useCallback((id, fn) => { if (id === "route") setRoutePlaces(fn); else setTracks((l) => l.map((t) => (t.id === id ? { ...t, places: fn(t.places ?? []) } : t))); }, []);
  const nameOf = (id) => (id === "route" ? "l'itinéraire en cours" : `« ${tracks.find((t) => t.id === id)?.name ?? "tracé"} »`);
  const putUnder = (id, ref) => {
    const had = (id === "route" ? routePlaces : tracks.find((t) => t.id === id)?.places ?? []).some((p) => sameRef(p, ref));
    if (!had) changePlaces(id, (l) => [...l, ref]);
    notify(had ? `Déjà dans ${nameOf(id)}.` : `Ajouté à ${nameOf(id)}.`);
  };
  /* Dépôt dans « Mes lieux » : sous un tracé, ou dans un dossier */
  const moveItem = (item, kind, id) => {
    if (kind === "track") {
      if (item.type === "spot") putUnder(id, refOf(spots.find((x) => x.id === item.id)));
      else if (item.from !== id) { changePlaces(item.from, (l) => l.filter((p) => p.id !== item.ref.id)); putUnder(id, { ...item.ref, id: crypto.randomUUID() }); }
      return;
    }
    if (item.type === "track") { setTracks((l) => l.map((t) => (t.id === item.id ? { ...t, folder: id } : t))); return; }
    if (item.type === "ref") {
      changePlaces(item.from, (l) => l.filter((p) => p.id !== item.ref.id));
      if (!item.ref.spotId) { // un lieu de la carte sorti d'un tracé devient l'un de mes lieux
        const o = item.ref;
        setSpots((l) => [...l, { id: crypto.randomUUID(), lng: o.lng, lat: o.lat, name: o.name || kindLabel(o), kind: guessKind(o), note: "", folder: id, createdAt: Date.now() }]);
        return;
      }
    }
    const spotId = item.type === "spot" ? item.id : item.ref.spotId;
    setSpots((l) => l.map((x) => (x.id === spotId ? { ...x, folder: id } : x)));
  };
  const [editing, setEditing] = useState(null);
  const [placing, setPlacing] = useState(null);
  const addSpot = useCallback((p, kind = "marker") => {
    const id = crypto.randomUUID();
    setSpots((l) => [...l, { id, lng: p.lng, lat: p.lat, name: p.name || `${spotKind(kind).label} ${l.filter((s) => s.kind === kind).length + 1}`, kind, note: "", folder: inFolder(), createdAt: Date.now() }]);
    setPlacing(null); setObj(null); setPanel("places"); setEditing(id);
  }, [inFolder]);

  /* — Création de la carte — */
  const optsRef = useRef(opts);
  const lifts = useRef(null);
  const flatRef = useRef(false);
  const quality = useRef(null);
  const setup3d = useCallback((map, on) => {
    if (on && !map.getLayer("lifts-3d")) { lifts.current ??= liftLayer(map); const before = map.getStyle().layers.find((l) => l.type === "symbol")?.id; map.addLayer(lifts.current, before); }
  }, []);
  useEffect(() => {
    const view = load("view", { center: [6.408, 45.064], zoom: 12.3 });
    const map = new maplibregl.Map({ container: el.current, style: composeStyle(optsRef.current, data.current), center: view.center, zoom: view.zoom, pitch: optsRef.current.relief3d ? 55 : 0, maxZoom: 19, maxPitch: 75, attributionControl: false, fadeDuration: 120, pixelRatio: Math.min(window.devicePixelRatio || 1, 2), dragRotate: true, aroundCenter: false }); // rotation : toujours dans le sens de la souris
    mapRef.current = map;
    tameCamera(map);
    steadyDrag(map);
    quality.current = adaptQuality(map, () => !!map.getTerrain());
    trailEvents.onPartial = (tile) => { try { map.refreshTiles("trails", [tile]); } catch { /* style en cours de changement */ } };
    let again = 0;
    trailEvents.onGrades = () => { clearTimeout(again); again = setTimeout(() => { try { map.refreshTiles("trails"); } catch { /* idem */ } }, 120); };
    offline.onMap = () => { try { map.refreshTiles("trails"); } catch { /* idem */ } };
    window.__map = map;
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), "bottom-right");
    map.on("style.load", () => { addImages(map).catch((e) => console.warn("[icônes]", e)); setup3d(map, optsRef.current.relief3d); farDetail(map); });
    map.on("load", () => setReady(true));
    map.on("moveend", () => save("view", { center: map.getCenter().toArray(), zoom: map.getZoom() }));
    map.on("error", (e) => { if (!/Failed to fetch|indisponible|Relief|Tuile|Abort|NetworkError|Load failed/i.test(`${e.error?.name} ${e.error?.message}`)) console.warn("[carte]", e.error?.message); });
    cellHooks.onData = onCell;
    offline.init();
    return () => { map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    save("layers", opts);
    const was = optsRef.current;
    if (was === opts) return;
    optsRef.current = opts;
    const map = mapRef.current;
    if (map.getLayer("lifts-3d")) { map.removeLayer("lifts-3d"); lifts.current = null; }
    const st = composeStyle(opts, data.current);
    map.setStyle(st, { diff: true });
    map.once("styledata", () => { addImages(map).catch(() => {}); farDetail(map); if (map.isStyleLoaded() || map.style) try { setup3d(map, opts.relief3d); } catch { /* style.load s'en charge */ } });
    if (flatRef.current) map.setTerrain(null); else map.setTerrain(opts.relief3d ? st.terrain : null);
    quality.current?.();
    if (opts.relief3d && !was.relief3d) map.easeTo({ pitch: 58, duration: 700 });
    if (!opts.relief3d && was.relief3d) map.easeTo({ pitch: 0, bearing: 0, duration: 500 });
  }, [opts, setup3d]);

  /* — Complément en ligne, gardé 30 jours : sources, cabanes, lignes électriques, pistes de ski — */
  const extraCells = useRef(new Map()); // case → objets ; une case relue remplace l'ancienne
  const extraTimer = useRef(0);
  const onCell = useCallback((kind, id, v, at) => {
    if (kind === "s") { setGrades(id, v); return; }
    if (kind === "d") { storeDetails(v, at); return; }
    extraCells.current.set(id, v);
    clearTimeout(extraTimer.current);
    extraTimer.current = setTimeout(() => {
      const all = new Map();
      for (const list of extraCells.current.values()) for (const f of list) all.set(f.id, f);
      setData("extra", fc([...all.values()]));
    }, 60);
  }, [setData]);
  const cells = useRef({ done: new Set(), busy: new Map() });
  const ensureExtras = useCallback(async ([w, s, e, n], kinds = ["m"]) => {
    const list = [];
    for (let x = Math.floor(w / CELL); x <= Math.floor(e / CELL); x++) for (let y = Math.floor(s / CELL); y <= Math.floor(n / CELL); y++) for (const k of kinds) list.push([k, x, y]);
    if (list.length > 40) return false;
    const { done, busy } = cells.current;
    let ok = true;
    for (const [k, x, y] of list) {
      const id = `${k}/${x},${y}`;
      if (done.has(id)) continue;
      if (!busy.has(id)) busy.set(id, readCell(k, x, y).then(() => { done.add(id); return true; }).catch(() => false).finally(() => busy.delete(id)));
      const job = busy.get(id);
      if (busy.size >= 3) ok = (await job) && ok; else job.then((r) => { ok = r && ok; });
    }
    return (await Promise.all(list.map(([k, x, y]) => busy.get(`${k}/${x},${y}`) ?? done.has(`${k}/${x},${y}`)))).every(Boolean) && ok;
  }, []);
  useEffect(() => {
    if (!ready) return undefined;
    const map = mapRef.current;
    let timer = 0;
    let coolUntil = 0;
    const run = async () => {
      if (map.getZoom() < 11.2 || Date.now() < coolUntil) return;
      const b = map.getBounds();
      const c = map.getCenter();
      const lim = (v, m, r) => Math.max(m - r, Math.min(m + r, v)); // en 3D, l'horizon est très loin
      const box = [lim(b.getWest(), c.lng, 0.35), lim(b.getSouth(), c.lat, 0.25), lim(b.getEast(), c.lng, 0.35), lim(b.getNorth(), c.lat, 0.25)];
      if (map.getZoom() >= 13) { const r = 0.06; ensureExtras([Math.max(box[0], c.lng - r * 1.4), Math.max(box[1], c.lat - r), Math.min(box[2], c.lng + r * 1.4), Math.min(box[3], c.lat + r)], ["d"]); }
      const ok = await ensureExtras(box, ["s", "m"]);
      if (!ok) { coolUntil = Date.now() + 15000; timer = setTimeout(run, 16000); }
    };
    const onMove = () => { clearTimeout(timer); timer = setTimeout(run, 600); };
    map.on("moveend", onMove);
    onMove();
    return () => { clearTimeout(timer); map.off("moveend", onMove); };
  }, [ready, ensureExtras]);

  /* — Interactions sur la carte — */
  const mode = draw ? "draw" : adding ? "add" : panel === "places" && placing ? "place" : panel === "route" && !obj ? "route" : "browse";
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const placingRef = useRef(placing);
  placingRef.current = placing;
  const addHere = useRef(null);
  addHere.current = (hit, lngLat) => { // lieu touché, ou nouveau repère à cet endroit
    if (hit) { putUnder(adding, refOf(hit)); return; }
    const sp = { id: crypto.randomUUID(), lng: lngLat.lng, lat: lngLat.lat, name: `Point ${spots.filter((x) => /^Point \d+$/.test(x.name)).length + 1}`, kind: "marker", note: "", folder: inFolder(), createdAt: Date.now() };
    setSpots((l) => [...l, sp]);
    putUnder(adding, refOf({ spot: sp, ...sp }));
  };
  const pickAt = useCallback((pt, linesToo = true) => {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const map = mapRef.current;
    const ask = (layers, r) => { const l = layers.filter((x) => map.getLayer(x)); return l.length ? map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers: l }) : []; };
    const f = ask(["results-dot", "linked-dot", ...POI_LAYERS], 9)[0];
    const at = map.unproject(pt).toArray();
    if (f) {
      const p = f.properties;
      const c = f.geometry.type === "Point" ? f.geometry.coordinates : at;
      return { name: p["name:fr"] ?? p.name ?? "", class: p.class, subclass: p.subclass ?? p.class, where: p.where, lng: c[0], lat: c[1], ele: p.ele != null ? Math.round(p.ele) : null, layer: /^(results|linked)/.test(f.layer.id) ? "poi" : f.sourceLayer ?? "poi", fid: p.fid ?? f.id ?? null, ...(p.tags ? { tags: JSON.parse(p.tags) } : {}) };
    }
    if (!linesToo) return null;
    const near = (list) => { // la ligne la plus proche du doigt
      let best = null;
      for (const x of list) {
        const parts = x.geometry.type === "MultiLineString" ? x.geometry.coordinates : x.geometry.type === "LineString" ? [x.geometry.coordinates] : [];
        for (const g of parts) for (let i = 1; i < g.length; i++) {
          const a = map.project(g[i - 1]); const b = map.project(g[i]);
          const l = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
          const t = l ? Math.max(0, Math.min(1, ((pt.x - a.x) * (b.x - a.x) + (pt.y - a.y) * (b.y - a.y)) / l)) : 0;
          const d = Math.hypot(a.x + t * (b.x - a.x) - pt.x, a.y + t * (b.y - a.y) - pt.y);
          if (!best || d < best.d) best = { d, f: x, g, at: [g[i - 1][0] + t * (g[i][0] - g[i - 1][0]), g[i - 1][1] + t * (g[i][1] - g[i - 1][1])] };
        }
      }
      return best;
    };
    const tr = near(ask(["tracks-line", "route-line"], touch ? 14 : 8));
    if (tr) return { kind: "track", id: tr.f.properties.id ?? "route" };
    const piste = near(ask(["piste-hit"], 6));
    const way = near(ask(WAY_LAYERS, 7).filter((x) => x.properties.brunnel !== "tunnel"));
    const lift = near(ask(LIFT_LAYERS, 8));
    if (piste && (!way || piste.d <= way.d + 4)) return { kind: "piste", id: piste.f.properties.fid, props: piste.f.properties, lng: piste.at[0], lat: piste.at[1] };
    const w = lift && (!way || lift.d < way.d) ? lift : way;
    if (w) { const p = w.f.properties; return { kind: "way", class: p.class, subclass: p.subclass, surface: p.surface, mtb_scale: p.mtb_scale, coords: w.g, lng: w.at[0], lat: w.at[1] }; }
    const area = ask(PISTE_LAYERS.slice(1), 1)[0];
    if (area) return { kind: "piste", id: area.properties.fid, props: area.properties, lng: at[0], lat: at[1] };
    return null;
  }, []);
  const select = useCallback((hit) => {
    if (hit?.kind === "piste") {
      const all = wholePiste(hit.id, data.current.extra.features.filter((f) => f.properties.kind === "piste"));
      setObj({ ...hit, coords: all?.coords ?? null });
    } else setObj(hit);
  }, []);
  useEffect(() => {
    if (!ready) return undefined;
    const map = mapRef.current;
    const click = (e) => {
      const m = modeRef.current;
      if (m === "draw") return;
      if (m === "add") { addHere.current(pickAt(e.point, false), e.lngLat); return; }
      if (m === "place") { addSpot(e.lngLat, placingRef.current); return; }
      if (m === "route" && menuOpen.current) { setStopMenu(null); return; }
      if (m === "route") { const hit = pickAt(e.point, false); if (!insertOnLine.current(e, hit)) addPoint(hit ?? e.lngLat); return; }
      setLayersOpen(false);
      const hit = pickAt(e.point);
      if (hit) select(hit); else drop(e.lngLat); // rien de précis sous le doigt : on décrit le terrain
    };
    const drop = (lngLat) => { if (modeRef.current === "browse" || modeRef.current === "route") setObj({ name: "", class: "point", subclass: "point", lng: lngLat.lng, lat: lngLat.lat }); };
    let start = null;
    const ctxDown = (e) => { start = e.point; };
    const ctx = (e) => { if (!start || start.dist(e.point) < 5) drop(e.lngLat); };
    let press = 0;
    const ts = (e) => { clearTimeout(press); if (e.points.length === 1) press = setTimeout(() => { if (!holding.current) drop(e.lngLat); press = 0; }, 550); };
    const te = () => clearTimeout(press);
    let raf = 0;
    let ahead = 0;
    const hover = (e) => { if (modeRef.current !== "browse" || raf) return; raf = requestAnimationFrame(() => { raf = 0; if (mapRef.current && !map.isMoving()) {
      const hit = pickAt(e.point);
      map.getCanvas().style.cursor = hit ? "pointer" : "";
      clearTimeout(ahead);
      if (hit?.fid && !hit.kind && !knownTags(hit.fid)?.live) ahead = setTimeout(() => fetchTags(hit.fid).catch(() => {}), 180); // la fiche sera prête au clic
    } }); };
    const evs = [["click", click], ["mousedown", ctxDown], ["contextmenu", ctx], ["touchstart", ts], ["touchmove", te], ["touchend", te], ["touchcancel", te], ["mousemove", hover]];
    evs.forEach(([k, f]) => map.on(k, f));
    return () => { clearTimeout(press); evs.forEach(([k, f]) => map.off(k, f)); };
  }, [ready, addSpot, addPoint, pickAt, select]);
  useEffect(() => { const c = mapRef.current?.getCanvas(); if (c) c.style.cursor = mode === "browse" ? "" : "crosshair"; }, [mode]);

  /* — Tracé d'un rectangle et découpage en feuilles : la carte repasse à plat, sinon la zone serait déformée — */
  const flatView = !!draw || panel === "print";
  flatRef.current = flatView;
  useEffect(() => {
    if (!ready || !flatView) return undefined;
    const map = mapRef.current;
    const back = { pitch: map.getPitch(), bearing: map.getBearing() };
    if (back.pitch < 1 && Math.abs(back.bearing) < 1 && !map.getTerrain()) return undefined;
    map.stop(); map.setTerrain(null); map.jumpTo({ pitch: 0, bearing: 0 });
    return () => { if (!mapRef.current) return; if (optsRef.current.relief3d) map.setTerrain({ source: "dem3d", exaggeration: 1.2 }); map.easeTo({ ...back, duration: 600 }); };
  }, [ready, flatView]);
  useEffect(() => {
    if (!ready || !draw) return undefined;
    const map = mapRef.current;
    map.dragPan.disable(); map.touchZoomRotate.disable(); map.dragRotate.disable(); map.boxZoom.disable();
    let a = null;
    const box = (p, q) => ({ west: Math.min(p.lng, q.lng), east: Math.max(p.lng, q.lng), south: Math.min(p.lat, q.lat), north: Math.max(p.lat, q.lat) });
    const show = (z) => setData("zone", { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [rectRing(z)] } });
    const down = (e) => { if (e.originalEvent.button > 0) return; e.preventDefault(); a = { point: e.point, lngLat: e.lngLat }; };
    const move = (e) => { if (a) show(box(a.lngLat, e.lngLat)); };
    const up = (e) => {
      if (!a) return;
      const first = a; a = null;
      if (Math.abs(first.point.x - e.point.x) < 14 || Math.abs(first.point.y - e.point.y) < 14) return;
      const z = box(first.lngLat, e.lngLat);
      if (draw === "print") setPrintZone(z); else setOffZone(z);
      setDraw(null);
    };
    const evs = [["mousedown", down], ["mousemove", move], ["mouseup", up], ["touchstart", down], ["touchmove", move], ["touchend", up]];
    evs.forEach(([k, f]) => map.on(k, f));
    return () => {
      evs.forEach(([k, f]) => map.off(k, f));
      map.dragPan.enable(); map.touchZoomRotate.enable(); map.dragRotate.enable(); map.boxZoom.enable();
    };
  }, [ready, draw, setData]);

  /* — Repères déplaçables (étapes, lieux, position) — */
  const markers = useRef(new Map());
  const syncMarkers = useCallback((prefix, items) => {
    const map = mapRef.current;
    if (!map) return;
    const keep = new Set(items.map((i) => prefix + i.id));
    for (const [k, m] of markers.current) if (k.startsWith(prefix) && !keep.has(k)) { m.remove(); markers.current.delete(k); }
    for (const it of items) {
      const k = prefix + it.id;
      markers.current.get(k)?.remove();
      const node = document.createElement("div");
      node.className = it.className;
      node.innerHTML = it.html ?? "";
      if (it.style) node.style.cssText = it.style;
      if (it.title) node.title = it.title;
      const m = new maplibregl.Marker({ element: node, draggable: !!it.onMove, anchor: it.anchor ?? "center", offset: it.offset ?? [0, 0] }).setLngLat([it.lng, it.lat]).addTo(map);
      let dragged = false;
      if (it.onDrag) m.on("drag", () => it.onDrag(m.getLngLat()));
      if (it.onMove) { m.on("dragstart", () => { dragged = true; document.body.classList.add("is-map-drag"); it.onStart?.(node);
        // relâché hors de la carte ou de la fenêtre : le déplacement se termine quand même
        window.addEventListener("mouseup", (ev) => { if (!map.getContainer().contains(ev.target)) map.getCanvas().dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: ev.clientX, clientY: ev.clientY })); }, { once: true, capture: true });
      }); m.on("dragend", () => { document.body.classList.remove("is-map-drag"); const p = m.getLngLat(); it.onMove(p); setTimeout(() => { dragged = false; }, 0); }); }
      node.addEventListener("click", (e) => { e.stopPropagation(); if (!dragged) it.onClick?.(); });
      markers.current.set(k, m);
    }
  }, []);
  /* — Tracé modifiable à la main : on tire la ligne ou un point, le chemin se recalcule sous le doigt — */
  const now = useRef({});
  now.current = { waypoints, loop, route, engine, color: editTrack?.color ?? routeColor, spots, isShown };
  const holding = useRef(null); // geste en cours
  const menuOpen = useRef(false);
  const redraw = useCallback(() => { const { route: r, color } = now.current; setData("route", r ? line(r.coordinates, traceColors(color)) : EMPTY); setData("km", r ? kmFeatures(r.coordinates, color) : EMPTY); }, [setData]);
  const startEditing = useCallback((target, node) => {
    const { waypoints: wps, loop: lp, route: r, engine: e, color } = now.current;
    if (!r || r.cuts.length !== wps.length + (lp ? 1 : 0)) return null;
    setStopMenu(null);
    setData("km", EMPTY);
    const look = traceColors(color);
    return liveEdit({ wps, loop: lp, route: r, target, book: book.current, engine: e, onDraw: (coords, d) => {
      setData("route", line(coords, look));
      const gap = d - r.distance;
      node.dataset.tip = `${fmtDist(d)}${Math.abs(gap) >= 10 ? ` (${gap > 0 ? "+" : "−"}${fmtDist(Math.abs(gap))})` : ""}`;
    } });
  }, [setData]);
  /** Lâché sur un lieu de la carte ou sur l'un des miens : l'étape prend sa place et son nom */
  const placeUnder = useCallback((p) => {
    const map = mapRef.current;
    const pt = map.project([p.lng, p.lat]);
    const sp = now.current.spots.filter(now.current.isShown).find((x) => { const q = map.project([x.lng, x.lat]); return Math.hypot(q.x - pt.x, q.y - pt.y) < 15; });
    const hit = sp ?? pickAt(pt, false);
    return hit?.name ? { lng: hit.lng, lat: hit.lat, name: hit.name } : null;
  }, [pickAt]);
  const lineUnder = useCallback((lngLat, px) => {
    const r = now.current.route;
    if (!r || r.cuts.length !== now.current.waypoints.length + (now.current.loop ? 1 : 0)) return null;
    const map = mapRef.current;
    const g = nearestOn(r.coordinates, lngLat);
    const metres = (px * 78271.517 * Math.cos((lngLat.lat * Math.PI) / 180)) / 2 ** map.getZoom();
    if (!(g.d <= metres)) return null;
    let leg = r.cuts.findIndex((c, i) => i && g.i < c) - 1;
    if (leg < 0) leg = r.cuts.length - 2;
    return { ...g, leg };
  }, []);
  const insertOnLine = useRef(null);
  insertOnLine.current = (e, hit) => { // un simple clic sur le tracé y pose un point de passage
    const g = lineUnder(e.lngLat, e.originalEvent.pointerType === "touch" || "ontouchstart" in window ? 16 : 9);
    if (!g) return false;
    const live = startEditing(g, document.createElement("i"));
    if (!live) return false;
    setWaypoints(live.end({ lng: g.point[0], lat: g.point[1] }, hit?.name ? { lng: hit.lng, lat: hit.lat, name: hit.name } : null));
    return true;
  };
  useEffect(() => {
    if (!ready || mode !== "route") return undefined;
    const map = mapRef.current;
    const box = map.getCanvasContainer();
    const node = document.createElement("div");
    node.className = "grab";
    const knob = new maplibregl.Marker({ element: node });
    let shown = false;
    const show = (c) => { knob.setLngLat(c); if (!shown) { knob.addTo(map); shown = true; } };
    const hide = () => { if (shown) { knob.remove(); shown = false; } map.getCanvas().style.cursor = "crosshair"; };
    const where = (ev) => { const r = box.getBoundingClientRect(); const t = ev.touches?.[0] ?? ev; return map.unproject([t.clientX - r.left, t.clientY - r.top]); };
    let raf = 0; let hold = 0;
    const hover = (e) => {
      if (holding.current || raf) return;
      const onMarker = e.originalEvent.target?.closest?.(".maplibregl-marker, .maplibregl-popup");
      raf = requestAnimationFrame(() => { raf = 0; if (holding.current) return; const g = !onMarker && !map.isMoving() && lineUnder(e.lngLat, 10); if (g) { node.dataset.tip = "Tirez pour passer ailleurs"; show(g.point); map.getCanvas().style.cursor = "grab"; } else hide(); });
    };
    const grab = (g, at, touch) => {
      const live = startEditing(g, node);
      if (!live) return;
      let last = null; let moved = false;
      show(g.point); node.classList.add("is-on"); node.dataset.tip = "";
      document.body.classList.add("is-dragging", "is-map-drag");
      const move = (ev) => {
        if (ev.touches?.length > 1) { stop(false); return; }
        const t = ev.touches?.[0] ?? ev;
        if (!moved && Math.hypot(t.clientX - at.x, t.clientY - at.y) < 4) return;
        moved = true; ev.preventDefault();
        last = where(ev); knob.setLngLat(last); live.move({ lng: last.lng, lat: last.lat });
      };
      const stop = (ok) => {
        holding.current = null;
        for (const [k, f] of evs) window.removeEventListener(k, f, true);
        document.body.classList.remove("is-dragging", "is-map-drag"); node.classList.remove("is-on"); hide();
        if (touch) map.dragPan.enable();
        if (ok && moved) { const p = { lng: last.lng, lat: last.lat }; setWaypoints(live.end(p, placeUnder(p))); } else { live.cancel(); redraw(); }
      };
      const up = () => stop(true);
      const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); stop(false); } };
      const evs = touch ? [["touchmove", move], ["touchend", up], ["touchcancel", () => stop(false)]] : [["mousemove", move], ["mouseup", up], ["keydown", key]];
      for (const [k, f] of evs) window.addEventListener(k, f, { capture: true, passive: false });
      holding.current = { stop };
    };
    const down = (e) => {
      if (e.originalEvent.button || e.originalEvent.target?.closest?.(".maplibregl-marker, .maplibregl-popup")) return;
      const g = lineUnder(e.lngLat, 10);
      if (g) { e.preventDefault(); grab(g, { x: e.originalEvent.clientX, y: e.originalEvent.clientY }, false); }
    };
    // au doigt : un court appui sur la ligne la saisit, sinon le geste déplace la carte
    const touch = (e) => {
      clearTimeout(hold);
      if (e.points.length !== 1 || e.originalEvent.target?.closest?.(".maplibregl-marker, .maplibregl-popup")) return;
      const g = lineUnder(e.lngLat, 18);
      if (!g) return;
      const t = e.originalEvent.touches[0]; const at = { x: t.clientX, y: t.clientY };
      hold = setTimeout(() => { map.dragPan.disable(); navigator.vibrate?.(12); grab(g, at, true); }, 190);
    };
    const release = () => clearTimeout(hold);
    const list = [["mousemove", hover], ["mousedown", down], ["touchstart", touch], ["touchmove", release], ["touchend", release], ["mouseout", () => { if (!holding.current) hide(); }]];
    list.forEach(([k, f]) => map.on(k, f));
    const key = (ev) => {
      if (!(ev.ctrlKey || ev.metaKey) || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
      const k = ev.key.toLowerCase();
      if (k === "z" || k === "y") { ev.preventDefault(); if (k === "y" || ev.shiftKey) redo(); else undo(); }
    };
    window.addEventListener("keydown", key);
    return () => { clearTimeout(hold); cancelAnimationFrame(raf); holding.current?.stop(false); knob.remove(); list.forEach(([k, f]) => map.off(k, f)); window.removeEventListener("keydown", key); };
  }, [ready, mode, startEditing, lineUnder, placeUnder, redraw, undo, redo]);

  const [stopMenu, setStopMenu] = useState(null); // point touché sur la carte
  menuOpen.current = !!stopMenu;
  useEffect(() => {
    if (!ready) return;
    const names = stopLabels(waypoints, loop);
    let live = null;
    syncMarkers("w:", (hideRoute ? [] : waypoints).map((w, i) => {
      const { kind, n, label } = names[i];
      const flag = kind === "is-end";
      return {
        ...w, title: label, className: kind === "is-start" ? "wpt wpt--start" : flag ? "wpt-flag" : kind === "is-via" ? "wpt wpt--via" : "wpt", html: flag ? FLAG : String(n),
        ...(flag ? { anchor: "bottom-left", offset: [-4, 2] } : {}),
        onStart: (node) => { live = startEditing({ move: i }, node); },
        onDrag: (p) => live?.move({ lng: p.lng, lat: p.lat }),
        onMove: (p) => {
          const at = { lng: p.lng, lat: p.lat };
          if (live) setWaypoints(live.end(at, placeUnder(at)));
          else setWaypoints((l) => l.map((x) => (x.id === w.id ? { id: x.id, ...at, ...(x.dest ? { dest: true } : {}) } : x)));
          live = null;
        },
        onClick: () => setStopMenu((id) => (id === w.id ? null : w.id)),
      };
    }));
  }, [ready, waypoints, loop, hideRoute, syncMarkers, startEditing, placeUnder]);
  useEffect(() => { setStopMenu(null); }, [waypoints, mode]);
  useEffect(() => { // choix proposés pour un point : partir d'ici, arriver ici, retirer
    const i = waypoints.findIndex((w) => w.id === stopMenu);
    if (!ready || i < 0) return undefined;
    const w = waypoints[i];
    const n = waypoints.length;
    const bare = ({ via, ...x }) => x;
    const keepLegs = () => { const { route: r, engine: e } = now.current; if (!r || !loop) return; for (let l = 0; l < n; l++) { const [a, b] = [waypoints[l], waypoints[(l + 1) % n]]; const leg = book.current.get(a, b, e, l === n - 1); if (leg) { book.current.put(a, b, e, false, leg); book.current.put(a, b, e, true, leg); } } };
    const items = [
      loop && i > 0 && ["from", "Démarrer la boucle ici", () => { keepLegs(); setWaypoints([bare(w), ...waypoints.slice(i + 1), ...waypoints.slice(0, i)]); }],
      !loop && i > 0 && i < n - 1 && ["from", "Partir d'ici", () => setWaypoints([bare(w), ...waypoints.slice(i + 1)])],
      !loop && i > 0 && i < n - 1 && ["check", "Arriver ici", () => setWaypoints([...waypoints.slice(0, i), bare(w)])],
      w.via && i > 0 && (loop || i < n - 1) && ["to", "En faire une étape", () => setWaypoints(waypoints.map((x) => (x === w ? bare(w) : x)))],
      ["trash", "Retirer ce point", () => setWaypoints(waypoints.filter((x) => x !== w))],
    ].filter(Boolean);
    const el2 = document.createElement("div");
    el2.className = "stopmenu";
    const title = document.createElement("b"); title.textContent = stopLabels(waypoints, loop)[i].label; el2.append(title);
    for (const [, text, act] of items) { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.addEventListener("click", (e) => { e.stopPropagation(); setStopMenu(null); act(); }); el2.append(b); }
    const pop = new maplibregl.Popup({ offset: 18, closeButton: false, closeOnClick: false, focusAfterOpen: false }).setLngLat([w.lng, w.lat]).setDOMContent(el2).addTo(mapRef.current);
    return () => pop.remove();
  }, [ready, stopMenu, waypoints, loop]);
  useEffect(() => {
    if (!ready) return;
    syncMarkers("s:", spots.filter((s) => isShown(s) || s.id === editing || s.id === obj?.spot?.id).map((s) => ({
      ...s, title: s.name, ...(obj?.spot?.id === s.id || editing === s.id
        ? { className: "ping ping--mine", anchor: "bottom", offset: [0, 2], style: `--pin:${spotKind(s.kind).color}`, html: `${pinSvg}<span class="ping__in">${glyphSvg(spotKind(s.kind).glyph)}</span>${s.name ? `<span class="ping__name">${safe(s.name)}</span>` : ""}` }
        : { className: "spot", style: `background:${spotKind(s.kind).color}`, html: glyphSvg(spotKind(s.kind).glyph) }),
      onMove: (p) => setSpots((l) => l.map((x) => (x.id === s.id ? { ...x, lng: p.lng, lat: p.lat } : x))),
      onClick: () => { if (modeRef.current === "add") addHere.current({ spot: s, ...s }); else if (modeRef.current === "route") addPoint(s); else setObj({ name: s.name, class: "spot", subclass: "spot", lng: s.lng, lat: s.lat, spot: s }); },
    })));
  }, [ready, spots, isShown, editing, obj, syncMarkers, addPoint]);
  /* Lieu choisi : une épingle dont la pointe touche l'endroit exact, avec le pictogramme du lieu */
  useEffect(() => {
    if (!ready) return;
    const place = obj && !obj.kind && !obj.spot ? obj : null;
    const icon = place && !POINT_KINDS.has(place.subclass) ? iconFor(place) : null;
    syncMarkers("o:", place ? [{
      id: "o", lng: place.lng, lat: place.lat, className: `ping ${icon ? "" : "ping--free"}`, anchor: "bottom", offset: [0, 2],
      html: `${pinSvg}<span class="ping__in">${icon ? symbolSvg(icon) : "<i></i>"}</span>${place.name ? `<span class="ping__name">${safe(place.name)}</span>` : ""}`,
    }] : []);
    setData("highlight", obj?.kind === "way" || obj?.kind === "piste" ? (obj.coords ? line(obj.coords) : EMPTY) : EMPTY);
  }, [ready, obj, syncMarkers, setData]);
  const showWay = useCallback((coords) => setData("highlight", line(coords)), [setData]);
  const hoverAt = useCallback((c) => syncMarkers("h:", c ? [{ id: "h", lng: c[0], lat: c[1], className: "hoverdot" }] : []), [syncMarkers]);

  /* Lieux associés au tracé affiché (mes lieux ont déjà leur repère, sauf dossier masqué) */
  const shownPlaces = live([...(route && !hideRoute ? routePlaces : []), ...tracks.filter((t) => t === openTrack || isShown(t)).flatMap((t) => t.places ?? [])]).filter((p, i, l) => l.findIndex((x) => sameRef(x, p)) === i);
  const linkedKey = JSON.stringify(shownPlaces.map((p) => [p.id, p.lng, p.lat, p.name, p.kind]));
  useEffect(() => {
    const seen = new Set(spots.filter(isShown).map((x) => x.id));
    setData("linked", fc(shownPlaces.filter((p) => !p.spotId || !seen.has(p.spotId)).map((p) => point(p.lng, p.lat, { name: p.name || kindLabel(p), class: p.class ?? "", subclass: p.subclass ?? "", fid: p.fid ?? null, icon: (!p.kind && iconFor(p)) || "", ...(p.tags ? { tags: JSON.stringify(p.tags) } : {}) }))));
  }, [linkedKey, spots, isShown, setData]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestPlaces = useCallback(async (coords) => {
    const z = bboxOf(coords);
    const b = [z.west - 0.005, z.south - 0.005, z.east + 0.005, z.north + 0.005];
    const thin = coords.length > 1500 ? coords.filter((_, i) => i % Math.ceil(coords.length / 1500) === 0) : coords;
    await Promise.race([ensureExtras(b, ["m"]), new Promise((r) => setTimeout(r, 6000))]);
    const pois = await poisNear(b, ["drinking_water", "water_point", "fountain", "alpine_hut", "wilderness_hut", "shelter", "camp_site", "camp_pitch", "viewpoint", "picnic_site", "restaurant", "cafe", "station", "parking", "attraction", "toilets"], [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], 3000).catch(() => []);
    const more = data.current.extra.features.filter((f) => f.properties.kind === "poi" && f.geometry.type === "Point").map((f) => ({ ...f.properties, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
    const seen = new Set();
    const list = [...spots.map((x) => ({ ref: refOf(x), max: 1500 })), ...[...pois, ...more].map((p) => ({ ref: { ...refOf(p), name: p.name ?? "" }, max: NEARBY_M }))]
      .filter(({ ref }) => { const k = ref.spotId ?? ref.fid; if (seen.has(k)) return false; seen.add(k); return true; })
      .map(({ ref, max }) => ({ ref, max, ...along(thin, ref) })).filter((x) => x.off <= x.max);
    return list.sort((a, b2) => a.at - b2.at).map((x) => x.ref);
  }, [ensureExtras, spots]); // eslint-disable-line react-hooks/exhaustive-deps
  const openRef = (p) => { const o = p.spotId && spots.find((x) => x.id === p.spotId); flyTo(p.lng, p.lat, 14.5); setObj(o ? { name: o.name, class: "spot", subclass: "spot", lng: o.lng, lat: o.lat, spot: o } : { ...p, id: undefined, kind: undefined, class: p.class ?? "spot", subclass: p.subclass ?? "result", layer: "poi" }); };
  const placeWpt = (p) => ({ lat: p.lat, lng: p.lng, name: p.name || kindLabel(p), desc: p.note ?? "", sym: p.kind ? spotKind(p.kind).gpx : GPX_SYM[/water|spring|fountain/.test(p.subclass) ? "water" : /camp/.test(p.subclass) ? "bivouac" : /hut|shelter/.test(p.subclass) ? "refuge" : "viewpoint"], type: p.kind ? spotKind(p.kind).label : kindLabel(p) });

  const loadGrades = useCallback((b) => ensureExtras(b, ["s"]), [ensureExtras]);
  /* Le tracé affiché en grand : celui qu'on ouvre, sinon l'itinéraire en cours */
  const shown = trackRoute ?? (hideRoute ? null : route);
  const shownColor = openTrack ? openTrack.color : editTrack?.color ?? routeColor;
  useEffect(() => { setData("route", shown ? line(shown.coordinates, { ...traceColors(shownColor), id: openTrack?.id ?? "route" }) : EMPTY); setData("km", shown ? kmFeatures(shown.coordinates, shownColor) : EMPTY); }, [shown, shownColor, openTrack?.id, setData]);
  useEffect(() => { // lit d'avance les chemins autour de la vue : le premier calcul est alors immédiat
    if (!ready || panel !== "route" || engine !== "local") return undefined;
    const map = mapRef.current;
    const go = () => { if (map.getZoom() < 12.3 || map.getPitch() > 30) return; const b = map.getBounds(); warm([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]); };
    go();
    map.on("moveend", go);
    return () => map.off("moveend", go);
  }, [ready, panel, engine]);

  useEffect(() => {
    const show = panel === "maps" ? off.regions : [];
    const feats = show.map((r) => ({ type: "Feature", properties: { focus: r.id === focusRegion?.id }, geometry: { type: "MultiPolygon", coordinates: ringsOf(r).map((x) => [[...x, x[0]]]) } }));
    if (panel === "maps" && focusRegion && !off.regions.some((r) => r.id === focusRegion.id)) feats.push({ type: "Feature", properties: { focus: true }, geometry: { type: "MultiPolygon", coordinates: ringsOf(focusRegion).map((x) => [[...x, x[0]]]) } });
    setData("regions", fc(feats));
  }, [panel, off.regions.length, focusRegion, setData]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || panel !== "maps") return undefined;
    const map = mapRef.current;
    const upd = () => { const c = map.getCenter(); setHere(map.getZoom() >= 6 ? regionsAt(c.lng, c.lat) : []); };
    upd();
    map.on("moveend", upd);
    return () => map.off("moveend", upd);
  }, [ready, panel]);

  /* — Navigation — */
  const wide = () => window.innerWidth > 760;
  const pad = useCallback(() => (wide() ? { left: 470, top: 60, right: 90, bottom: 60 } : { left: 34, right: 64, top: 70, bottom: Math.round(window.innerHeight * 0.46) + 110 }), []);
  /* En 3D, MapLibre change le zoom quand le relief d'arrivée se charge : on le rétablit, sauf si l'utilisateur a bougé */
  const settle = useCallback((zoom) => {
    const m = mapRef.current;
    if (!m.getTerrain()) return;
    let moved = false;
    const user = (e) => { if (e.originalEvent) moved = true; };
    m.on("movestart", user);
    const check = () => { m.off("movestart", user); if (!moved && mapRef.current && Math.abs(m.getZoom() - zoom) > 0.25) m.easeTo({ zoom, duration: 400 }); };
    m.once("moveend", () => setTimeout(() => m.once("idle", check), 50));
  }, []);
  const flyTo = useCallback((lng, lat, zoom) => { const m = mapRef.current; settle(Math.max(m.getZoom(), zoom)); m.flyTo({ center: [lng, lat], zoom: Math.max(m.getZoom(), zoom), offset: wide() ? [190, 0] : [0, -window.innerHeight * 0.22], duration: 900 }); }, [settle]);
  const fit = useCallback((coords, maxZoom = 15.5) => { const b = bboxOf(coords); mapRef.current.fitBounds([[b.west, b.south], [b.east, b.north]], { padding: pad(), maxZoom, duration: 900 }); }, [pad]);
  const getView = useCallback(() => { const m = mapRef.current; const c = m.getCenter().toArray(); const b = m.getBounds(); const r = m.getPitch() > 20 ? 0.12 : 9; return { center: c, extras: () => data.current.extra.features, prepare: () => ensureExtras([c[0] - 0.3, c[1] - 0.22, c[0] + 0.3, c[1] + 0.22], ["m"]), bounds: [Math.max(b.getWest(), c[0] - r), Math.max(b.getSouth(), c[1] - r), Math.min(b.getEast(), c[0] + r), Math.min(b.getNorth(), c[1] + r)] }; }, [ensureExtras]);
  const showResults = useCallback((list, frame) => {
    setData("results", fc(list.map((r) => point(r.lng, r.lat, { name: r.name, class: r.class, subclass: r.subclass, fid: r.fid, where: r.where, ...(r.tags ? { tags: typeof r.tags === "string" ? r.tags : JSON.stringify(r.tags) } : {}), icon: iconFor(r) ?? "" }))));
    if (!frame || !list.length) return;
    const b = mapRef.current.getBounds();
    if (list.filter((r) => b.contains([r.lng, r.lat])).length < Math.min(3, list.length)) fit([mapRef.current.getCenter().toArray(), ...list.slice(0, 6).map((r) => [r.lng, r.lat])], 14);
  }, [setData, fit]);
  const searchMemo = useRef({});
  const panelRef = useRef(null);
  panelRef.current = panel;
  const searchResults = useCallback((list, frame) => { if (panelRef.current === "search") showResults(list, frame); }, [showResults]); // une recherche fermée n'affiche plus rien
  const onUserMove = useCallback((fn) => { const m = mapRef.current; const h = (e) => { if (e.originalEvent) fn(); }; m.on("moveend", h); return () => m.off("moveend", h); }, []);
  const pickResult = useCallback((r) => {
    if (typeof r.tags === "string") r = { ...r, tags: JSON.parse(r.tags) };
    if (r.bbox) { const [s, n, w, e] = r.bbox; if (e - w > 0.03) fit([[w, s], [e, n]], 15); else flyTo(r.lng, r.lat, 14.5); } else flyTo(r.lng, r.lat, 14.5);
    setObj(r);
  }, [fit, flyTo]);
  const togglePanel = (p) => { setAdding(null); setObj(null); setLayersOpen(false); setPlacing(null); setDraw(null); setEditing(null); hoverAt(null); if (p !== "search" || panel === "search") { showResults([]); searchMemo.current = {}; } setPanel((c) => (c === p && !obj ? null : p)); };
  const closePanel = () => { setAdding(null); setPanel(null); setPlacing(null); setDraw(null); setEditing(null); showResults([]); searchMemo.current = {}; hoverAt(null); };
  const closeObj = () => { setAdding(null); setObj(null); hoverAt(null); };

  /* — GPS : position, suivi de la carte, tracé suivi, sortie enregistrée — */
  const g = useGps((s) => ({ status: s.status, live: !!s.fix, rec: s.rec?.id, paused: s.rec?.paused, done: s.rec?.done })); // jamais la position : elle change chaque seconde
  const [follow, setFollow] = useState(0); // 0 libre, 1 carte centrée sur moi, 2 carte orientée dans le sens de marche
  const offset = useCallback(() => { if (wide()) return [150, 0]; const h = document.querySelector(".panel")?.offsetHeight ?? 0; return [0, h ? 40 - (h + 80) / 2 + 20 : 0]; }, []);
  const locate = () => {
    haptic();
    if (g.status === "denied" && native) { native.send("settings"); return; }
    gps.start();
    if (follow === 0) setFollow(1);
    else if (follow === 1 && g.live) { gps.compass(); setFollow(2); }
    else { setFollow(1); mapRef.current.easeTo({ bearing: 0, duration: 450 }); }
  };
  useEffect(() => {
    if (g.status === "denied") { setFollow(0); if (panel !== "outing") notify(native ? "Localisation refusée. Autorisez-la dans Réglages, TrailPlanner." : "Localisation refusée. Autorisez-la pour cette page dans les réglages du navigateur."); }
    if (g.status === "unsupported") { setFollow(0); if (panel !== "outing") notify("Ce navigateur ne donne pas la position à un fichier ouvert directement."); }
  }, [g.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const guideTrack = guideId === "route" ? null : tracks.find((t) => t.id === guideId);
  const guideRoute = useMemo(() => (guideTrack ? buildRoute(guideTrack.coords) : guideId === "route" ? route : null), [guideTrack, guideId, route]);
  const guide = guideRoute && { name: guideTrack?.name ?? editTrack?.name ?? "Itinéraire en cours", color: guideTrack?.color ?? shownColor };
  const startFollow = (id) => { haptic("medium"); setGuideId(id); setObj(null); setPanel("outing"); gps.start(); setFollow(1); };
  const finishOuting = async () => {
    const { rec } = gps.getSnapshot();
    if (!rec) return;
    if (rec.pts.length < 2 || rec.dist < 20) { if (window.confirm("Aucun déplacement enregistré. Abandonner cette sortie ?")) gps.clear(); return; }
    gps.pause();
    const time = Math.round(recTime(gps.getSnapshot().rec) / 1000);
    let coords = rec.pts.map(([x, y, z]) => [x, y, z ?? 0]);
    try { coords = await drape(coords, 1e9); } catch { /* sans relief sous la main, on garde les altitudes du GPS */ }
    const r = buildRoute(coords);
    const id = crypto.randomUUID();
    const day = new Date(rec.start).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
    setTracks((l) => [{ id, name: `Sortie du ${day}`, color: "#1565E0", coords: round(r.coordinates), distance: rec.dist, ascent: r.ascent, descent: r.descent, loop: false, places: [], folder: inFolder(), createdAt: rec.start, time, times: rec.pts.map((p) => Math.round(p[3] / 1000)) }, ...l]);
    gps.clear(); setFollow(0); setGuideId(null);
    haptic("success"); fit(coords); setPanel("places"); setObj({ kind: "track", id }); notify("Sortie enregistrée dans Mes lieux.");
  };
  useEffect(() => { const f = (e) => { setObj(null); setPanel("places"); importGpx(e.detail); }; window.addEventListener("trail-file", f); native?.send("ready"); return () => window.removeEventListener("trail-file", f); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const routeFrom = (o) => { addPoint(o, "start"); showResults([]); setObj(null); setPanel("route"); };
  const routeTo = (o) => { const { fix } = gps.getSnapshot(); const me = fix && { lng: fix.lng, lat: fix.lat }; if (!waypoints.length && me) addPoint({ ...me, name: "Ma position" }); addPoint(o, me || waypoints.length ? "end" : "dest"); showResults([]); setObj(null); setPanel("route"); };

  /* — Tracés enregistrés, exports et imports — */
  const routeName = () => { if (editTrack) return editTrack.name; const a = waypoints[0]?.name; const b = loop ? null : waypoints[waypoints.length - 1]?.name; return loop ? `Boucle ${a ? `depuis ${a}` : `de ${fmtDist(route.distance)}`}` : a || b ? `${a ?? "Départ"} → ${b ?? "Arrivée"}` : `Tracé du ${new Date().toLocaleDateString("fr-FR")}`; };
  const round = (coords) => coords.map((c) => [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5, Math.round(c[2] ?? 0)]);
  const saveTrack = () => {
    const id = crypto.randomUUID();
    setTracks((l) => [{ id, name: routeName(), color: routeColor, coords: round(route.coordinates), distance: route.distance, ascent: route.ascent, descent: route.descent, wps: wpsToSave(waypoints, route), loop, places: routePlaces, folder: inFolder(), createdAt: Date.now() }, ...l]);
    setRouteColor(COLORS.find((c) => c !== routeColor && !tracks.some((t) => t.color === c)) ?? COLORS[(COLORS.indexOf(routeColor) + 1) % COLORS.length]); // le prochain se distinguera
    setPanel("places"); setEditing(id); setOpened((o) => new Set(o).add(id));
  };
  /* Modifier un tracé enregistré ou importé : on travaille sur une copie, l'itinéraire en cours est mis de côté */
  const stash = useRef(null);
  const loadStops = (wps, lp, places) => { hist.current = { past: [], future: [], last: hist.current.last, mute: true }; setWaypoints(wps); setLoop(lp); setRoutePlaces(places); };
  const reshape = (t) => {
    if (editTrack && editTrack.id !== t.id && hist.current.past.length && !window.confirm(`Abandonner les modifications de « ${editTrack.name} » ?`)) return;
    if (!editTrack) stash.current = { waypoints, loop, places: routePlaces };
    const { wps, loop: lp } = openForEdit(t, book.current);
    loadStops(wps, lp, t.places ?? []);
    setEditTrack({ id: t.id, name: t.name, color: t.color });
    setAdding(null); setObj(null); setPanel("route"); fit(t.coords);
  };
  const leaveEdit = (id) => { const o = stash.current ?? { waypoints: [], loop: false, places: [] }; stash.current = null; loadStops(o.waypoints, o.loop, o.places); setEditTrack(null); setPanel("places"); if (id) setObj({ kind: "track", id }); };
  const saveEdit = () => {
    const { id, name, color } = editTrack;
    const next = { times: undefined, time: undefined, color, coords: round(route.coordinates), distance: route.distance, ascent: route.ascent, descent: route.descent, wps: wpsToSave(waypoints, route), loop, places: routePlaces };
    setTracks((l) => (l.some((t) => t.id === id) ? l.map((t) => (t.id === id ? { ...t, ...next } : t)) : [{ id, name, folder: inFolder(), createdAt: Date.now(), ...next }, ...l]));
    leaveEdit(id);
    notify(`« ${name} » est à jour.`);
  };
  const cancelEdit = () => { if (hist.current.past.length > 0 && !window.confirm("Abandonner vos modifications ?")) return; leaveEdit(tracks.some((t) => t.id === editTrack.id) ? editTrack.id : null); };
  const exportRoute = async (withNearby) => {
    const names = stopLabels(waypoints, loop);
    const wpts = waypoints.map((w, i) => ({ lat: w.lat, lng: w.lng, name: names[i].label, type: "Étape", sym: names[i].kind === "is-start" ? "Flag, Blue" : names[i].kind === "is-end" ? "Flag, Red" : "Waypoint" })).filter((_, i) => names[i].kind !== "is-via");
    wpts.push(...live(routePlaces).map(placeWpt));
    if (withNearby) {
      const z = bboxOf(route.coordinates);
      const b = [z.west - 0.005, z.south - 0.005, z.east + 0.005, z.north + 0.005];
      const found = await poisNear(b, ["drinking_water", "water_point", "alpine_hut", "wilderness_hut", "shelter", "camp_site", "camp_pitch"], [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], 500).catch(() => []);
      const extra = data.current.extra.features.filter((f) => ["spring", "wilderness_hut"].includes(f.properties.subclass)).map((f) => ({ ...f.properties, name: f.properties.name ?? "", lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
      const sym = (s) => GPX_SYM[/water|spring/.test(s) ? "water" : /camp/.test(s) ? "bivouac" : "refuge"];
      const all = [...found, ...extra].map((p) => ({ lat: p.lat, lng: p.lng, name: p.name || kindLabel(p), desc: kindLabel(p), sym: sym(p.subclass), type: kindLabel(p) }));
      all.push(...spots.map((s) => ({ lat: s.lat, lng: s.lng, name: s.name, desc: s.note, sym: spotKind(s.kind).gpx, type: spotKind(s.kind).label })));
      wpts.push(...all.filter((c) => distanceToTrack(c, route.coordinates) <= NEARBY_M && !routePlaces.some((p) => sameRef(p, c))));
    }
    const title = routeName();
    downloadText(buildGPX({ name: title, waypoints: wpts, track: route.coordinates }), `${slugify(title)}.gpx`, "application/gpx+xml");
    notify(`GPX exporté : ${fmtDist(route.distance)} et ${wpts.length} points.`);
  };
  const exportTrack = (t) => downloadText(buildGPX({ name: t.name, track: t.coords, times: t.times, waypoints: live(t.places).map(placeWpt) }), `${slugify(t.name)}.gpx`, "application/gpx+xml");
  const exportFolder = (f, items) => {
    const places = items.filter((x) => !x.coords).map((s) => ({ ...s, desc: s.note, sym: spotKind(s.kind).gpx, type: spotKind(s.kind).label }));
    const ids = new Set(items.map((x) => x.id));
    places.push(...items.filter((x) => x.coords).flatMap((t) => live(t.places).filter((p) => !ids.has(p.spotId)).map(placeWpt)));
    let xml = buildGPX({ name: f.name, waypoints: places });
    const trk = items.filter((x) => x.coords).map((t) => { const one = buildGPX({ name: t.name, track: t.coords, times: t.times }); return one.slice(one.indexOf("<trk>"), one.indexOf("</trk>") + 6); }).join("\n");
    if (trk) xml = xml.replace("</gpx>", `${trk}\n</gpx>`);
    downloadText(xml, `${slugify(f.name)}.gpx`, "application/gpx+xml");
  };
  const deleteFolder = (f) => {
    const inside = [...spots, ...tracks].filter((x) => folderOf(x) === f.id).length;
    const next = folders.find((x) => x.id !== f.id);
    if (!window.confirm(inside ? `Supprimer le dossier « ${f.name} » ? Son contenu (${inside}) passera dans « ${next.name} ».` : `Supprimer le dossier « ${f.name} » ?`)) return false;
    const move = (x) => (folderOf(x) === f.id ? { ...x, folder: next.id } : x);
    setSpots((l) => l.map(move)); setTracks((l) => l.map(move)); setFolders((l) => l.filter((x) => x.id !== f.id));
    return true;
  };
  const importGpx = async (file) => {
    try {
      const doc = new DOMParser().parseFromString(await file.text(), "application/xml");
      const found = await parseGpxSpots(file);
      const trks = [];
      for (const t of [...doc.getElementsByTagName("trk"), ...doc.getElementsByTagName("rte")]) {
        let pts = [...t.getElementsByTagName("trkpt"), ...t.getElementsByTagName("rtept")].map((p) => { const e = p.getElementsByTagName("ele")[0]; return [Number(p.getAttribute("lon")), Number(p.getAttribute("lat")), e ? Number(e.textContent) : NaN]; }).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
        if (pts.length < 2) continue;
        if (pts.some((p) => !Number.isFinite(p[2]))) pts = await drape(pts, 60); // GPX sans altitude
        const r = buildRoute(pts);
        trks.push({ id: crypto.randomUUID(), name: t.getElementsByTagName("name")[0]?.textContent?.trim() || file.name.replace(/\.gpx$/i, ""), coords: round(pts), distance: r.distance, ascent: r.ascent, descent: r.descent, createdAt: Date.now() });
      }
      if (!found.length && !trks.length) { notify("Aucun point ni tracé dans ce fichier."); return; }
      const folder = found.length + trks.length > 1 ? createFolder(file.name.replace(/\.gpx$/i, "")) : inFolder();
      if (trks.length === 1 && found.length) trks[0].places = found.map(refOf); // GPX d'une sortie : ses points restent avec le tracé
      setSpots((l) => [...l, ...found.map((s) => ({ ...s, folder }))]);
      setTracks((l) => [...trks.map((t, i) => ({ ...t, folder, color: COLORS[(l.length + i) % COLORS.length] })), ...l]);
      fit([...found.map((s) => [s.lng, s.lat]), ...trks.flatMap((t) => t.coords)]);
      notify(`Importé : ${found.length} lieu${found.length > 1 ? "x" : ""}, ${trks.length} tracé${trks.length > 1 ? "s" : ""}.`);
    } catch { notify("Fichier GPX illisible."); }
  };

  /* — Cartes à imprimer — */
  const [printSource, setPrintSource] = useState("zone");
  const [printOpts, setPrintOpts] = useState(() => ({ format: "free", orient: "auto", scale: 0, look: "topo", step: 0, contours: true, hillshade: true, traces: true, pois: true, services: true, pistes: false, grid: true, bare: false, ...load("print2", {}), title: "" }));
  useEffect(() => save("print2", { ...printOpts, title: "" }), [printOpts]);
  const [printing, setPrinting] = useState("");
  const [sheets, setSheets] = useState(null);
  const [viewer, setViewer] = useState(false);
  const printTrack = printSource === "zone" ? null : printSource === "route" ? (route && { name: routeName(), color: shownColor }) : (() => { const t = tracks.find((x) => x.id === printSource); return t && { name: t.name, id: t.id, color: t.color }; })();
  const printRoute = useMemo(() => (printSource === "route" ? route : printTrack?.id ? buildRoute(tracks.find((t) => t.id === printTrack.id).coords) : null), [printSource, route, tracks, printTrack?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPrintOpts((o) => (o.format === "free" && !o.custom ? { ...o, scale: 0 } : o)); }, [printSource]);
  const [frame, setFrame] = useState(null); // cadre ajusté à la main autour d'un tracé : { source, zone }
  const printPlan = useMemo(() => {
    const framed = frame?.source === printSource ? frame.zone : null;
    const zone = printSource === "zone" ? printZone : printRoute && (framed ?? bboxOf(printRoute.coordinates, 0.05));
    if (!zone) return null;
    const at = (scale) => layout({ zone, coords: printSource === "zone" ? null : printRoute.coordinates, format: printOpts.format, orient: printOpts.orient, scale, bare: printOpts.bare, all: !!framed });
    const own = printOpts.custom && printOpts.scale >= 500;
    let p = at(printOpts.scale);
    if (!own && (p.free ? p.tooBig : p.count > MAX_SHEETS || p.count <= 1)) p = at(0);
    return { ...p, at, zone, framed: !!framed, coords: printRoute?.coordinates };
  }, [printSource, printZone, frame, printRoute, printOpts.format, printOpts.orient, printOpts.scale, printOpts.custom, printOpts.bare]);
  if (printPlan) printPlan.name = printTrack?.name ?? "Ma carte";
  useEffect(() => {
    setData("sheets", panel === "print" && printPlan && !draw ? gridFeatures(printPlan.count > 200 ? printPlan.at(0) : printPlan) : EMPTY);
    const z = panel === "print" ? printPlan?.zone : panel === "maps" ? offZone : null;
    if (!draw) setData("zone", z ? { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [rectRing(z)] } } : EMPTY);
  }, [panel, printPlan, printSource, printZone, offZone, draw, setData]);
  const showArea = (z) => fit([[z.west, z.south], [z.east, z.north]]);
  const setPrintArea = (z, keep) => { // `keep` : l'échelle choisie reste, c'est la page qui change de taille
    if (printSource === "zone") { if (keep) setPrintZoneOnly(z); else setPrintZone(z); } else { setFrame(z && { source: printSource, zone: z }); if (!keep) setPrintOpts((o) => (o.format === "free" && !o.custom ? { ...o, scale: 0 } : o)); }
  };
  /* Poignées du cadre : coins, côtés, et une au centre pour le déplacer */
  useEffect(() => {
    if (!ready) return;
    const z = panel === "print" && !obj && !draw && printPlan && !(printing && typeof printing === "object") ? printPlan.zone : null;
    if (!z) { syncMarkers("f:", []); return; }
    const mid = (a, b) => (a + b) / 2;
    const spot = (k, b) => [k.includes("w") ? b.west : k.includes("e") ? b.east : mid(b.west, b.east), k.includes("n") ? b.north : k.includes("s") ? b.south : mid(b.south, b.north)];
    const ids = ["nw", "n", "ne", "e", "se", "s", "sw", "w", "mov"];
    let cur = z; let el2 = null;
    const show = (k) => {
      setData("zone", { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [rectRing(cur)] } }); setData("sheets", EMPTY);
      for (const o of ids) if (o !== k) markers.current.get(`f:${o}`)?.setLngLat(o === "mov" ? [mid(cur.west, cur.east), mid(cur.south, cur.north)] : spot(o, cur));
      const { w, h } = zoneKm(cur);
      // au format libre, l'échelle reste : c'est la page qui grandit
      const page = printPlan.free && [(cur.east - cur.west) / (z.east - z.west) * printPlan.mapMm[0] + printPlan.paper[0] - printPlan.mapMm[0], (cur.north - cur.south) / (z.north - z.south) * printPlan.mapMm[1] + printPlan.paper[1] - printPlan.mapMm[1]];
      el2.dataset.tip = `${w} × ${h} km${page && Math.max(...page) <= 1250 ? ` · ${Math.round(page[0] / 10)} × ${Math.round(page[1] / 10)} cm` : ""}`;
    };
    syncMarkers("f:", ids.map((k) => {
      const moveAll = k === "mov";
      const [lng, lat] = moveAll ? [mid(z.west, z.east), mid(z.south, z.north)] : spot(k, z);
      return {
        id: k, lng, lat, className: `frame ${moveAll ? "frame--move" : `frame--${k}`}`, title: moveAll ? "Déplacer le cadre" : "Changer la taille", html: moveAll ? glyphSvg('<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>') : "",
        onStart: (node) => { el2 = node; },
        onDrag: (p) => {
          if (moveAll) { const dx = p.lng - mid(z.west, z.east); const dy = p.lat - mid(z.south, z.north); cur = { west: z.west + dx, east: z.east + dx, south: z.south + dy, north: z.north + dy }; } else {
            const [gx, gy] = [(z.east - z.west) * 0.02 + 0.0005, (z.north - z.south) * 0.02 + 0.0005]; // le cadre ne se retourne pas
            cur = { west: k.includes("w") ? Math.min(p.lng, z.east - gx) : z.west, east: k.includes("e") ? Math.max(p.lng, z.west + gx) : z.east, south: k.includes("s") ? Math.min(p.lat, z.north - gy) : z.south, north: k.includes("n") ? Math.max(p.lat, z.south + gy) : z.north };
          }
          show(k);
        },
        onMove: () => { if (!moveAll && printPlan.free) setPrintOpts((o) => ({ ...o, scale: printPlan.scale })); setPrintArea(cur, moveAll || printPlan.free); },
      };
    }));
  }, [ready, panel, obj, draw, printPlan?.zone, printing, syncMarkers, setData]); // eslint-disable-line react-hooks/exhaustive-deps
  const openPrint = (source) => { setObj(null); setPrintSource(source); setPrintOpts((o) => ({ ...o, title: "" })); setFrame(null); setPanel("print"); const c = source === "route" ? route?.coordinates : tracks.find((t) => t.id === source)?.coords; if (c) setTimeout(() => showArea(bboxOf(c, 0.05)), mapRef.current.getPitch() > 1 || mapRef.current.getBearing() ? 80 : 0); }; // après le retour à plat
  const viewZone = () => {
    const map = mapRef.current; // la partie de la carte que le panneau ne couvre pas
    const p = pad();
    const box = map.getContainer();
    const [a, b] = [map.unproject([p.left, p.top]), map.unproject([box.clientWidth - p.right, box.clientHeight - p.bottom])];
    setPrintArea({ west: Math.min(a.lng, b.lng), east: Math.max(a.lng, b.lng), south: Math.min(a.lat, b.lat), north: Math.max(a.lat, b.lat) });
  };
  const job = useRef(null);
  const generate = async () => {
    job.current?.abort();
    const ctrl = new AbortController();
    job.current = ctrl;
    setPrinting({ i: 0, total: 0 });
    try {
      const z = printPlan.zone;
      // pistes et sources de la zone, sans attendre plus de 12 s
      await Promise.race([ensureExtras([z.west, z.south, z.east, z.north], ["s", "m"]), new Promise((r) => setTimeout(r, 12000))]);
      const title = printOpts.title.trim() || printPlan.name;
      const zoneRoute = printSource === "zone" && printOpts.traces;
      const hits = (coords) => { const b = bboxOf(coords); return b.west < z.east && b.east > z.west && b.south < z.north && b.north > z.south; };
      const others = printOpts.traces ? tracks.filter((t) => isShown(t) && t.id !== printSource && hits(t.coords)) : [];
      const traces = [...others.map((t) => ({ coords: t.coords, color: t.color, label: t.name, places: t.places })), ...(zoneRoute && route && hits(route.coordinates) ? [{ coords: route.coordinates, color: shownColor, places: routePlaces }] : []),
        ...(printRoute ? [{ coords: printRoute.coordinates, color: printTrack.color, places: printSource === "route" ? routePlaces : tracks.find((t) => t.id === printSource)?.places }] : [])];
      const mine = printOpts.traces ? spots.filter(isShown) : [];
      const linked = live(traces.flatMap((t) => t.places ?? [])).filter((p, i, l) => !mine.some((x) => x.id === p.spotId) && l.findIndex((x) => sameRef(x, p)) === i);
      const SPOT_ICON = { bivouac: "campsite", water: "drinking-water", refuge: "alpine_hut", viewpoint: "viewpoint", parking: "parking" };
      const mark = (p, name) => point(p.lng, p.lat, { name, color: p.kind ? spotKind(p.kind).color : "#16161C", icon: (p.kind ? SPOT_ICON[p.kind] : iconFor(p)) ?? "" });
      const own = fc([...mine.map((s) => mark(s, s.name)), ...linked.map((p) => mark(p, p.name || kindLabel(p)))]);
      const ends = !printRoute ? EMPTY : (() => { const c = printRoute.coordinates; const [a, b] = [c[0], c[c.length - 1]]; const ring = haversine(a, b) < 60; return fc([point(a[0], a[1], { t: ring ? "Départ et arrivée" : "Départ", c: "#0A7A1E" }), ...(ring ? [] : [point(b[0], b[1], { t: "Arrivée", c: "#16161C" })])]); })();
      const styleFor = (o, { px, scale, step }) => {
        const st = buildStyle({ base: "organic", relief: { dem: RELIEF.dem, contours: RELIEF.every(step) } });
        const over = printOverlay(px);
        st.layers = printLayers({ look: o.look, px, scale, step, options: o });
        const at = st.layers.findIndex((l) => l.type === "symbol" && l.id !== "power-dot");
        st.layers.splice(at, 0, ...over.under);
        st.layers.push(...over.over);
        Object.assign(st.sources, Object.fromEntries(Object.entries({
          traces: fc(traces.map((t) => line(t.coords, { ...traceColors(t.color), ...(t.label && traces.length > 1 ? { label: t.label } : {}) }))),
          km: fc(scale <= 130000 && (printRoute || traces.length <= 2) ? (printRoute ? traces.slice(-1) : traces).flatMap((t) => kmFeatures(t.coords, t.color).features) : []), own, ends,
        }).map(([k, d]) => [k, { type: "geojson", data: d }])));
        st.sources.extra.data = data.current.extra;
        return st;
      };
      const pages = await renderSheets({ plan: printPlan, title, route: printRoute && { ...printRoute, color: printTrack.color }, traces, zone: z, options: printOpts, styleFor, onProgress: (i, total, part) => setPrinting({ i, total, part }), signal: ctrl.signal });
      sheets?.pages.forEach((p) => URL.revokeObjectURL(p.url));
      setSheets({ pages, title });
      setViewer(true);
      setPrinting("");
    } catch (e) {
      if (e.name === "AbortError") setPrinting(""); else { console.warn("[impression]", e); setPrinting("La carte n'a pas pu être dessinée. Vérifiez la connexion, ou choisissez une échelle plus petite."); }
    }
  };

  const active = off.activeId && off.regions.find((r) => r.id === off.activeId);
  const chip = draw ? "Faites glisser pour tracer un rectangle" : adding ? `Touchez un lieu ou un point de la carte : il s'ajoute à ${nameOf(adding)}` : mode === "place" ? `Touchez la carte : ${spotKind(placing).label}` : mode === "route" && waypoints.length < 2 ? (waypoints[0]?.dest ? "Touchez la carte pour choisir le départ" : "Touchez la carte pour ajouter une étape") : null;

  return (
    <div className="app" style={{ "--trace": traceColors(shownColor).ink }}>
      <div ref={el} className="map" />
      <nav className="nav" aria-label="Navigation">
        {NAV.map(([id, icon, label, only]) => (
          <button key={id} type="button" className={only ? `only-${only}` : ""} aria-pressed={panel === id && !obj} onClick={() => { haptic(); togglePanel(id); }}><I n={icon} s={24} /><span>{id === "outing" && g.rec ? <NavClock rec={gps.getSnapshot().rec} /> : label}</span>
            {id === "maps" && active && <em>{Math.floor((active.next / active.total) * 100)}%</em>}{id === "route" && waypoints.length > 0 && <em>{waypoints.length}</em>}</button>
        ))}
      </nav>
      {openRoute ? <TrackPanel key="route" load={loadGrades} hidden={routeHidden} onEye={() => setRouteHidden((v) => !v)} onFollow={() => startFollow("route")} track={{ id: "route", name: editTrack?.name ?? "Itinéraire en cours", color: shownColor }} route={route} onColor={(c) => (editTrack ? setEditTrack({ ...editTrack, color: c }) : setRouteColor(c))} onClose={closeObj} onHover={hoverAt} onReshape={() => { setObj(null); setPanel("route"); }} onPrint={() => openPrint("route")} onExport={exportRoute}
        linked={<LinkedPlaces adding={adding === "route"} onAdding={() => setAdding(adding ? null : "route")} coords={route.coordinates} places={live(routePlaces)} onChange={setRoutePlaces} onOpen={openRef} suggest={suggestPlaces} />} />
        : obj?.kind === "track" ? openTrack && <TrackPanel key={openTrack.id} load={loadGrades} hidden={!isShown(openTrack)} onEye={() => toggleShown(openTrack)} onFollow={() => startFollow(openTrack.id)} track={openTrack} onColor={(color) => setTracks((l) => l.map((t) => (t.id === openTrack.id ? { ...t, color } : t)))} linked={<LinkedPlaces key={openTrack.id} adding={adding === openTrack.id} onAdding={() => setAdding(adding ? null : openTrack.id)} coords={openTrack.coords} places={live(openTrack.places)} onChange={(p) => setTrackPlaces(openTrack.id, p)} onOpen={openRef} suggest={suggestPlaces} />} route={trackRoute} onClose={closeObj} onHover={hoverAt} onEdit={() => { setObj(null); setPanel("places"); setEditing(openTrack.id); }}
        onReshape={() => reshape(openTrack)}
        onReverse={() => setTracks((l) => l.map((t) => { if (t.id !== openTrack.id) return t; const flip = t.wps && (t.loop ? [t.wps[0], ...t.wps.slice(1).reverse()] : [...t.wps].reverse()); const end = t.coords.length - 1; // le repère des étapes suit
          return { ...t, times: undefined, coords: [...t.coords].reverse(), ascent: t.descent ?? trackRoute.descent, descent: t.ascent, wps: flip?.map(({ k, own, ...w }, i) => ({ ...w, ...(k == null ? {} : { k: i === 0 ? 0 : end - k }), ...((t.loop ? t.wps[(t.wps.length - 1 - i) % t.wps.length] : t.wps[t.wps.length - 2 - i])?.own ? { own: true } : {}) })) }; }))}
        onPrint={() => openPrint(openTrack.id)} onExport={() => exportTrack(openTrack)} />
        : obj?.kind === "piste" ? <PistePanel obj={obj} onClose={closeObj} onHover={hoverAt} />
        : obj?.kind === "way" ? <WayPanel obj={obj} onClose={closeObj} onHover={hoverAt} onGeometry={showWay} onVia={(o) => { addPoint(o); setObj(null); setPanel("route"); }} />
        : obj ? <PlacePanel obj={obj} eye={(() => { const sp = obj.spot && spots.find((x) => x.id === obj.spot.id); return sp && <EyeButton hidden={!isShown(sp)} name={sp.name} onClick={() => toggleShown(sp)} />; })()} targets={[...(route ? [{ id: "route", name: "Itinéraire en cours", linked: routePlaces.some((p) => sameRef(p, refOf(obj))) }] : []), ...tracks.map((t) => ({ id: t.id, name: t.name, linked: (t.places ?? []).some((p) => sameRef(p, refOf(obj))) }))]} onLink={linkTo} onClose={closeObj} onFrom={routeFrom} onTo={routeTo} onSave={(o) => addSpot(o, guessKind(o))} onEditSpot={(id) => { setObj(null); setPanel("places"); setEditing(id); }} />
        : panel === "outing" ? <OutingPanel guide={guide} onStopGuide={() => setGuideId(null)} onFinish={finishOuting} onClose={closePanel} />
        : panel === "search" ? <SearchPanel memo={searchMemo} onUserMove={onUserMove} getView={getView} onPick={pickResult} onResults={searchResults} onClose={closePanel} />
        : panel === "route" ? <RoutePanel onFollow={() => startFollow("route")} edit={editTrack} onSaveEdit={saveEdit} onCancelEdit={cancelEdit} history={{ undo, redo, canUndo: hist.current.past.length > 0, canRedo: hist.current.future.length > 0 }} onFocusStop={(w) => { flyTo(w.lng, w.lat, 14.5); setStopMenu(w.id); }} color={shownColor} onColor={(c) => (editTrack ? setEditTrack({ ...editTrack, color: c }) : setRouteColor(c))} linked={route && <LinkedPlaces adding={adding === "route"} onAdding={() => setAdding(adding ? null : "route")} coords={route.coordinates} places={live(routePlaces)} onChange={setRoutePlaces} onOpen={openRef} suggest={suggestPlaces} />} onClear={() => setRoutePlaces([])} {...{ waypoints, setWaypoints, loop, setLoop, route, error: routeError, retry, engine, setEngine, orsKey, setOrsKey }} status={routeStatus} onHover={hoverAt} onSaveTrack={saveTrack} onExport={exportRoute} onPrint={() => openPrint("route")} onClose={closePanel} />
        : panel === "places" ? <LibraryPanel isShown={isShown} onEye={toggleShown} onHover={hoverAt} load={loadGrades} {...{ spots, tracks, folders, setFolders, editing, setEditing, placing, setPlacing }} onCreateFolder={createFolder} center={mapRef.current?.getCenter().toArray() ?? [0, 0]}
          onSaveSpot={(s) => { rememberFolder(s.folder); setSpots((l) => l.map((x) => (x.id === s.id ? { ...x, name: s.name, kind: s.kind, note: s.note, folder: s.folder } : x))); }}
          onDeleteSpot={(s) => { if (window.confirm(`Supprimer « ${s.name} » ?`)) { setSpots((l) => l.filter((x) => x.id !== s.id)); setEditing(null); } }}
          onSaveTrack={(t) => { rememberFolder(t.folder); setTracks((l) => l.map((x) => (x.id === t.id ? { ...x, name: t.name, color: t.color, folder: t.folder } : x))); }}
          onDeleteTrack={(t) => { if (window.confirm(`Supprimer le tracé « ${t.name} » ?`)) { setTracks((l) => l.filter((x) => x.id !== t.id)); setEditing(null); } }}
          onFocus={(s) => { flyTo(s.lng, s.lat, 14.5); setObj({ name: s.name, class: "spot", subclass: "spot", lng: s.lng, lat: s.lat, spot: s }); }} onOpenTrack={(t) => { setAdding(null); fit(t.coords); setObj({ kind: "track", id: t.id }); }}
          onExportFolder={exportFolder} onDeleteFolder={deleteFolder} onImport={importGpx} live={live} adding={adding} setAdding={setAdding} opened={opened} setOpened={setOpened} onMove={moveItem} onOpenRef={openRef} suggest={suggestPlaces}
          onPlaces={(id, p) => changePlaces(id, () => p)} onShowTrack={(t) => fit(t.coords)} onReshape={reshape} editingTrack={editTrack?.id} current={route ? { id: "route", hidden: routeHidden, name: editTrack ? `${editTrack.name} (en modification)` : "Itinéraire en cours", color: shownColor, coords: route.coordinates, distance: route.distance, ascent: route.ascent, places: routePlaces } : null} onFit={() => { const on = [spots.filter(isShown), tracks.filter(isShown)]; const [a, b] = on[0].length || on[1].length ? on : [spots, tracks]; fit([...a.map((s) => [s.lng, s.lat]), ...b.flatMap((t) => t.coords)]); }} onClose={closePanel} />
        : panel === "maps" ? <MapsPanel onPrint={() => setPanel("print")} here={here} zone={offZone} drawing={draw === "offline"} onDraw={() => setDraw(draw ? null : "offline")} onUseZone={(u) => { offline.start(u); setOffZone(null); }}
          onFocus={(r) => { setFocusRegion(r); const [w, s, e, n] = boundsOf(r); fit([[w, s], [e, n]], 12); }} onClose={closePanel} />
        : panel === "print" ? <PrintPanel onArea={(z, keep) => { setPrintArea(z, keep); showArea(z); }} onRefit={() => { setPrintArea(null); fit(printRoute.coordinates); }} trackOut={!!printPlan?.framed && printRoute.coordinates.some(([x, y]) => x < printPlan.zone.west || x > printPlan.zone.east || y < printPlan.zone.south || y > printPlan.zone.north)} source={printTrack || printSource === "zone" ? printSource : "none"} setSource={(s) => { setPrintSource(s); setPrintOpts((o) => ({ ...o, title: "" })); }} zone={printZone} drawing={draw === "print"} onDraw={() => setDraw(draw ? null : "print")} onUseView={viewZone} route={route} tracks={tracks}
          opts={printOpts} setOpts={setPrintOpts} plan={printPlan} progress={printing} onGenerate={generate} onCancel={() => job.current?.abort()} hasResult={!!sheets} onReopen={() => setViewer(true)} onClose={closePanel} />
        : null}

      {ready && <Tracker map={mapRef.current} setData={setData} follow={follow} setFollow={setFollow} offset={offset} guideRoute={guideRoute} notify={notify} />}
      {!draw && <button type="button" className="seek only-phone" aria-pressed={panel === "search" && !obj} onClick={() => { haptic(); togglePanel("search"); }} aria-label="Chercher"><I n="search" s={19} /></button>}
      <div className="fabs">
       <div className="fabs__pair">
        <button type="button" aria-pressed={layersOpen} onClick={() => setLayersOpen((v) => !v)} aria-label="Calques"><I n="layers" /></button>
        <button type="button" className={`fab3d ${opts.relief3d ? "is-on" : ""}`} aria-pressed={opts.relief3d} aria-label="Vue 3D" onClick={() => setOpts((o) => ({ ...o, relief3d: !o.relief3d }))}>3D</button>
       </div>
        <Compass map={ready ? mapRef.current : null} />
        <div className="fabs__zoom"><button type="button" onClick={() => mapRef.current.zoomIn()} aria-label="Zoom avant"><I n="plus" /></button><button type="button" onClick={() => mapRef.current.zoomOut()} aria-label="Zoom arrière"><I n="minus" /></button></div>
        <button type="button" onClick={locate} aria-label="Me localiser" className={follow ? "is-on" : g.status === "searching" ? "is-wait" : g.live ? "is-live" : ""}><I n={follow === 2 ? "heading" : "locate"} /></button>
      </div>
      {layersOpen && <LayersPanel opts={opts} setOpts={setOpts} onClose={() => setLayersOpen(false)} />}
      {chip && <div className="chip">{chip}{(draw || adding || mode === "place") && <button type="button" onClick={() => { setDraw(null); setPlacing(null); setAdding(null); }}>{adding ? "Terminé" : "Annuler"}</button>}</div>}
      {toast && <div key={toast.id} className="toast" role="status">{toast.msg}</div>}
      {viewer && sheets && <SheetViewer pages={sheets.pages} title={sheets.title} onClose={() => setViewer(false)} />}
    </div>
  );
}
const PIN = '<svg viewBox="0 0 30 40" width="30" height="40"><path d="M15 39S2 24 2 14.500a13 13 0 0 1 26 0C28 24 15 39 15 39z" fill="#249CF2" stroke="#fff" stroke-width="2"/><circle cx="15" cy="14.500" r="4.600" fill="#fff"/></svg>';
const FLAG = (() => { let c = ""; for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) if ((r + k) % 2 === 0) c += `<rect x="${6 + k * 5}" y="${3 + r * 5}" width="5" height="5" fill="#1D211F"/>`; return `<svg viewBox="0 0 28 32" width="30" height="34"><rect x="6" y="3" width="20" height="15" fill="#fff" stroke="#1D211F" stroke-width="1.4"/>${c}<path d="M5 2.500V30" stroke="#1D211F" stroke-width="2.600" stroke-linecap="round"/></svg>`; })();
