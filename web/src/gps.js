/* ═══════════════════════════════════════════════════════════════
   GPS : position, précision, cap, et enregistrement d'une sortie.
   Une seule logique pour le navigateur et l'application iOS ; seule la source des positions change.
═══════════════════════════════════════════════════════════════ */
import { haversine } from "./core.jsx";
import { native } from "./native.js";
import { onHold, mirror, recovered } from "./vault.js";

const KEY = "trailplanner.rec";
const GOOD = 40; // m : au-delà, une position ne compte pas dans la sortie enregistrée
const CLIMB = 6; // m : variation d'altitude retenue, pour ne pas compter le bruit du GPS
const STALE = 20000;
const readRec = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };

/** Ajoute une position à la sortie, ou l'écarte si elle est imprécise, trop proche ou aberrante */
export function addFix(rec, f) {
  if (!(f.acc <= GOOD)) return rec;
  const last = rec.pts[rec.pts.length - 1]; // [lng, lat, alt, t]
  const alt = f.alt != null && (f.altAcc == null || f.altAcc <= 30) ? Math.round(f.alt * 10) / 10 : null;
  const p = [Number(f.lng.toFixed(6)), Number(f.lat.toFixed(6)), alt, f.t];
  if (!last || rec.gap) return { ...rec, gap: false, pts: [...rec.pts, p], ref: alt ?? rec.ref };
  const dt = (f.t - last[3]) / 1000;
  if (dt <= 0) return rec;
  const d = haversine(last, p);
  if (d < Math.max(4, Math.min(12, f.acc * 0.4))) return rec; // immobile : le point danse sur place
  if (d / dt > 55) return rec; // saut impossible
  let { ref, up, down } = rec;
  if (alt != null) { if (ref == null) ref = alt; else if (Math.abs(alt - ref) >= CLIMB) { if (alt > ref) up += alt - ref; else down += ref - alt; ref = alt; } }
  return { ...rec, pts: [...rec.pts, p], dist: rec.dist + d, ref, up, down };
}

class Gps {
  state = { status: "off", fix: null, heading: null, rec: readRec(), limited: false, progress: null };
  subs = new Set();
  wid = null; clock = null; seen = 0; turned = false; writes = 0; lock = null;
  subscribe = (f) => { this.subs.add(f); return () => this.subs.delete(f); };
  getSnapshot = () => this.state;
  set(p) { this.state = { ...this.state, ...p }; this.subs.forEach((f) => f()); }

  constructor() {
    if (native) {
      window.trailNative = {
        fix: (f) => this.onNative([f]), batch: (l) => this.onNative(l, true),
        heading: (h) => this.set({ heading: h }),
        status: (s, limited) => this.set({ status: s === "ok" && !this.state.fix ? "searching" : s, limited: !!limited }),
        wake: () => { if (this.recording) native.send("since", { seq: this.state.rec.seq ?? 0 }); },
        openFile: (name, text) => window.dispatchEvent(new CustomEvent("trail-file", { detail: new File([text], name, { type: "application/gpx+xml" }) })),
      };
    }
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") this.keep(true); else { this.awake(); this.check(); } });
    window.addEventListener("pagehide", () => this.keep(true));
    this.resumeSaved();
    if (onHold("rec")) recovered.then((r) => { if (r.rec?.pts && !this.state.rec) { this.set({ rec: r.rec }); this.keep(true); this.resumeSaved(); } });
  }
  /** Sortie en cours au moment d'une fermeture : elle reprend */
  resumeSaved() {
    if (this.recording) setTimeout(() => { this.start(); if (native) { native.send("record", { on: true, id: this.state.rec.id }); native.send("since", { seq: this.state.rec.seq ?? 0 }); } }, 0); // reprise après une fermeture
  }
  get recording() { return !!this.state.rec && !this.state.rec.paused; }

  start() {
    if (native) { if (this.state.status === "off" || this.state.status === "denied") { this.set({ status: "searching" }); native.send("start"); } this.tick(); return; }
    if (this.wid != null) return;
    if (!navigator.geolocation || window.isSecureContext === false) { this.set({ status: "unsupported" }); return; }
    this.set({ status: "searching" });
    this.wid = navigator.geolocation.watchPosition(
      ({ coords: c, timestamp }) => this.onFix({ lng: c.longitude, lat: c.latitude, acc: c.accuracy, alt: c.altitude, altAcc: c.altitudeAccuracy, speed: c.speed, course: Number.isFinite(c.heading) ? c.heading : null, t: timestamp || Date.now() }),
      (e) => { // seul un refus arrête tout : une position momentanément absente revient d'elle-même
        if (e.code === 1) { navigator.geolocation.clearWatch(this.wid); this.wid = null; clearInterval(this.clock); this.clock = null; this.set({ status: "denied", fix: null }); } else if (!this.state.fix) this.set({ status: "searching" }); else this.check();
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
    this.tick();
  }
  tick() { this.clock ??= setInterval(() => this.check(), 5000); }
  check() { if (this.state.fix && this.state.status === "ok" && Date.now() - this.seen > STALE) this.set({ status: "lost" }); }
  stop() {
    if (this.recording) return;
    if (native) native.send("stop"); else if (this.wid != null) navigator.geolocation.clearWatch(this.wid);
    this.wid = null; clearInterval(this.clock); this.clock = null;
    this.compass(false);
    this.set({ status: "off", fix: null, heading: null });
  }
  onFix(f) {
    if (!Number.isFinite(f.lng) || !Number.isFinite(f.lat)) return;
    const old = this.state.fix;
    if (old && f.t < old.t) return;
    if (old && f.acc > 100 && f.acc > old.acc * 3 && f.t - old.t < 10000) return; // une antenne-relais ne remplace pas un bon point GPS
    this.seen = Date.now();
    this.set({ fix: f, status: "ok", rec: this.recording ? this.log(this.state.rec, [f]) : this.state.rec });
  }
  /** iOS numérote ses positions : celles prises écran éteint sont redemandées, aucune n'est comptée deux fois */
  onNative(list, batch) {
    if (!list.length) return;
    const rec = this.state.rec;
    if (this.recording && !batch && list[0].seq > (rec.seq ?? 0) + 1) { native.send("since", { seq: rec.seq ?? 0 }); }
    else if (this.recording) { const fresh = list.filter((f) => f.seq > (rec.seq ?? 0)); if (fresh.length) this.set({ rec: this.log({ ...rec, seq: fresh[fresh.length - 1].seq }, fresh) }); }
    const f = list[list.length - 1];
    if (Date.now() - f.t < 60000 && !(this.state.fix && f.t < this.state.fix.t)) { this.seen = Date.now(); this.set({ fix: f, status: "ok" }); }
  }
  log(rec, list) { const next = list.reduce(addFix, rec); if (next.pts !== rec.pts || list.length > 1) { this.pending = next; if (++this.writes % 5 === 0 || list.length > 1) setTimeout(() => this.keep(), 0); } return next; }
  keep(force) { if (this.state.rec && (force || this.pending)) { this.pending = null; const json = JSON.stringify(this.state.rec); mirror("rec", json); try { localStorage.setItem(KEY, json); } catch { /* espace plein : la sortie reste en mémoire */ } } }

  record() { const rec = { id: String(Date.now()), start: Date.now(), since: Date.now(), done: 0, pts: [], dist: 0, up: 0, down: 0, ref: null, seq: 0, paused: false }; this.set({ rec }); this.keep(true); native?.send("record", { on: true, id: rec.id }); this.start(); this.awake(); }
  pause() { const r = this.state.rec; if (!r || r.paused) return; this.set({ rec: { ...r, paused: true, done: r.done + Date.now() - r.since } }); this.keep(true); native?.send("record", { on: false, id: r.id }); this.awake(); }
  resume() { const r = this.state.rec; if (!r?.paused) return; this.set({ rec: { ...r, paused: false, since: Date.now(), gap: true } }); this.keep(true); native?.send("record", { on: true, id: r.id }); this.start(); this.awake(); }
  /** Termine la sortie et rend ses points ; `clear` l'oublie une fois rangée */
  clear() { const r = this.state.rec; this.set({ rec: null }); this.pending = null; mirror("rec", "null"); try { localStorage.setItem(KEY, "null"); } catch { /* rien */ } if (r) native?.send("record", { on: false, id: "" }); this.awake(); }
  static time(r) { return r ? r.done + (r.paused ? 0 : Date.now() - r.since) : 0; }

  async awake() { // navigateur : l'écran reste allumé pendant l'enregistrement, sinon le GPS s'arrête
    if (native) return;
    try { if (this.recording && document.visibilityState === "visible") { if (!this.lock || this.lock.released) this.lock = await navigator.wakeLock?.request("screen"); } else { await this.lock?.release(); this.lock = null; } } catch { /* refusé : sans conséquence */ }
  }
  /** Boussole : allumée seulement quand la carte tourne avec le marcheur. Sur iPhone, elle demande un accord après un geste */
  async compass(on = true) {
    if (on === this.turned) return;
    if (!on) { this.turned = false; if (native) native.send("compass", { on: false }); else this.unturn?.(); this.set({ heading: null }); return; }
    this.turned = true;
    if (native) { native.send("compass", { on: true }); return; }
    try { if (window.DeviceOrientationEvent?.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== "granted") { this.turned = false; return; } } catch { this.turned = false; return; }
    let last = 0;
    const hear = (e) => {
      const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null);
      if (h == null || Date.now() - last < 150) return;
      const v = (h + (screen.orientation?.angle ?? 0)) % 360;
      const old = this.state.heading;
      if (old != null && Math.abs(((v - old + 540) % 360) - 180) < 3) return; // tremblement de la main
      last = Date.now(); this.set({ heading: v });
    };
    const type = "ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation";
    window.addEventListener(type, hear);
    this.unturn = () => window.removeEventListener(type, hear);
    if (!this.turned) this.unturn();
  }
}
export const recTime = Gps.time;
export const gps = new Gps();

/** Où en est-on sur le tracé : distance au chemin, reste à parcourir. `from` : avancée connue, pour les allers-retours et les boucles */
export function progressOn(route, fix, from = null) {
  const { coordinates: c, profile } = route;
  const k = Math.cos((fix.lat * Math.PI) / 180) * 111320;
  const scan = (a, b) => {
    let best = { off: Infinity };
    for (let i = 1; i < c.length; i++) {
      if (profile[i].d < a || profile[i - 1].d > b) continue;
      const ax = (c[i - 1][0] - fix.lng) * k; const ay = (c[i - 1][1] - fix.lat) * 111320;
      const dx = (c[i][0] - c[i - 1][0]) * k; const dy = (c[i][1] - c[i - 1][1]) * 111320;
      const l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
      const off = Math.hypot(ax + t * dx, ay + t * dy);
      if (off < best.off - 0.5) best = { off, i, at: profile[i - 1].d + (profile[i].d - profile[i - 1].d) * t };
    }
    return best;
  };
  let r = from != null ? scan(from - 150, from + 1200) : { off: Infinity };
  if (r.off > Math.max(45, fix.acc)) { const all = scan(-1, Infinity); if (all.off < r.off - 20) r = all; }
  if (r.i == null) return null;
  let up = 0; let ref = c[r.i][2] ?? 0;
  for (let i = r.i; i < c.length; i++) { const z = c[i][2] ?? 0; if (Math.abs(z - ref) >= CLIMB) { if (z > ref) up += z - ref; ref = z; } }
  const total = profile[profile.length - 1].d;
  return { off: r.off, at: r.at, left: total - r.at, up, ratio: total ? r.at / total : 0 };
}
/** Tolérance avant de prévenir : large, et d'autant plus que le GPS est imprécis */
export const strayed = (p, fix) => p && p.off > Math.max(45, fix.acc * 1.5);
