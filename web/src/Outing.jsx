/* Sortie en cours : signal GPS, enregistrement, et avancée sur le tracé suivi */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as maplibregl from "maplibre-gl";
import { fmtDist, nf } from "./core.jsx";
import { I, Panel } from "./ui.jsx";
import { traceColors } from "./omStyle.js";
import { gps, recTime, strayed, progressOn } from "./gps.js";
import { haptic, native } from "./native.js";

/** `pick` : ne réveille le composant que si ce qu'il affiche change (le GPS parle toutes les secondes) */
export function useGps(pick) {
  const last = useRef(null);
  return useSyncExternalStore(gps.subscribe, () => {
    const s = gps.getSnapshot();
    if (!pick) return s;
    const v = pick(s);
    if (!last.current || Object.keys(v).some((k) => v[k] !== last.current[k])) last.current = v;
    return last.current;
  });
}
export const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const p = (v) => String(v).padStart(2, "0"); return `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
export function useClock(on) { const [, go] = useState(0); useEffect(() => { if (!on) return undefined; const t = setInterval(() => go((n) => n + 1), 1000); return () => clearInterval(t); }, [on]); }

/** Ce que vaut le signal, en mots simples */
export function signal({ status, fix, limited }) {
  if (status === "denied") return { level: "bad", text: "Localisation refusée" };
  if (status === "unsupported") return { level: "bad", text: "Position indisponible ici" };
  if (status === "off") return { level: "off", text: "GPS éteint" };
  if (!fix) return { level: "wait", text: "Recherche du signal…" };
  if (status === "lost") return { level: "wait", text: "Signal perdu, dernière position affichée" };
  const a = Math.round(fix.acc);
  if (limited) return { level: "bad", text: "Position approximative seulement" };
  return a <= 15 ? { level: "good", text: `Signal précis · ± ${a} m` } : a <= 40 ? { level: "fair", text: `Signal correct · ± ${a} m` } : { level: "wait", text: `Signal faible · ± ${nf.format(a)} m` };
}

export function OutingPanel({ guide, onStopGuide, onFinish, onClose }) {
  const g = useGps();
  const { rec, fix, progress } = g;
  const running = rec && !rec.paused;
  useClock(running);
  const s = signal(g);
  const off = strayed(progress, fix ?? { acc: 0 });
  const ms = recTime(rec);
  const footer = !rec ? <button type="button" className="btn btn--main btn--big" onClick={() => { haptic("medium"); gps.record(); }}><span className="dotrec" />Démarrer</button>
    : <><button type="button" className="btn btn--big" onClick={() => { haptic(); if (running) gps.pause(); else gps.resume(); }}>{running ? <><I n="pause" s={18} />Pause</> : <><I n="play" s={18} />Reprendre</>}</button>
      <button type="button" className="btn btn--main btn--big" onClick={() => { haptic("medium"); onFinish(); }}><I n="check" s={18} />Terminer</button></>;
  return (
    <Panel title="Sortie" onClose={onClose} footer={footer}>
      <p className={`signal is-${s.level}`} role="status"><i />{s.text}</p>
      {g.status === "denied" && <div className="alert">{native ? <>TrailPlanner n'a pas accès à votre position. <button type="button" onClick={() => native.send("settings")}>Ouvrir les réglages</button></> : <>Autorisez la position pour cette page dans les réglages du navigateur, puis <button type="button" onClick={() => gps.start()}>réessayez</button>.</>}</div>}
      {g.status === "unsupported" && <div className="alert">Ce navigateur ne donne pas la position à un fichier ouvert directement. L'application iPhone, elle, y a accès.</div>}
      {native && g.limited && <div className="alert">La « position exacte » est désactivée. <button type="button" onClick={() => native.send("settings")}>Ouvrir les réglages</button></div>}
      {rec && <><div className={`chrono ${running ? "" : "is-paused"}`} role="timer">{clock(ms)}</div>
        <div className="trio"><div><b>{fmtDist(rec.dist)}</b><small>distance</small></div><div><b>{nf.format(Math.round(rec.up))} m</b><small>montée</small></div><div><b>{ms > 60000 ? (rec.dist / ms * 3600).toFixed(1).replace(".", ",") : "–"}</b><small>km/h</small></div></div></>}
      {!rec && fix && <div className="trio"><div><b>{fix.alt != null ? `${nf.format(Math.round(fix.alt))} m` : "–"}</b><small>altitude</small></div><div><b>{fix.lat.toFixed(4)}</b><small>latitude</small></div><div><b>{fix.lng.toFixed(4)}</b><small>longitude</small></div></div>}
      {guide ? (
        <div className={`guide ${off ? "is-off" : ""}`}>
          <div className="guide__head"><span className="swatch" style={{ background: guide.color, outlineColor: "#0002" }} /><b>{guide.name}</b><button type="button" className="link" onClick={onStopGuide}>Ne plus suivre</button></div>
          {!progress ? <p className="hint">En attente de votre position.</p> : off
            ? <p className="guide__off">{progress.off > 3000 ? `Vous êtes à ${fmtDist(progress.off)} du tracé.` : `Vous vous écartez du tracé : ${fmtDist(progress.off)}.`}</p>
            : <><div className="bar"><i style={{ width: `${Math.round(progress.ratio * 100)}%` }} /></div><p>Reste <b>{fmtDist(progress.left)}</b> et <b>{nf.format(Math.round(progress.up))} m</b> de montée</p></>}
        </div>
      ) : !rec && <p className="hint">Votre parcours est enregistré avec sa distance et son dénivelé{native ? ", même écran éteint" : ". Gardez cette page ouverte"}. Pour suivre un tracé, ouvrez-le et touchez « Suivre ».</p>}
    </Panel>
  );
}

/* ── Suivi de la position ─────────────────────────────────────
   Chaque image de la carte coûte de la batterie. On ne la redessine donc que si le changement se voit :
   le point bleu avance seul par-dessus, et la carte se recentre par petits à-coups espacés. */
const SLACK = 26; // px : écart au centre toléré avant de recentrer la carte
const TURN = 7; // ° : rotation tolérée avant de tourner la carte
const EMPTY = { type: "FeatureCollection", features: [] };
const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const metresPerPx = (map, lat) => (78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** map.getZoom();
const apart = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111320;

/** Sans rendu : écoute le GPS à la place de l'application, qui n'est plus recalculée à chaque position */
export function Tracker({ map, setData, follow, setFollow, offset, guideRoute, notify }) {
  const { fix, heading, status, rec } = useGps();
  const mark = useRef(null);
  const pos = useRef(null);
  const raf = useRef(0);
  const area = useRef(null); // dernier cercle de précision dessiné
  useEffect(() => {
    const pan = (e) => { if (e.originalEvent) setFollow(0); };
    const turn = (e) => { if (e.originalEvent) setFollow((f) => (f === 2 ? 1 : f)); };
    map.on("dragstart", pan); map.on("rotatestart", turn);
    return () => { map.off("dragstart", pan); map.off("rotatestart", turn); cancelAnimationFrame(raf.current); mark.current?.remove(); mark.current = null; };
  }, [map, setFollow]);
  useEffect(() => { if (follow !== 2) gps.compass(false); }, [follow]);

  useEffect(() => {
    if (!fix) { mark.current?.remove(); mark.current = null; pos.current = null; if (area.current) { area.current = null; setData("me", EMPTY); } return undefined; }
    const to = [fix.lng, fix.lat];
    if (!mark.current) {
      const el = document.createElement("div");
      el.className = "me"; el.setAttribute("aria-label", "Ma position"); el.innerHTML = '<svg class="me__cone" viewBox="0 0 80 80" aria-hidden="true"><defs><radialGradient id="cone"><stop offset="20%" stop-color="#1480e6" stop-opacity=".75"/><stop offset="100%" stop-color="#1480e6" stop-opacity="0"/></radialGradient></defs><path d="M40 40 20 5a40 40 0 0 1 40 0z" fill="url(#cone)"/></svg><i></i>';
      mark.current = new maplibregl.Marker({ element: el, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat(to).addTo(map);
      pos.current = to;
    }
    const from = pos.current;
    const px = apart(from, to) / metresPerPx(map, fix.lat);
    cancelAnimationFrame(raf.current);
    if (px < 6 || px > 2000) { pos.current = to; mark.current.setLngLat(to); } else {
      const t0 = performance.now();
      const step = (t) => { const k = Math.min(1, Math.max(0, t - t0) / 350); pos.current = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]; mark.current?.setLngLat(pos.current); if (k < 1) raf.current = requestAnimationFrame(step); };
      raf.current = requestAnimationFrame(step);
    }
    // cercle de précision : seulement s'il dépasse du point bleu, et redessiné quand il change vraiment
    const ring = () => {
      const m = metresPerPx(map, fix.lat);
      const old = area.current;
      if (fix.acc / m < 16) { if (old) { area.current = null; setData("me", EMPTY); } return; }
      if (old && apart(old.at, to) / m < 5 && Math.abs(fix.acc - old.acc) < old.acc * 0.3) return;
      area.current = { at: to, acc: fix.acc };
      const pts = []; const ry = fix.acc / 111320; const rx = ry / Math.cos((fix.lat * Math.PI) / 180);
      for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; pts.push([to[0] + rx * Math.cos(a), to[1] + ry * Math.sin(a)]); }
      setData("me", { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [pts] } });
    };
    ring();
    map.on("zoomend", ring);
    return () => map.off("zoomend", ring);
  }, [map, fix, setData]);

  // en marchant, le sens de déplacement remplace la boussole si elle est éteinte
  const dir = heading ?? (fix?.speed > 0.7 && fix.course >= 0 ? fix.course : null);
  const has = !!fix;
  useEffect(() => { const el = mark.current?.getElement(); if (!el) return; el.classList.toggle("has-dir", dir != null); el.classList.toggle("is-old", status !== "ok"); if (dir != null) mark.current.setRotation(dir); }, [dir, status, has]);

  const last = useRef(0);
  const first = useRef(true);
  const mode = useRef(0);
  const [turnNo, again] = useState(0);
  useEffect(() => {
    if (!fix || !follow) { if (!fix) first.current = true; mode.current = follow; return undefined; }
    const start = first.current; first.current = false;
    const changed = mode.current !== follow && !(mode.current === 2 && follow === 1); mode.current = follow;
    const [ox, oy] = offset();
    const box = map.getContainer();
    const at = map.project([fix.lng, fix.lat]);
    const off = Math.hypot(at.x - box.clientWidth / 2 - ox, at.y - box.clientHeight / 2 - oy);
    const spin = follow === 2 && dir != null ? angle(dir, map.getBearing()) : 0;
    if (!start && !changed) {
      if (off < SLACK && spin < TURN) return undefined;
      const wait = 450 - (performance.now() - last.current);
      if (wait > 0) { const t = setTimeout(() => again((n) => n + 1), wait); return () => clearTimeout(t); } // le dernier mouvement n'est jamais perdu
    }
    last.current = performance.now();
    map.easeTo({ center: [fix.lng, fix.lat], offset: [ox, oy], ...(start && map.getZoom() < 14 ? { zoom: 15 } : {}), ...(spin ? { bearing: dir } : {}), duration: start ? 900 : 400 });
    return undefined;
  }, [map, fix, follow, follow === 2 ? dir : null, turnNo]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Trace enregistrée : allongée dès que le bout manquant se voit */
  const pts = rec?.pts;
  const drawn = useRef(null);
  useEffect(() => {
    const draw = (force) => {
      if (!pts || pts.length < 2) { if (drawn.current) { drawn.current = null; setData("rec", EMPTY); } return; }
      const end = pts[pts.length - 1];
      if (drawn.current && (drawn.current === end || (!force && apart(drawn.current, end) / metresPerPx(map, end[1]) < 9))) return;
      drawn.current = end;
      setData("rec", { type: "Feature", properties: traceColors("#0A6CFF"), geometry: { type: "LineString", coordinates: pts.map((p) => [p[0], p[1]]) } });
    };
    draw();
    const settle = () => draw(true);
    map.on("zoomend", settle);
    return () => map.off("zoomend", settle);
  }, [map, pts, setData]);

  /* Tracé suivi : avancée, et alerte après trois positions de suite à l'écart */
  const reached = useRef(null);
  const away = useRef(0);
  useEffect(() => { reached.current = null; away.current = 0; }, [guideRoute]);
  useEffect(() => {
    const p = guideRoute && fix ? progressOn(guideRoute, fix, reached.current) : null;
    if (p && p.off < 60) reached.current = p.at;
    if (p || gps.getSnapshot().progress) gps.set({ progress: p });
    if (!p || !gps.recording) { away.current = 0; return; }
    if (!strayed(p, fix)) { if (away.current >= 3) { haptic("success"); notify("Vous êtes de retour sur le tracé."); } away.current = 0; return; }
    away.current += 1;
    if (away.current === 3 && p.off < 3000) { haptic("warning"); notify(`Vous vous écartez du tracé : ${fmtDist(p.off)}.`); }
  }, [guideRoute, fix]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
