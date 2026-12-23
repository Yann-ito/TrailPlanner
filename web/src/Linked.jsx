/* Lieux rangés sous un tracé, et glisser-déposer (souris et doigt) */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmtDist } from "./core.jsx";
import { I, Sym, SpotBadge, kindLabel, iconFor } from "./ui.jsx";
import { traceColors } from "./omStyle.js";
import { haptic } from "./native.js";

export const NEARBY_M = 300;
export const sameRef = (a, b) => !!((a.spotId && a.spotId === b.spotId) || (a.fid && a.fid === b.fid) || (Math.abs(a.lng - b.lng) < 1e-5 && Math.abs(a.lat - b.lat) < 1e-5));

/** Position d'un lieu le long d'un tracé : distance depuis le départ et écart au chemin (m) */
export function along(coords, p) {
  const k = Math.cos((p.lat * Math.PI) / 180) * 111320;
  let d = 0;
  let best = { off: Infinity, at: 0 };
  for (let i = 1; i < coords.length; i++) {
    const ax = (coords[i - 1][0] - p.lng) * k; const ay = (coords[i - 1][1] - p.lat) * 111320;
    const dx = (coords[i][0] - coords[i - 1][0]) * k; const dy = (coords[i][1] - coords[i - 1][1]) * 111320;
    const l = Math.hypot(dx, dy);
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (l * l))) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, at: d + t * l };
    d += l;
  }
  return best;
}
export const RefIcon = ({ p }) => (p.kind ? <SpotBadge kind={p.kind} s={28} /> : <span className="row__icon">{iconFor(p) ? <Sym n={iconFor(p)} s={24} /> : <I n="to" s={20} />}</span>);
export const Swatch = ({ color }) => { const t = traceColors(color); return <span className="swatch" style={{ background: t.color, borderColor: t.halo, outlineColor: t.edge }} />; };
/* iOS décide de faire défiler dès le premier contact : la poignée le refuse à ce moment-là */
const still = (el) => { const no = (e) => { if (e.cancelable) e.preventDefault(); }; el?.addEventListener("touchstart", no, { passive: false }); el?.addEventListener("touchmove", no, { passive: false }); };
export const Grip = () => <button ref={still} type="button" className="grip" tabIndex={-1} aria-hidden="true"><svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor"><circle cx="3" cy="3" r="1.600" /><circle cx="9" cy="3" r="1.600" /><circle cx="3" cy="9" r="1.600" /><circle cx="9" cy="9" r="1.600" /><circle cx="3" cy="15" r="1.600" /><circle cx="9" cy="15" r="1.600" /></svg></button>;

export function LinkedPlaces({ title = true, coords, places, adding, onAdding, onChange, onOpen, suggest, dragProps }) {
  const [near, setNear] = useState(null); // null = fermé
  const line2 = (p) => { const a = along(coords, p); return `km ${(a.at / 1000).toFixed(1).replace(".", ",")}${a.off > 25 ? ` · à ${fmtDist(a.off)} du chemin` : ""}`; };
  const sorted = useMemo(() => [...places].sort((a, b) => along(coords, a).at - along(coords, b).at), [places, coords]);
  const open = async () => { if (near) { setNear(null); return; } setNear("busy"); setNear(await suggest(coords)); };
  const free = Array.isArray(near) ? near.filter((p) => !places.some((x) => sameRef(x, p))) : [];
  return (
    <div className={title ? "block" : "linked"}>
      {title && <h3>Lieux du tracé{places.length ? ` · ${places.length}` : ""}</h3>}
      {!places.length && <p className="hint">{dragProps ? "Glissez ici l'un de vos lieux, ou ajoutez-en depuis la carte." : "Une source, un refuge, l'un de vos lieux : ils suivent le tracé sur la carte, dans le GPX et à l'impression."}</p>}
      {sorted.length > 0 && <ul className="list">{sorted.map((p) => (
        <li key={p.id} className="with-end" {...dragProps?.({ type: "ref", ref: p, label: p.name || kindLabel(p) })}>{dragProps && <Grip />}<button type="button" className="row" onClick={() => onOpen(p)}><RefIcon p={p} /><span className="row__main"><b>{p.name || kindLabel(p)}</b><small>{line2(p)}</small></span></button>
          <button type="button" className="ib" title="Retirer du tracé" aria-label={`Dissocier ${p.name || kindLabel(p)}`} onClick={() => onChange(places.filter((x) => x.id !== p.id))}><I n="close" s={18} /></button></li>
      ))}</ul>}
      <div className="actions actions--two">
        <button type="button" className="btn btn--soft" aria-pressed={!!adding} onClick={onAdding}><I n="plus" s={18} />{adding ? "Terminé" : "Sur la carte"}</button>
        <button type="button" className="btn btn--soft" aria-expanded={!!near} onClick={open}><I n={near ? "up" : "search"} s={18} />{near ? "Fermer" : "Lieux proches"}</button>
      </div>
      {near === "busy" && <p className="hint busy">Recherche le long du tracé…</p>}
      {Array.isArray(near) && (free.length ? <ul className="list">{free.slice(0, 60).map((p) => (
        <li key={p.id} className="with-end"><button type="button" className="row" onClick={() => onOpen(p)}><RefIcon p={p} /><span className="row__main"><b>{p.name || kindLabel(p)}</b><small>{line2(p)}</small></span></button>
          <button type="button" className="ib is-accent" aria-label={`Associer ${p.name || kindLabel(p)}`} onClick={() => onChange([...places, p])}><I n="plus" s={20} /></button></li>
      ))}</ul> : <p className="hint">Rien d'autre à moins de {NEARBY_M} m du tracé.</p>)}
    </div>
  );
}

/** Glisser-déposer au pointeur. À la souris, on saisit toute la ligne ; au doigt, la poignée (la liste défile sinon).
    Les zones de dépôt portent data-drop ; `onHover` est appelé quand on s'attarde sur l'une d'elles. */
export function useDrag(onDrop, onHover) {
  const [drag, setDrag] = useState(null); // { item, x, y, over }
  const cb = useRef({});
  cb.current = { onDrop, onHover };
  const stop = useRef(null);
  useEffect(() => () => stop.current?.(), []);
  const props = useCallback((item) => ({
    onPointerDown: (e) => {
      if (e.button || stop.current || (e.pointerType !== "mouse" && !e.target.closest(".grip"))) return;
      if (e.target.closest(".ib")) return;
      const from = { x: e.clientX, y: e.clientY };
      const scroller = e.currentTarget.closest(".panel__body");
      let at = from; let on = false; let over = null; let raf = 0; let wait = 0;
      // étapes : place d'origine de chaque ligne, sans compter son déplacement à l'écran
      const list = item.type === "stop" ? e.currentTarget.parentElement : null;
      const rows = list && (() => { const y0 = list.getBoundingClientRect().top - list.offsetTop; return [...list.querySelectorAll("[data-drop]")].map((el) => ({ id: el.dataset.drop, top: y0 + el.offsetTop, bottom: y0 + el.offsetTop + el.offsetHeight })); });
      const scroll0 = scroller?.scrollTop ?? 0;
      const size = e.currentTarget.offsetHeight;
      const target = () => {
        if (rows) { // une étape prend la place la plus proche, même si le doigt sort de la liste
          let best = null; let gap = Infinity;
          for (const q of rows()) { const d = Math.abs(at.y - (q.top + q.bottom) / 2); if (d < gap) { gap = d; best = q; } }
          return best?.id ?? null;
        }
        const el = document.elementFromPoint(at.x, at.y);
        return (item.type === "track" ? el?.closest('[data-drop^="folder:"]') : el?.closest("[data-drop]"))?.dataset.drop ?? null;
      };
      const look = () => { const o = target(); if (o !== over) { if (rows && over) haptic(); over = o; clearTimeout(wait); if (o) wait = setTimeout(() => cb.current.onHover?.(o), 550); } setDrag({ item, ...at, over, size, dy: at.y - from.y + (scroller?.scrollTop ?? 0) - scroll0 }); };
      let since = 0;
      const roll = (t) => { // près du bord, la liste avance doucement, sans dépasser sa première ni sa dernière ligne
        raf = requestAnimationFrame(roll);
        if (!scroller) return;
        const r = scroller.getBoundingClientRect();
        let v = at.y < r.top + 36 && at.y < from.y - 12 ? at.y - r.top - 36 : at.y > r.bottom - 36 && at.y > from.y + 12 ? at.y - r.bottom + 36 : 0;
        if (v && rows) { const l = rows(); const room = v < 0 ? l[0].top - r.top : l[l.length - 1].bottom - r.bottom; v = v < 0 ? Math.min(0, Math.max(v, room * 6)) : Math.max(0, Math.min(v, room * 6)); }
        if (!v) { since = 0; return; }
        since ||= t;
        if (t - since < 180) return;
        scroller.scrollTop += Math.sign(v) * Math.max(1, Math.min(6, Math.abs(v) / 6)); look();
      };
      const move = (ev) => { if (ev.pointerId !== e.pointerId) return; at = { x: ev.clientX, y: ev.clientY }; if (!on) { if (Math.hypot(at.x - from.x, at.y - from.y) < 6) return; on = true; document.body.classList.add("is-dragging"); haptic(); raf = requestAnimationFrame(roll); } ev.preventDefault(); look(); };
      const end = (ok) => {
        cancelAnimationFrame(raf); clearTimeout(wait); stop.current = null;
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cancel); window.removeEventListener("keydown", key, true);
        document.body.classList.remove("is-dragging"); setDrag(null);
        if (!on) return;
        const mute = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; // le relâchement n'est pas un clic
        window.addEventListener("click", mute, true); setTimeout(() => window.removeEventListener("click", mute, true), 60);
        if (ok && over) cb.current.onDrop(item, over);
      };
      const up = () => end(true);
      const cancel = () => end(false);
      const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); end(false); } };
      window.addEventListener("pointermove", move, { passive: false }); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", cancel); window.addEventListener("keydown", key, true);
      stop.current = cancel;
    },
    onDragStart: (e) => e.preventDefault(),
  }), []);
  return { drag, props };
}
/** Déplacement des lignes pendant qu'on trie : celle que l'on tient suit le doigt, les autres lui font place */
export const slide = (drag, i, n) => {
  if (!drag || drag.item.type !== "stop") return undefined;
  const from = drag.item.i; const to = drag.over ? Number(drag.over.slice(5)) : from;
  if (i === from) return { transform: `translateY(${Math.max(-from * drag.size, Math.min((n - 1 - from) * drag.size, drag.dy))}px)`, position: "relative", zIndex: 2 };
  const by = i > from && i <= to ? -drag.size : i < from && i >= to ? drag.size : 0;
  return { transform: `translateY(${by}px)`, transition: "transform .16s" };
};
export const Ghost = ({ drag }) => drag && <div className="ghost" style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 8}px)` }}>{drag.item.type === "track" ? <I n="route" s={18} /> : <I n="to" s={18} />}{drag.item.label}</div>;
