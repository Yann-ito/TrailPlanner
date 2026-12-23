/* Utilitaires, itinéraires, GPX, fiches des lieux — partagés par toute l'app */
import { native } from "./native.js";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";

export const ROUTE_COLOR = "#D6007A"; // teinte absente de la carte : ni forêt, ni route, ni eau
export const ORS_URL = "https://api.openrouteservice.org/v2/directions/foot-hiking/geojson";
export const BROUTER_URL = "https://brouter.de/brouter";
export const TENT_GLYPH = '<path d="M12 4 3 20h18L12 4zM12 4v16M9 20l3-6 3 6"/>';
export const HUT_GLYPH = '<path d="M3 12 12 4l9 8M6 10.5V20h12v-9.5M10 20v-5h4v5"/>';
export const DROP_GLYPH = '<path d="M12 4s-6 6.4-6 10.2a6 6 0 0 0 12 0C18 10.4 12 4 12 4z" fill="currentColor" stroke="none"/>';
export const VIEW_GLYPH = '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>';
export const DANGER_GLYPH = '<path d="M12 2.8 21.2 12 12 21.2 2.8 12z"/><path d="M12 7.8v5.2M12 16.2v.3"/>';
export const PARKING_GLYPH = '<path d="M8 20V4h5a4.5 4.5 0 0 1 0 9H8"/>';
export const PIN_GLYPH = '<path d="M12 21s-6.5-6.4-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 14.6 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>';
export const FOOD_GLYPH = '<path d="M8 3.5v17M5.5 3.5v4.5a2.5 2.5 0 0 0 5 0V3.5M16.5 20.5v-17c2.2 1.3 3 3.6 3 6.8h-3"/>';
export const BED_GLYPH = '<path d="M3 19V6.5M3 14.5h18V19M21 14.5V12a3 3 0 0 0-3-3h-7v5.5"/><circle cx="7" cy="11" r="1.7"/>';
export const glyphSvg = (g) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${g}</svg>`;
export const SPOT_KINDS = {
  bivouac: { label: "Bivouac", color: "#D9481C", glyph: TENT_GLYPH, gpx: "Campground" },
  water: { label: "Point d'eau", color: "#2F7FD0", glyph: DROP_GLYPH, gpx: "Drinking Water" },
  refuge: { label: "Refuge / abri", color: "#8A5A2B", glyph: HUT_GLYPH, gpx: "Lodge" },
  viewpoint: { label: "Point de vue", color: "#E07B1F", glyph: VIEW_GLYPH, gpx: "Scenic Area" },
  danger: { label: "Danger", color: "#C62828", glyph: DANGER_GLYPH, gpx: "Danger Area" },
  parking: { label: "Parking", color: "#2F6FD0", glyph: PARKING_GLYPH, gpx: "Parking Area" },
  marker: { label: "Marqueur", color: "#5B4BB0", glyph: PIN_GLYPH, gpx: "Flag, Blue" },
};
export const spotKind = (kind) => SPOT_KINDS[kind] ?? SPOT_KINDS.marker;
export const toRad = (d) => (d * Math.PI) / 180;

/** Distance en mètres entre deux points [lng, lat] */
export function haversine([lng1, lat1], [lng2, lat2]) {
  const R = 6371008.8;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
export const fmtDist = (m) => (m < 1000 ? `${nf.format(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1).replace(".", ",")} km`);
export const fmtDur = (s) => {
  const all = Math.round(s / 60);
  const h = Math.floor(all / 60);
  const m = all % 60;
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`;
};
export const fmtCoord = (v) => v.toFixed(5);

export const boundsToBbox = (b) => ({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() });

export function bboxDims(bbox) {
  const midLat = (bbox.south + bbox.north) / 2;
  const widthKm = haversine([bbox.west, midLat], [bbox.east, midLat]) / 1000;
  const heightKm = haversine([bbox.west, bbox.south], [bbox.west, bbox.north]) / 1000;
  return { widthKm, heightKm, areaKm2: widthKm * heightKm };
}

export function downloadBlob(blob, filename) {
  if (native) { // application iOS : feuille de partage (Fichiers, AirDrop, Mail, impression…)
    const r = new FileReader();
    r.onload = () => native.send("share", { name: filename, mime: blob.type, base64: String(r.result).split(",")[1] ?? "" });
    r.readAsDataURL(blob);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const downloadText = (text, filename, mime) => downloadBlob(new Blob([text], { type: mime }), filename);

export const slugify = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "carte";

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Image indisponible : ${src}`));
    img.src = src;
  });
}

/* Projection Web Mercator (pixels globaux à un zoom z) */
export const WORLD = (z) => 256 * 2 ** z;
export const lng2px = (lng, z) => ((lng + 180) / 360) * WORLD(z);
export const lat2px = (lat, z) => {
  const s = Math.sin(toRad(lat));
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD(z);
};
export const px2lng = (px, z) => (px / WORLD(z)) * 360 - 180;
export const px2lat = (py, z) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - (2 * Math.PI * py) / WORLD(z)));

/** Dénivelés cumulés avec un seuil (ignore le bruit du modèle de terrain) */
export function climbStats(eles, threshold = 4) {
  let up = 0;
  let down = 0;
  let ref = eles[0] ?? 0;
  for (const e of eles) {
    const delta = e - ref;
    if (delta >= threshold) { up += delta; ref = e; } else if (delta <= -threshold) { down -= delta; ref = e; }
  }
  return { up, down };
}

/** Temps de marche (norme DIN 33466) : 4 km/h, 300 m/h en montée, 500 m/h en descente */
export function hikingDuration(distM, up, down) {
  const horizontal = distM / 1000 / 4;
  const vertical = up / 300 + down / 500;
  return (Math.max(horizontal, vertical) + Math.min(horizontal, vertical) / 2) * 3600;
}

export function buildRoute(coordinates, known = {}) {
  let d = 0;
  const profile = coordinates.map((c, i) => {
    if (i) d += haversine(coordinates[i - 1], c);
    return { d, ele: c[2] ?? 0 };
  });
  const climb = climbStats(profile.map((pt) => pt.ele));
  const distance = known.distance ?? d;
  const ascent = known.ascent ?? climb.up;
  const descent = known.descent ?? climb.down;
  return { coordinates, profile, distance, ascent, descent, duration: hikingDuration(distance, ascent, descent) };
}

/** BRouter (brouter.de) : gratuit, sans clé, profil « randonnée montagne », altitude incluse */
export async function fetchRouteBRouter(waypoints, signal) {
  const lonlats = waypoints.map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join("|");
  const url = `${BROUTER_URL}?lonlats=${lonlats}&profile=hiking-mountain&alternativeidx=0&format=geojson`;
  let res;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("BRouter ne répond pas. Vérifiez votre connexion et réessayez.");
  }
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Pas de tracé possible : une étape est peut-être trop loin d'un chemin. (${text.trim().slice(0, 90) || res.status})`);
  }
  const feature = JSON.parse(text).features?.[0];
  if (!feature) throw new Error("Aucun itinéraire trouvé.");
  return buildRoute(feature.geometry.coordinates, { distance: Number(feature.properties["track-length"]) || undefined });
}

/** OpenRouteService (profil foot-hiking) : nécessite une clé gratuite */
export async function fetchRouteORS(waypoints, apiKey, signal) {
  let res;
  try {
    res = await fetch(ORS_URL, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Authorization: apiKey },
      body: JSON.stringify({
        coordinates: waypoints.map((w) => [w.lng, w.lat]), // ORS : [lng, lat]
        elevation: true,
        instructions: false,
        units: "m",
      }),
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    // Sans en-têtes CORS sur ses réponses d'erreur, ORS ne donne qu'un « Failed to fetch »
    throw new Error("OpenRouteService refuse la requête (clé invalide ou service indisponible). Passez sur BRouter, sans clé.");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) throw new Error("Clé OpenRouteService refusée : vérifiez-la ou passez sur BRouter.");
    throw new Error(body?.error?.message ?? `OpenRouteService ${res.status}`);
  }
  const feature = (await res.json()).features?.[0];
  if (!feature) throw new Error("Aucun itinéraire trouvé.");
  return buildRoute(feature.geometry.coordinates, {
    distance: feature.properties.summary?.distance,
    ascent: feature.properties.ascent,
    descent: feature.properties.descent,
  });
}

/* Sert aux fiches des lieux (services « Repas ») */
export const FOOD = new Set(["restaurant", "cafe", "bar", "pub", "biergarten", "fast_food"]);
export const samePt = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

export const GPX_SYM = { water: "Drinking Water", bivouac: "Campground", refuge: "Lodge", food: "Restaurant", lodging: "Lodging", viewpoint: "Scenic Area" };
export const xmlEsc = (v) => String(v ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

export const wptXml = (w) =>
  `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lng.toFixed(6)}">` +
  `<name>${xmlEsc(w.name)}</name>` +
  (w.desc ? `<desc>${xmlEsc(w.desc)}</desc>` : "") +
  (w.sym ? `<sym>${xmlEsc(w.sym)}</sym>` : "") +
  (w.type ? `<type>${xmlEsc(w.type)}</type>` : "") +
  `</wpt>`;

/** GPX 1.1 : points (wpt) + trace (trk) — lisible par Organic Maps, OsmAnd, Komoot, Garmin… */
export function buildGPX({ name, waypoints = [], track = null, times = null }) {
  const trk = track
    ? `
  <trk>
    <name>${xmlEsc(name)}</name>
    <trkseg>
${track.map(([lng, lat, ele], i) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${ele != null ? `<ele>${ele.toFixed(1)}</ele>` : ""}${times?.[i] ? `<time>${new Date(times[i] * 1000).toISOString()}</time>` : ""}</trkpt>`).join("\n")}
    </trkseg>
  </trk>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TrailPlanner" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${xmlEsc(name)}</name><time>${new Date().toISOString()}</time></metadata>
${waypoints.map(wptXml).join("\n")}${trk}
</gpx>
`;
}

/** Distance (m) entre un point et le tracé — approximation plane locale, suffisante à < 1 km */
export function distanceToTrack({ lat, lng }, coords) {
  const k = Math.cos(toRad(lat));
  let best = Infinity;
  for (let i = 1; i < coords.length; i++) {
    const ax = (coords[i - 1][0] - lng) * k;
    const ay = coords[i - 1][1] - lat;
    const dx = (coords[i][0] - lng) * k - ax;
    const dy = coords[i][1] - lat - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    best = Math.min(best, px * px + py * py);
  }
  return Math.sqrt(best) * 111320;
}

/** Lit les points (wpt) d'un fichier GPX et les convertit en spots */
export async function parseGpxSpots(file) {
  const doc = new DOMParser().parseFromString(await file.text(), "application/xml");
  return [...doc.getElementsByTagName("wpt")]
    .map((w) => {
      const text = (tag) => w.getElementsByTagName(tag)[0]?.textContent?.trim() ?? "";
      const hint = `${text("sym")} ${text("type")}`.toLowerCase();
      const kind = /water|eau|source|spring/.test(hint) ? "water"
        : /lodge|hut|refuge|shelter|abri/.test(hint) ? "refuge"
        : /camp|bivouac|tent/.test(hint) ? "bivouac"
        : /scenic|view|vue|belv/.test(hint) ? "viewpoint"
        : /danger|warning/.test(hint) ? "danger"
        : /parking/.test(hint) ? "parking"
        : "marker";
      return {
        id: crypto.randomUUID(),
        lat: Number(w.getAttribute("lat")),
        lng: Number(w.getAttribute("lon")),
        name: text("name") || "Spot importé",
        kind,
        note: text("desc"),
        createdAt: Date.now(),
      };
    })
    .filter((spot) => Number.isFinite(spot.lat) && Number.isFinite(spot.lng));
}

/* Horaires OSM (« Mo-Fr 08:00-18:00; Sa off ») → français lisible */
export const OH_DAYS = { Mo: "lun.", Tu: "mar.", We: "mer.", Th: "jeu.", Fr: "ven.", Sa: "sam.", Su: "dim.", PH: "jours fériés", SH: "vacances scolaires" };
export const OH_MONTHS = { Jan: "janv.", Feb: "févr.", Mar: "mars", Apr: "avr.", May: "mai", Jun: "juin", Jul: "juil.", Aug: "août", Sep: "sept.", Oct: "oct.", Nov: "nov.", Dec: "déc." };

export function formatOpeningHours(oh) {
  if (!oh) return [];
  if (oh.trim() === "24/7") return ["Ouvert 24 h/24, 7 j/7"];
  return oh.split(/\s*;\s*/).filter(Boolean).map((rule) => rule
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b/g, (m) => OH_DAYS[m])
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (m) => OH_MONTHS[m])
    .replace(/\b(off|closed)\b/gi, "fermé")
    .replace(/\bopen\b/gi, "ouvert")
    .replace(/\bsunrise\b/g, "lever du soleil")
    .replace(/\bsunset\b/g, "coucher du soleil")
    .replace(/(\d{1,2}):(\d{2})/g, (_, h, m) => `${Number(h)}h${m === "00" ? "" : m}`)
    .replace(/\s*-\s*/g, "–")
    .replace(/,(?=\S)/g, ", "));
}

/** Services déduits des tags OSM (repas, dortoir, Wi-Fi…) */
export function poiServices(t) {
  const out = [];
  const yes = (v) => Boolean(v) && v !== "no";
  if (yes(t.food) || yes(t.meals) || yes(t.catering) || FOOD.has(t.amenity)) out.push("Repas");
  if (t.cuisine) out.push(`Cuisine ${t.cuisine.replace(/_/g, " ").replace(/;/g, ", ")}`);
  if (yes(t.dormitory)) out.push("Dortoir");
  if (t.beds) out.push(`${t.beds} lits`);
  else if (t.capacity) out.push(`${t.capacity} places`);
  if (t.rooms) out.push(`${t.rooms} chambres`);
  if (["wlan", "yes", "wifi"].includes(t.internet_access)) out.push(t["internet_access:fee"] === "yes" ? "Wi-Fi payant" : "Wi-Fi");
  if (yes(t.shower)) out.push("Douche");
  if (yes(t.toilets)) out.push("Toilettes");
  if (t.drinking_water === "yes") out.push("Eau potable");
  if (t.drinking_water === "no") out.push("Eau non potable");
  if (yes(t.fireplace) || yes(t.stove)) out.push("Poêle / cheminée");
  if (yes(t.mattress)) out.push("Matelas");
  if (yes(t.blankets) || yes(t.blanket)) out.push("Couvertures");
  if (yes(t.power_supply)) out.push("Électricité");
  if (yes(t.outdoor_seating)) out.push("Terrasse");
  if (yes(t.self_service)) out.push("Self-service");
  if (t.reservation === "required") out.push("Réservation obligatoire");
  else if (t.reservation === "recommended" || t.reservation === "yes") out.push("Réservation conseillée");
  if (t.fee === "no") out.push("Gratuit");
  else if (t.fee === "yes") out.push("Payant");
  if (t.wheelchair === "yes") out.push("Accessible fauteuil");
  if (t.dog === "yes") out.push("Chiens acceptés");
  else if (t.dog === "no") out.push("Chiens interdits");
  return out;
}

export const firstValue = (v) => (v ? String(v).split(";")[0].trim() : "");

export function PoiDetails({ tags }) {
  const desc = tags["description:fr"] ?? tags.description;
  const hours = formatOpeningHours(tags.opening_hours);
  const season = tags.seasonal && tags.seasonal !== "no" ? (tags.seasonal === "yes" ? "Ouvert en saison" : `Saison : ${tags.seasonal}`) : null;
  const services = poiServices(tags);
  const phone = firstValue(tags.phone ?? tags["contact:phone"]);
  const website = firstValue(tags.website ?? tags["contact:website"]);
  const email = firstValue(tags.email ?? tags["contact:email"]);
  const meta = [tags.ele && `${tags.ele} m`, tags.operator && `Géré par ${tags.operator}`].filter(Boolean).join(" · ");
  const empty = !desc && !hours.length && !season && !services.length && !phone && !website && !email;

  return (
    <div className="tp-popup__details">
      {meta && <div className="tp-popup__meta">{meta}</div>}
      {desc && <p className="tp-popup__desc">{desc}</p>}
      {(hours.length > 0 || season) && (
        <div className="tp-popup__block">
          <div className="tp-popup__label">Horaires</div>
          {hours.map((h, i) => <div key={i}>{h}</div>)}
          {season && <div>{season}</div>}
        </div>
      )}
      {services.length > 0 && (
        <div className="tp-popup__block">
          <div className="tp-popup__label">Services</div>
          <div className="tp-popup__chips">{services.map((sv) => <span key={sv}>{sv}</span>)}</div>
        </div>
      )}
      {(phone || website || email) && (
        <div className="tp-popup__block tp-popup__contact">
          {phone && <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>}
          {website && <a href={/^https?:\/\//i.test(website) ? website : `https://${website}`} target="_blank" rel="noreferrer">Site web</a>}
          {email && <a href={`mailto:${email}`}>E-mail</a>}
        </div>
      )}
      {empty && <p className="tp-popup__empty">Pas d'informations détaillées dans OpenStreetMap.</p>}
    </div>
  );
}

export function Switch({ checked, onChange, label }) {
  return (
    <span className="tp-switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span />
    </span>
  );
}

/* ── Profil altimétrique interactif ─────────────────────────── */
export const PROFILE = { W: 320, H: 120, l: 34, r: 8, t: 10, b: 20 };

export function ElevationProfile({ profile, onHover, color = ROUTE_COLOR }) {
  const { W, H } = PROFILE;
  const iw = W - PROFILE.l - PROFILE.r;
  const ih = H - PROFILE.t - PROFILE.b;
  const [idx, setIdx] = useState(null);
  const last = useRef(null);
  const hover = useRef(onHover);
  hover.current = onHover;
  useEffect(() => { last.current = null; setIdx(null); return () => hover.current(null); }, [profile]);

  const model = useMemo(() => {
    if (!profile?.length) return null;
    const total = profile.at(-1).d || 1;
    let min = Infinity;
    let max = -Infinity;
    for (const p of profile) { min = Math.min(min, p.ele); max = Math.max(max, p.ele); }
    const pad = Math.max(10, (max - min) * 0.12);
    const lo = min - pad;
    const hi = max + pad;
    const x = (d) => PROFILE.l + (d / total) * iw;
    const y = (e) => PROFILE.t + (1 - (e - lo) / (hi - lo)) * ih;
    const step = Math.max(1, Math.floor(profile.length / 400));
    const pts = profile.filter((_, i) => i % step === 0);
    if (pts.at(-1) !== profile.at(-1)) pts.push(profile.at(-1));
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.d).toFixed(1)},${y(p.ele).toFixed(1)}`).join("");
    const area = `${line}L${x(total).toFixed(1)},${PROFILE.t + ih}L${PROFILE.l},${PROFILE.t + ih}Z`;
    return { total, min, max, x, y, line, area };
  }, [profile, iw, ih]);

  // Un geste parti à l'horizontale reste sur le profil, même si le doigt dévie ensuite
  const box = useCallback((el) => {
    if (!el) return;
    let from = null; let lock = null;
    el.addEventListener("touchstart", (e) => { from = e.touches[0]; lock = null; }, { passive: true });
    el.addEventListener("touchmove", (e) => { const t = e.touches[0]; if (lock == null) { const x = Math.abs(t.clientX - from.clientX); const y = Math.abs(t.clientY - from.clientY); if (x + y < 4) return; lock = x >= y; } if (lock && e.cancelable) e.preventDefault(); }, { passive: false });
  }, []);

  if (!model) return null;

  const readAt = (el, clientX) => {
    const r = el.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    const d = Math.min(Math.max((sx - PROFILE.l) / iw, 0), 1) * model.total;
    let lo = 0;
    let hi = profile.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (profile[m].d < d) lo = m + 1; else hi = m;
    }
    if (lo === last.current) return;
    last.current = lo;
    setIdx(lo);
    onHover(lo);
  };
  // Au doigt : glisser à l'horizontale lit le profil, à la verticale fait défiler la feuille. La dernière lecture reste affichée.
  const down = (e) => { if (e.pointerType !== "mouse") { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* geste déjà terminé */ } } readAt(e.currentTarget, e.clientX); };
  const move = (e) => { if (e.pointerType === "mouse" || e.buttons || e.pressure > 0) readAt(e.currentTarget, e.clientX); };
  const leave = (e) => { if (e.pointerType === "mouse") { last.current = null; setIdx(null); onHover(null); } };
  const hp = idx != null ? profile[idx] : null;
  let slope = 0;
  if (hp) { let a = idx; let b = idx; while (a > 0 && hp.d - profile[a].d < 40) a--; while (b < profile.length - 1 && profile[b].d - hp.d < 40) b++; const d = profile[b].d - profile[a].d; slope = d ? Math.round(((profile[b].ele - profile[a].ele) / d) * 100) : 0; }
  const mono = "IBM Plex Mono, monospace";

  return (
    <div className="tp-profile" ref={box}>
      <div className="tp-profile__readout">
        {hp ? `${fmtDist(hp.d)} · ${nf.format(Math.round(hp.ele))} m · pente ${slope} %` : (window.matchMedia("(pointer: coarse)").matches ? "Glissez le doigt sur le profil" : "Survolez le profil")}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} onPointerDown={down} onPointerMove={move} onPointerLeave={leave} role="img" aria-label="Profil altimétrique">
        <defs>
          <linearGradient id="tp-profile-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".3" />
            <stop offset="1" stopColor={color} stopOpacity=".04" />
          </linearGradient>
        </defs>
        {[model.max, (model.min + model.max) / 2, model.min].map((v, i) => (
          <g key={i}>
            <line x1={PROFILE.l} x2={W - PROFILE.r} y1={model.y(v)} y2={model.y(v)} stroke="#DDD4C2" strokeDasharray="2 3" />
            <text x={PROFILE.l - 5} y={model.y(v) + 3} textAnchor="end" fontSize="9" fontFamily={mono} fill="#8C908A">{nf.format(v)}</text>
          </g>
        ))}
        <path d={model.area} fill="url(#tp-profile-fill)" />
        <path d={model.line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
        <text x={PROFILE.l} y={H - 5} fontSize="9" fontFamily={mono} fill="#8C908A">0</text>
        <text x={W - PROFILE.r} y={H - 5} textAnchor="end" fontSize="9" fontFamily={mono} fill="#8C908A">{fmtDist(model.total)}</text>
        {hp && (
          <g>
            <line x1={model.x(hp.d)} x2={model.x(hp.d)} y1={PROFILE.t} y2={PROFILE.t + ih} stroke="#1D211F" strokeWidth="1" />
            <circle cx={model.x(hp.d)} cy={model.y(hp.ele)} r="3.5" fill="#1D211F" stroke="#FFFDF8" strokeWidth="1.5" />
          </g>
        )}
      </svg>
    </div>
  );
}

