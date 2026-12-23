/* Caractéristiques d'un tracé : durée, dénivelé, altitudes, pentes, passages difficiles */
import { useEffect, useMemo, useState } from "react";
import { ElevationProfile, buildRoute, fmtDist, fmtDur, nf } from "./core.jsx";
import { gradesAlong } from "./offline.js";
import { traceColors } from "./omStyle.js";

/** Pente la plus forte (en %) sur au moins 50 m */
export function steepest(profile) {
  let best = 0;
  let j = 0;
  for (let i = 0; i < profile.length; i++) { while (j < profile.length - 1 && profile[j].d - profile[i].d < 60) j++; const d = profile[j].d - profile[i].d; if (d >= 50) best = Math.max(best, Math.abs(profile[j].ele - profile[i].ele) / d); }
  return Math.round(best * 100);
}
export function Stats({ route, busy, label = "de marche" }) {
  return (
    <div className={`stats ${busy ? "is-busy" : ""}`}>
      <div><b>{fmtDur(route.duration)}</b><small>{label}</small></div><div><b>{fmtDist(route.distance)}</b><small>distance</small></div>
      <div><b>↗ {nf.format(route.ascent)} m</b><small>montée</small></div><div><b>↘ {nf.format(route.descent)} m</b><small>descente</small></div>
    </div>
  );
}
/** `load(cadre)` va chercher la difficulté des chemins de la zone, si elle n'est pas déjà là */
export function TraceFacts({ route, load }) {
  const [hard, setHard] = useState(null); // { hard, expert, known } en mètres
  useEffect(() => {
    let on = true;
    setHard(null);
    const c = route.coordinates;
    const show = () => { if (on) setHard(gradesAlong(c)); };
    show();
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of c) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    load?.(b).then(show).catch(() => {});
    return () => { on = false; };
  }, [route, load]);
  const f = useMemo(() => {
    const p = route.profile;
    let lo = p[0]; let hi = p[0];
    for (const q of p) { if (q.ele < lo.ele) lo = q; if (q.ele > hi.ele) hi = q; }
    return { lo, hi, max: steepest(p), mean: route.distance > 50 ? Math.round(((route.ascent + route.descent) / route.distance) * 100) : 0 };
  }, [route]);
  const rows = [
    ["Point haut", `${nf.format(Math.round(f.hi.ele))} m, au km ${(f.hi.d / 1000).toFixed(1).replace(".", ",")}`],
    ["Point bas", `${nf.format(Math.round(f.lo.ele))} m, au km ${(f.lo.d / 1000).toFixed(1).replace(".", ",")}`],
    ["Pente", `${f.mean} % en moyenne, ${f.max} % au maximum`],
    ["Difficulté", !hard ? null : hard.expert > 30 ? `Expert ou sans trace sur ${fmtDist(hard.expert)}${hard.hard > 30 ? `, difficile sur ${fmtDist(hard.hard)}` : ""}` : hard.hard > 30 ? `Difficile ou peu visible sur ${fmtDist(hard.hard)}` : hard.known ? "Aucun passage difficile signalé" : null],
  ];
  return <dl className="facts">{rows.filter((r) => r[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
/** Résumé affiché quand on déplie un tracé dans « Mes lieux » */
export function TraceCard({ track, load, onHover }) {
  const route = useMemo(() => buildRoute(track.coords), [track.coords]);
  return (
    <div className="tracecard">
      <Stats route={track.time ? { ...route, distance: track.distance, duration: track.time } : route} label={track.time ? "durée" : undefined} />
      <ElevationProfile color={traceColors(track.color).ink} profile={route.profile} onHover={(i) => onHover(i == null ? null : route.coordinates[i])} />
      <TraceFacts route={route} load={load} />
    </div>
  );
}
