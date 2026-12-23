/* Éléments d'interface partagés */
import { useCallback, useEffect, useRef, useState } from "react";
import { SPOT_KINDS, spotKind, glyphSvg, nf, fmtDist } from "./core.jsx";
import { symbolSvg, ICON_OF } from "./omStyle.js";

/* ── Libellés ────────────────────────────────────────────────── */
export const KIND = {
  city: "Ville", town: "Ville", village: "Village", hamlet: "Hameau", locality: "Lieu-dit", isolated_dwelling: "Lieu-dit", suburb: "Quartier", neighbourhood: "Quartier", quarter: "Quartier", farm: "Ferme", island: "Île",
  peak: "Sommet", volcano: "Volcan", saddle: "Col", lake: "Lac", spring: "Source", water_tap: "Robinet", water_well: "Puits", fountain: "Fontaine", cave_entrance: "Grotte", waterfall: "Cascade", drinking_water: "Eau potable", water_point: "Point d'eau",
  alpine_hut: "Refuge gardé", wilderness_hut: "Refuge non gardé", shelter: "Abri", camp_site: "Camping", camp_pitch: "Bivouac", caravan_site: "Aire de camping-car", viewpoint: "Point de vue", picnic_site: "Pique-nique", bbq: "Barbecue",
  restaurant: "Restaurant", cafe: "Café", bar: "Bar", pub: "Pub", biergarten: "Buvette", fast_food: "Restauration rapide", hotel: "Hôtel", guest_house: "Chambres d'hôtes", hostel: "Auberge", chalet: "Chalet", motel: "Motel",
  station: "Gare", halt: "Halte ferroviaire", bus_stop: "Arrêt de bus", tram_stop: "Arrêt de tram", parking: "Parking", toilets: "Toilettes", guidepost: "Poteau indicateur", board: "Panneau", map: "Plan", office: "Office de tourisme",
  attraction: "Curiosité", museum: "Musée", monument: "Monument", memorial: "Mémorial", ruins: "Ruines", castle: "Château", archaeological_site: "Site archéologique", place_of_worship: "Lieu de culte", christian: "Église, chapelle", wayside_cross: "Croix", wayside_shrine: "Oratoire",
  bakery: "Boulangerie", supermarket: "Supermarché", convenience: "Épicerie", pharmacy: "Pharmacie", hospital: "Hôpital", bank: "Banque", fuel: "Station-service", school: "École", post_office: "Poste", townhall: "Mairie", ff_takeoff: "Décollage parapente", ff_landing: "Atterrissage parapente", ff_training: "Pente-école", ff_site: "Site de vol libre", aerodrome: "Aérodrome", water: "Plan d'eau", wetland: "Zone humide", reservoir: "Retenue d'eau", glacier: "Glacier", valley: "Vallée", ridge: "Crête", arete: "Arête", administrative: "Commune", residential: "Rue", winter_sports: "Domaine skiable", clinic: "Clinique", doctors: "Médecin", police: "Police", atm: "Distributeur", charging_station: "Borne de recharge", swimming_pool: "Piscine", beach: "Plage", house: "Adresse", state: "Région", country: "Pays", stream: "Ruisseau", river: "Rivière", cliff: "Falaise", rock: "Rocher", information: "Information", point: "Point sur la carte", spot: "Mon lieu", result: "Lieu",
};
export const kindLabel = (o) => (o.class === "aerialway" ? "Remontée mécanique" : KIND[o.subclass] ?? KIND[o.class] ?? "Lieu");
export const iconFor = (o) => (["station", "halt"].includes(o.subclass) ? (o.class === "aerialway" ? "cable-car" : "train") : ICON_OF[o.subclass] ?? ({ peak: "peak", volcano: "volcano", saddle: "mountain-pass" })[o.subclass ?? o.class] ?? null);

/* ── Icônes d'interface ──────────────────────────────────────── */
const UI = {
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.7-4.7", route: "M6 20.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.500",
  star: "M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z", download: "M12 4v11M7.500 10.500 12 15l4.500-4.500M4.500 19.500h15", print: "M9 4 3.500 6v14L9 18l6 2 5.500-2V4L15 6 9 4zM9 4v14M15 6v14",
  layers: "M12 3.500 3 8.500l9 5 9-5zM3.500 13l8.500 4.700 8.500-4.700", plus: "M12 5v14M5 12h14", minus: "M5 12h14", locate: "M20.500 3.500 3.500 10.700l7.300 2.500 2.500 7.300z", heading: "M12 3 5 20l7-4 7 4z",
  close: "M6 6l12 12M18 6 6 18", back: "M15 5l-7 7 7 7", chevron: "M9 5l7 7-7 7", trash: "M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13", edit: "M4 20h4L19 9l-4-4L4 16z", swap: "M8 4v15M4.500 15.500 8 19l3.500-3.500M16 20V5M12.500 8.500 16 5l3.500 3.500",
  outing: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z", play: "M8 5.500v13l10.500-6.500z", undo: "M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6v1", redo: "M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6v1", pause: "M8.500 5v14M15.500 5v14", check: "M5 12.500l4.500 4.500L19 7.500", refresh: "M19.500 12a7.500 7.500 0 1 1-2.200-5.300M19.500 4v4h-4", from: "M12 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 14V4M8.500 7.500 12 4l3.500 3.500", to: "M12 21s-6-6-6-11a6 6 0 0 1 12 0c0 5-6 11-6 11zM12 12.300a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600z", upload: "M12 20V9M7.500 13.500 12 9l4.500 4.500M4.500 4.500h15", up: "M6 14l6-6 6 6", down: "M6 10l6 6 6-6", folder: "M3.5 18.5v-13h6l2 2.500h9v10.500z", eye: "M2.500 12S6 5.800 12 5.800 21.500 12 21.500 12 18 18.200 12 18.200 2.500 12 2.500 12zM12 14.800a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600z", eyeoff: "M4 4l16 16M9.500 6.200A9.300 9.300 0 0 1 12 5.800c6 0 9.500 6.200 9.500 6.200a16 16 0 0 1-3 3.700M6.300 8A16 16 0 0 0 2.500 12S6 18.200 12 18.200a9 9 0 0 0 4-.9", loop: "M17 4l3 3-3 3M4 11V9.500A2.500 2.500 0 0 1 6.500 7H20M7 20l-3-3 3-3M20 13v1.500a2.500 2.500 0 0 1-2.500 2.500H4", sort: "M5 7h14M7.500 12h9M10 17h4", ski: "M4 17.500 19 13M13.500 5.500a1.700 1.700 0 1 0 0-.1M7 9.500l5-1.500 1.500 3.500-3.500 2 1.500 3", frame: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
};
export const I = ({ n, s = 22 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={UI[n]} /></svg>;
export const Sym = ({ n, s = 26 }) => <span className="sym" style={{ width: s, height: s }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: symbolSvg(n) }} />;
export const SpotBadge = ({ kind, s = 30 }) => <span className="badge" style={{ width: s, height: s, background: spotKind(kind).color }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: glyphSvg(spotKind(kind).glyph) }} />;

/** Œil ouvert / fermé : affiché ou masqué sur la carte */
export const EyeButton = ({ hidden, name, onClick }) => <button type="button" className={`ib ib--eye ${hidden ? "is-off" : ""}`} aria-pressed={!hidden} title={hidden ? "Afficher sur la carte" : "Masquer sur la carte"} aria-label={`${hidden ? "Afficher" : "Masquer"} ${name}`} onClick={onClick}><I n={hidden ? "eyeoff" : "eye"} s={20} /></button>;
/** Épingle : la pointe est au milieu du bord bas, sur l'endroit exact */
export const pinSvg = '<svg class="ping__pin" width="40" height="54" viewBox="0 0 40 54" aria-hidden="true"><ellipse cx="20" cy="51.500" rx="6" ry="2.200" fill="#0c2218" opacity=".28"/><path d="M20 52C18.600 45.500 15.500 41.500 10.800 37A18.300 18.300 0 1 1 29.200 37C24.500 41.500 21.400 45.500 20 52Z" fill="var(--pin)" stroke="#fff" stroke-width="1.600" stroke-linejoin="round"/></svg>';

/** Rose des vents : secteurs favorables au décollage ou à l'atterrissage */
const WINDS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export function WindRose({ value, s = 92 }) {
  const on = String(value).toUpperCase().replace(/O/g, "W").split(/[;,\s]+/).map((w) => WINDS.indexOf(w)).filter((i) => i >= 0);
  if (!on.length) return null;
  const pt = (a, r) => `${(50 + r * Math.sin(a)).toFixed(1)},${(50 - r * Math.cos(a)).toFixed(1)}`;
  return (
    <svg className="rose" width={s} height={s} viewBox="0 0 100 100" role="img" aria-label={`Orientations : ${on.map((i) => WINDS[i].replace(/W/g, "O")).join(", ")}`}>
      <circle cx="50" cy="50" r="33" fill="#f1f4f2" stroke="#c5cdc8" />
      {on.map((i) => { const half = i % 2 ? Math.PI / 16 : Math.PI / 8; const a = (i * Math.PI) / 8; return <path key={i} d={`M50,50L${pt(a - half, 33)}A33,33 0 0 1 ${pt(a + half, 33)}Z`} fill="#15803D" />; })}
      {[["N", 50, 12], ["E", 92, 54], ["S", 50, 97], ["O", 8, 54]].map(([t, x, y]) => <text key={t} x={x} y={y} textAnchor="middle" fontSize="12" fontWeight="700" fill="#545c57">{t}</text>)}
    </svg>
  );
}

/** Sur téléphone, le panneau est une feuille à trois hauteurs que l'on tire par son en-tête */
const phone = () => window.innerWidth <= 760;
function useSheet(ref, onClose) {
  const [size, setSize] = useState("half");
  const now = useRef({}); now.current = { size, onClose };
  const go = useCallback((next, from) => { // glisse jusqu'à la hauteur visée, puis laisse la feuille suivre son contenu
    const el = ref.current;
    if (!el) return;
    const start = from ?? el.offsetHeight;
    el.style.transition = "none"; el.style.height = ""; el.style.maxHeight = "";
    el.dataset.size = next;
    const end = el.offsetHeight;
    el.style.maxHeight = "none"; el.style.height = `${start}px`; void el.offsetHeight;
    el.style.transition = "height .34s cubic-bezier(.2,.9,.25,1)"; el.style.height = `${end}px`;
    clearTimeout(now.timer); now.timer = setTimeout(() => { el.style.transition = el.style.height = el.style.maxHeight = ""; }, 360);
    setSize(next);
  }, [ref]);
  useEffect(() => {
    const el = ref.current;
    const head = el?.querySelector(".panel__head");
    if (!head) return undefined;
    let g = null;
    const down = (e) => { if (!phone() || e.target.closest(".ib, a")) return; clearTimeout(now.timer); g = { y: e.clientY, h: el.offsetHeight, t: e.timeStamp, last: e.clientY, v: 0, on: false }; head.setPointerCapture(e.pointerId); };
    const move = (e) => {
      if (!g) return;
      const dy = e.clientY - g.y;
      if (!g.on) { if (Math.abs(dy) < 4) return; g.on = true; el.style.transition = "none"; el.style.maxHeight = "none"; }
      const dt = e.timeStamp - g.t; if (dt > 0) { g.v = 0.6 * ((e.clientY - g.last) / dt) + 0.4 * g.v; g.t = e.timeStamp; g.last = e.clientY; }
      el.style.height = `${Math.max(56, Math.min(window.innerHeight - 90, g.h - dy))}px`;
    };
    const up = () => {
      if (!g) return;
      const { on, v } = g; const h = el.offsetHeight; g = null;
      if (!on) { go(now.current.size === "full" ? "half" : now.current.size === "peek" ? "half" : "full"); return; }
      const goal = h - v * 220; // l'élan du geste compte
      const H = window.innerHeight;
      if (goal < 70 && now.current.size === "peek") { now.current.onClose?.(); return; }
      go(goal < H * 0.27 ? "peek" : goal > H * 0.6 ? "full" : "half", h);
    };
    const list = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", up]];
    list.forEach(([k, f]) => head.addEventListener(k, f));
    // clavier ouvert : la feuille monte pour que la saisie reste visible
    const typed = (e) => phone() && e.target.matches("input:not([type=checkbox],[type=range],[type=file]), textarea");
    const focus = (e) => { if (typed(e) && now.current.size !== "full") { now.before = now.current.size; go("full"); } };
    const blur = (e) => { if (typed(e) && now.before) { const b = now.before; now.before = null; setTimeout(() => { if (!el.contains(document.activeElement) || document.activeElement === document.body) go(b); }, 120); } };
    el.addEventListener("focusin", focus); el.addEventListener("focusout", blur);
    if (el.contains(document.activeElement)) focus({ target: document.activeElement }); // champ déjà actif à l'ouverture
    return () => { clearTimeout(now.timer); list.forEach(([k, f]) => head.removeEventListener(k, f)); el.removeEventListener("focusin", focus); el.removeEventListener("focusout", blur); };
  }, [ref, go]);
}

export function Panel({ title, onClose, onBack, children, footer, tools }) {
  const ref = useRef(null);
  useSheet(ref, onClose);
  return (
    <section ref={ref} className="panel" aria-label={title} data-size="half">
      <header className="panel__head">
        {onBack && <button type="button" className="ib" onClick={onBack} aria-label="Retour"><I n="back" /></button>}
        <h2>{title}</h2>
        {tools}
        <button type="button" className="ib" onClick={onClose} aria-label="Fermer"><I n="close" /></button>
      </header>
      <div className="panel__body">{children}</div>
      {footer && <footer className="panel__foot">{footer}</footer>}
    </section>
  );
}

export function ResultRow({ r, onPick }) {
  const icon = iconFor(r);
  return (
    <li>
      <button type="button" className="row" onClick={() => onPick(r)}>
        <span className="row__icon">{icon ? <Sym n={icon} s={24} /> : <I n="to" s={20} />}</span>
        <span className="row__main"><b>{r.name || kindLabel(r)}</b><small>{[r.name ? kindLabel(r) : r.dist != null ? "Sans nom" : "", r.ele && `${nf.format(r.ele)} m`, r.where].filter(Boolean).join(" · ")}</small></span>
        {r.dist != null && <span className="row__end">{fmtDist(r.dist)}</span>}
      </button>
    </li>
  );
}

export function KindGrid({ value, onPick }) {
  return <div className="kinds">{Object.entries(SPOT_KINDS).map(([k, v]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onPick(k)}><SpotBadge kind={k} s={26} />{v.label}</button>)}</div>;
}
