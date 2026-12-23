/* ═══════════════════════════════════════════════════════════════
   Cartes à imprimer : une zone ou un tracé, sur une ou plusieurs
   feuilles à l'échelle, réunies dans un PDF
═══════════════════════════════════════════════════════════════ */
import { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { nf, fmtDist, fmtDur, downloadBlob, slugify, ROUTE_COLOR, Switch } from "./core.jsx";
import { I, Panel } from "./ui.jsx";
import { addImages, symbolSvg, traceColors } from "./omStyle.js";
import { printColors, autoInterval, INTERVALS } from "./printStyle.js";
import { loadRelief, elevSync } from "./dem.js";

const PAPER = { A4: [210, 297], A3: [297, 420] };
const MARGIN = 7; // mm
const FOOT = 15; // bandeau du bas, mm
const FOOT_NARROW = 27; // le même, sur plusieurs lignes, pour les cartes étroites
const PROFILE_H = 30; // profil sur une feuille unique, mm
const SCALES = [2000, 2500, 5000, 7500, 10000, 12500, 15000, 20000, 25000, 30000, 40000, 50000, 60000, 75000, 100000, 125000, 150000, 200000, 250000, 300000, 400000, 500000, 750000, 1000000];
export const MAX_SHEETS = 30;
const FREE_LONG = 600; // plus grand côté proposé d'office quand on imprime la zone exacte, mm
const FREE_MAX = 1250;

/** Finesse d'impression : 300 points par pouce, un peu moins sur les très grandes cartes */
function density([w, h]) {
  const small = navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900;
  const [side, area] = small ? [4096, 15e6] : [7600, 3.6e7];
  return Math.min(300 / 25.4, side / Math.max(w, h), Math.sqrt(area / (w * h)));
}
/** Pixels de rendu par mm : on vise le zoom 14, le plus riche des données (sentiers, noms, bâtiments) */
function renderPx(plan, lat) {
  const wanted = (plan.scale / 1000 / ((78271.517 * Math.cos((lat * Math.PI) / 180)) / 16384)) * 1.01;
  return Math.max(6, Math.min(16, wanted, 9000 / Math.max(...plan.mapMm)));
}

const R = 6378137;
const mercX = (lng) => (R * lng * Math.PI) / 180;
const mercY = (lat) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const invX = (x) => ((x / R) * 180) / Math.PI;
const invY = (y) => (Math.atan(Math.sinh(y / R)) * 180) / Math.PI;
export const bboxOf = (coords, pad = 0) => {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const dx = Math.max((e - w) * pad, 0.003);
  const dy = Math.max((n - s) * pad, 0.002);
  return pad ? { west: w - dx, east: e + dx, south: s - dy, north: n + dy } : { west: w, east: e, south: s, north: n };
};

/** Dimensions au sol, en km, déjà mises en forme */
export function zoneKm(z) {
  const cos = Math.cos((((z.north + z.south) / 2) * Math.PI) / 180);
  const f = (m) => (m / 1000).toFixed(m < 1e4 ? 1 : 0).replace(".", ",");
  return { w: f((mercX(z.east) - mercX(z.west)) * cos), h: f((mercY(z.north) - mercY(z.south)) * cos) };
}
/** Agrandit ou réduit une zone autour de son centre */
function stretch(z, kx, ky) {
  const [cx, cy] = [(z.west + z.east) / 2, (mercY(z.north) + mercY(z.south)) / 2];
  const [dx, dy] = [((z.east - z.west) / 2) * kx, ((mercY(z.north) - mercY(z.south)) / 2) * ky];
  return { west: cx - dx, east: cx + dx, south: invY(cy - dy), north: invY(cy + dy) };
}
/** Découpe une zone en feuilles ; scale = 0 → tout sur une seule feuille.
    format "free" : une page aux dimensions exactes de la zone ; `bare` retire marges, titre et échelle */
export function layout({ zone, coords, format, orient, scale, bare, all }) {
  const cos = Math.cos((((zone.north + zone.south) / 2) * Math.PI) / 180);
  const [x0, x1, y0, y1] = [mercX(zone.west), mercX(zone.east), mercY(zone.south), mercY(zone.north)];
  const zw = (x1 - x0) * cos; // mètres au sol
  const zh = (y1 - y0) * cos;
  if (format === "free") {
    const long = Math.max(zw, zh) * 1000;
    const s = scale || (SCALES.find((v) => long / v <= FREE_LONG) ?? Math.ceil(long / FREE_LONG / 1e5) * 1e5);
    const mapMm = [(zw * 1000) / s, (zh * 1000) / s];
    const margin = bare ? 0 : MARGIN;
    const foot = bare ? 0 : mapMm[0] < 170 ? FOOT_NARROW : FOOT;
    const width = bare ? mapMm[0] : Math.max(mapMm[0], 88) + 2 * margin; // une carte très étroite garde un titre lisible
    const paper = [width, mapMm[1] + 2 * margin + foot + (coords && !bare ? PROFILE_H : 0)];
    const sheet = { r: 0, c: 0, n: 1, center: [(zone.west + zone.east) / 2, invY((y0 + y1) / 2)], box: { ...zone } };
    return { sheets: [sheet], count: 1, scale: s, paper, mapMm, cols: 1, rows: 1, single: true, orient, free: true, bare, margin, ox: (width - mapMm[0]) / 2, foot, tooBig: long / s > FREE_MAX, tiny: long / s < 40 };
  }
  const plans = (orient === "auto" ? ["portrait", "landscape"] : [orient]).map((o) => {
    const [a, b] = PAPER[format];
    const paper = o === "portrait" ? [a, b] : [b, a];
    const area = (profile) => [paper[0] - 2 * MARGIN, paper[1] - 2 * MARGIN - FOOT - (profile && coords ? PROFILE_H : 0)];
    const withProfile = area(true);
    const single = !scale || (zw <= (withProfile[0] * scale) / 1000 && zh <= (withProfile[1] * scale) / 1000);
    const mapMm = area(single);
    const s = scale || (SCALES.find((v) => zw <= (mapMm[0] * v) / 1000 && zh <= (mapMm[1] * v) / 1000) ?? Math.ceil(Math.max(zw / mapMm[0], zh / mapMm[1]) / 100) * 100000);
    const w = (mapMm[0] * s) / 1000;
    const h = (mapMm[1] * s) / 1000;
    const lap = single ? 0 : 0.05; // recouvrement entre feuilles voisines
    const cols = Math.max(1, Math.ceil((zw - w * lap) / (w * (1 - lap)) - 1e-6));
    const rows = Math.max(1, Math.ceil((zh - h * lap) / (h * (1 - lap)) - 1e-6));
    const stepX = (w * (1 - lap)) / cos;
    const stepY = (h * (1 - lap)) / cos;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    let sheets = [];
    if (cols * rows <= 400) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const mx = cx + (c - (cols - 1) / 2) * stepX;
      const my = cy - (r - (rows - 1) / 2) * stepY;
      const box = { west: invX(mx - w / cos / 2), east: invX(mx + w / cos / 2), south: invY(my - h / cos / 2), north: invY(my + h / cos / 2) };
      sheets.push({ r, c, center: [invX(mx), invY(my)], box });
    }
    if (coords && !all && sheets.length > 1) { // tracé : on ne garde que les feuilles qu'il traverse
      const m = 0.02;
      sheets = sheets.filter(({ box: b2 }) => { const dx = (b2.east - b2.west) * m; const dy = (b2.north - b2.south) * m; return coords.some(([x, y]) => x > b2.west + dx && x < b2.east - dx && y > b2.south + dy && y < b2.north - dy); });
      const first = (sh) => coords.findIndex(([x, y]) => x > sh.box.west && x < sh.box.east && y > sh.box.south && y < sh.box.north);
      sheets.sort((p, q) => first(p) - first(q)); // dans l'ordre de la marche
    }
    sheets.forEach((sh, i) => { sh.n = i + 1; });
    return { sheets, count: cols * rows > 400 ? cols * rows : sheets.length, scale: s, paper, mapMm, cols, rows, single, orient: o, margin: MARGIN, ox: MARGIN, foot: FOOT };
  });
  return plans.sort((p, q) => p.count - q.count || p.scale - q.scale)[0];
}
const ring = (b) => [[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]];
export const gridFeatures = (plan) => ({ type: "FeatureCollection", features: plan.sheets.map((s) => ({ type: "Feature", properties: { n: plan.sheets.length > 1 ? String(s.n) : "" }, geometry: { type: "Polygon", coordinates: [ring(s.box)] } })) });

/* ── PDF minimal : une image JPEG par page ──────────────────── */
export async function makePdf(pages, title) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let size = 0;
  const put = (d) => { const b = typeof d === "string" ? enc.encode(d) : d; parts.push(b); size += b.byteLength; };
  const obj = (n, body, stream) => { offsets[n] = size; put(`${n} 0 obj\n${body}\n`); if (stream) { put("stream\n"); put(stream); put("\nendstream\n"); } put("endobj\n"); };
  put("%PDF-1.4\n"); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const pt = (mm) => ((mm * 72) / 25.4).toFixed(2);
  const hex = [...title].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(" ")}] >>`);
  obj(3, `<< /Title <FEFF${hex}> /Producer (TrailPlanner) >>`);
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const [w, h] = [pt(p.paper[0]), pt(p.paper[1])];
    const id = 4 + i * 3;
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /I ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    const jpg = new Uint8Array(await p.blob.arrayBuffer());
    obj(id + 1, `<< /Type /XObject /Subtype /Image /Width ${p.px[0]} /Height ${p.px[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.byteLength} >>`, jpg);
    const c = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /I Do Q`);
    obj(id + 2, `<< /Length ${c.byteLength} >>`, c);
  }
  const xref = size;
  put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}

/* ── Dessin d'une page ──────────────────────────────────────── */
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';
const INK = "#1c211e";
const SOFT = "#59615c";
const image = async (svg, px) => { const im = new Image(); im.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/<svg([^>]*)>/, (_, a) => `<svg${a.replace(/\s(width|height)="[^"]*"/g, "")} width="${px}" height="${px}">`))}`; await im.decode(); return im; };
const niceStep = (v, list) => list.find((s) => s >= v) ?? list[list.length - 1];

function drawProfile(ctx, route, x, y, w, h) {
  const p = route.profile;
  const total = p[p.length - 1].d || 1;
  const { color, ink } = traceColors(route.color ?? ROUTE_COLOR);
  let lo = Infinity; let hi = -Infinity;
  for (const q of p) { lo = Math.min(lo, q.ele); hi = Math.max(hi, q.ele); }
  const pad = Math.max(15, (hi - lo) * 0.1);
  const [a, b] = [lo - pad, hi + pad];
  const L = 11; const B = 5;
  const X = (d) => x + L + (d / total) * (w - L - 2);
  const Y = (e) => y + (1 - (e - a) / (b - a)) * (h - B);
  const every = niceStep((b - a) / 4, [10, 20, 50, 100, 200, 500, 1000]);
  ctx.font = `2.5px ${FONT}`; ctx.lineWidth = 0.12; ctx.textBaseline = "middle"; ctx.textAlign = "right";
  for (let e = Math.ceil(a / every) * every; e <= b; e += every) { ctx.strokeStyle = "#cfd5d1"; ctx.beginPath(); ctx.moveTo(x + L, Y(e)); ctx.lineTo(x + w - 2, Y(e)); ctx.stroke(); ctx.fillStyle = SOFT; ctx.fillText(nf.format(e), x + L - 1.2, Y(e)); }
  const km = niceStep(total / 1000 / (w / 14), [1, 2, 5, 10, 20, 50]);
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  for (let k = 0; k * 1000 <= total; k += km) { ctx.strokeStyle = "#cfd5d1"; ctx.beginPath(); ctx.moveTo(X(k * 1000), y); ctx.lineTo(X(k * 1000), y + h - B); ctx.stroke(); ctx.fillStyle = SOFT; ctx.fillText(k ? String(k) : "0 km", X(k * 1000), y + h - 1.2); }
  ctx.beginPath(); ctx.moveTo(X(0), y + h - B);
  const step = Math.max(1, Math.floor(p.length / 1200));
  for (let i = 0; i < p.length; i += step) ctx.lineTo(X(p[i].d), Y(p[i].ele));
  ctx.lineTo(X(total), Y(p[p.length - 1].ele)); ctx.lineTo(X(total), y + h - B); ctx.closePath();
  ctx.globalAlpha = 0.17; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
  ctx.beginPath();
  for (let i = 0; i < p.length; i += step) ctx[i ? "lineTo" : "moveTo"](X(p[i].d), Y(p[i].ele));
  ctx.lineTo(X(total), Y(p[p.length - 1].ele));
  ctx.strokeStyle = ink; ctx.lineWidth = 0.5; ctx.lineJoin = "round"; ctx.stroke();
}
const routeLine = (r) => `${fmtDist(r.distance)}  ·  ${fmtDur(r.duration)}  ·  montée ${nf.format(r.ascent)} m  ·  descente ${nf.format(r.descent)} m`;

/** Quadrillage aligné sur le nord, le sud, l'est et l'ouest : carreaux de distance ronde, coordonnées GPS en marge.
    `ref` : centre de toute la carte, pour que les lignes se suivent d'une feuille à l'autre */
function drawGrid(ctx, box, scale, [ox, oy, mw, mh], margin, ref) {
  const step = niceStep(scale > 12500 ? Math.max(1, (scale * 20) / 1e6) : (scale * 20) / 1e6, [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50]) * 1000;
  const [mx0, mx1, my0, my1] = [mercX(box.west), mercX(box.east), mercY(box.south), mercY(box.north)];
  const [cx, cy] = [mercX((ref.west + ref.east) / 2), (mercY(ref.south) + mercY(ref.north)) / 2];
  const gap = step / Math.cos((invY(cy) * Math.PI) / 180);
  const digits = 4; // une dizaine de mètres
  const lines = (a, b, c) => { const out = []; for (let k = Math.ceil((a - c) / gap); c + k * gap <= b; k++) out.push(c + k * gap); return out; };
  const xs = lines(mx0, mx1, cx).map((v) => [ox + ((v - mx0) / (mx1 - mx0)) * mw, `${invX(v).toFixed(digits)}°`]);
  const ys = lines(my0, my1, cy).map((v) => [oy + ((my1 - v) / (my1 - my0)) * mh, `${invY(v).toFixed(digits)}°`]);
  ctx.save();
  ctx.font = `600 2.3px ${FONT}`; ctx.fillStyle = INK; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  if (margin) {
    for (const [x, t] of xs) if (x > ox + 1 && x < ox + mw - 1) for (const y of [oy - 2.2, oy + mh + 2.2]) ctx.fillText(t, x, y);
    for (const [y, t] of ys) if (y > oy + 1 && y < oy + mh - 1) for (const x of [ox - 2.2, ox + mw + 2.2]) { ctx.save(); ctx.translate(x, y); ctx.rotate(-Math.PI / 2); ctx.fillText(t, 0, 0); ctx.restore(); }
  }
  ctx.strokeStyle = "#1c211e"; ctx.globalAlpha = 0.5; ctx.lineWidth = 0.15;
  ctx.beginPath();
  for (const [x] of xs) { ctx.moveTo(x, oy); ctx.lineTo(x, oy + mh); }
  for (const [y] of ys) { ctx.moveTo(ox, y); ctx.lineTo(ox + mw, y); }
  ctx.stroke();
  ctx.restore();
  return `quadrillage nord-sud, carreaux de ${fmtDist(step).replace(",00", "")}`;
}

async function finishPage({ c, dp, pl, title, sub, right, route, scale, legend, plan, sheet, cover, grid }) {
  const { paper, mapMm, margin, ox, foot } = pl;
  const ctx = c.getContext("2d");
  ctx.setTransform(dp, 0, 0, dp, 0, 0); // on dessine en millimètres
  const [mw, mh] = mapMm;
  const oy = margin;
  const gridText = grid ? drawGrid(ctx, (cover ?? sheet).box, scale, [ox, oy, mw, mh], margin, cover ? cover.box : plan.zone ?? sheet.box) : "";
  const credit = "© contributeurs OpenStreetMap · OpenMapTiles · symboles Organic Maps";
  if (pl.bare) { // carte seule : il ne reste que la mention obligatoire
    ctx.font = `1.7px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "alphabetic"; ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 0.7; ctx.lineJoin = "round";
    ctx.strokeText(credit, mw - 1, mh - 1); ctx.fillStyle = INK; ctx.fillText(credit, mw - 1, mh - 1);
  } else {
    ctx.strokeStyle = INK; ctx.lineWidth = 0.35; ctx.strokeRect(ox, oy, mw, mh);
    // nord
    ctx.save(); ctx.translate(ox + mw - 7, oy + 8);
    ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, 7); ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, -3.4); ctx.lineTo(2, 1.4); ctx.lineTo(0, 0.4); ctx.lineTo(-2, 1.4); ctx.closePath(); ctx.fillStyle = INK; ctx.fill();
    ctx.font = `700 2.5px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("N", 0, 4); ctx.restore();
  }
  // renvois vers les feuilles voisines
  if (!cover && plan.sheets.length > 1) {
    const tag = (dr, dc, x, y) => { const s = plan.sheets.find((q) => q.r === sheet.r + dr && q.c === sheet.c + dc); if (!s) return; ctx.font = `700 2.8px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; const t = `Feuille ${s.n}`; const w = ctx.measureText(t).width + 4; ctx.fillStyle = "rgba(255,255,255,.92)"; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 2.3, w, 4.6, 2.3); ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 0.15; ctx.stroke(); ctx.fillStyle = INK; ctx.fillText(t, x, y + 0.1); };
    tag(-1, 0, ox + mw / 2, oy + 3.6); tag(1, 0, ox + mw / 2, oy + mh - 3.6);
    tag(0, -1, ox + 11, oy + mh / 2); tag(0, 1, ox + mw - 11, oy + mh / 2);
  }
  if (!pl.bare) {
    const L = margin; const W = paper[0] - 2 * margin; const Rt = L + W;
    let y = oy + mh + (margin && grid ? 2.4 : 0);
    if (route && pl.single && !cover) { drawProfile(ctx, route, L, y + 3, W, PROFILE_H - 5); y = oy + mh + PROFILE_H; }
    const narrow = foot === FOOT_NARROW;
    const fitText = (t, w) => { let x = t; while (ctx.measureText(x).width > w && x.length > 4) x = `${x.slice(0, -2).trimEnd()}…`; return x; };
    // échelle graphique et numérique
    const len = niceStep((scale * 24) / 1000, [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000, 200000]);
    const bar = (len * 1000) / scale;
    const [sx, sy] = narrow ? [L, y + 13.4] : [Rt - bar, y + 3];
    for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? "#fff" : INK; ctx.fillRect(sx + (bar / 4) * i, sy, bar / 4, 1.2); }
    ctx.strokeStyle = INK; ctx.lineWidth = 0.15; ctx.strokeRect(sx, sy, bar, 1.2);
    ctx.textBaseline = "alphabetic"; ctx.fillStyle = INK; ctx.font = `2.6px ${FONT}`; ctx.textAlign = "left"; ctx.fillText("0", sx, sy + 4.2); ctx.textAlign = "right"; ctx.fillText(fmtDist(len).replace(",00", ""), sx + bar, sy + 4.2);
    ctx.font = `700 3px ${FONT}`; ctx.textAlign = narrow ? "left" : "right"; const ratio = `1:${nf.format(scale)}${right ? `  ·  ${right}` : ""}`; ctx.fillText(ratio, narrow ? sx + bar + 4 : sx - 4, sy + 2);
    const rest = narrow ? W : W - bar - ctx.measureText(ratio).width - 12;
    // titre
    ctx.textAlign = "left"; ctx.fillStyle = INK; ctx.font = `700 4.4px ${FONT}`; ctx.fillText(fitText(title, rest), L, y + 6);
    const info = [sub, gridText].filter(Boolean).join("  ·  ");
    ctx.font = `2.75px ${FONT}`; ctx.fillStyle = SOFT; ctx.fillText(fitText(info, narrow ? W : rest), L, y + 10.4);
    ctx.font = `2.1px ${FONT}`; const cy = narrow ? y + 25.6 : y + 13.9; ctx.fillText(credit, L, cy); const creditW = ctx.measureText(credit).width;
    // légende : autant d'éléments que la largeur le permet, du plus au moins utile
    ctx.font = `2.6px ${FONT}`; ctx.textBaseline = "middle";
    const width = (it) => ctx.measureText(it.label).width + 1.4 + (it.icon ? 3.8 : 7) + 4;
    const room = narrow ? W : W - creditW - 8;
    let used = 0; const shown = [];
    for (const it of legend) { const w = width(it); if (used + w - 4 > room) break; used += w; shown.push(it); }
    let x = narrow ? L : Rt - used + 4;
    const ly = narrow ? y + 21.4 : y + 13;
    for (const it of shown) {
      if (it.icon) { ctx.drawImage(it.icon, x, ly - 1.9, 3.8, 3.8); x += 3.8; } else {
        for (const [col, lw, dash] of it.lines) { ctx.beginPath(); ctx.moveTo(x, ly); ctx.lineTo(x + 7, ly); ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash(dash ?? []); ctx.stroke(); }
        ctx.setLineDash([]); x += 7;
      }
      ctx.textAlign = "left"; ctx.fillStyle = INK; ctx.fillText(it.label, x + 1.4, ly); x += 1.4 + ctx.measureText(it.label).width + 4;
    }
  }
  // tableau d'assemblage sur la page de garde
  if (cover) {
    const b = cover.box;
    const X = (l) => ox + ((mercX(l) - mercX(b.west)) / (mercX(b.east) - mercX(b.west))) * mw;
    const Y = (l) => oy + ((mercY(b.north) - mercY(l)) / (mercY(b.north) - mercY(b.south))) * mh;
    ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, mw, mh); ctx.clip();
    for (const s of plan.sheets) {
      const [x0, x1, y0, y1] = [X(s.box.west), X(s.box.east), Y(s.box.north), Y(s.box.south)];
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.1; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.strokeStyle = "#B3261E"; ctx.lineWidth = 0.45; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }
    for (const s of plan.sheets) {
      const [cx, cy] = [X(s.box.west) + 4.6, Y(s.box.north) + 4.6];
      ctx.beginPath(); ctx.arc(cx, cy, 3.1, 0, 7); ctx.fillStyle = "#B3261E"; ctx.fill(); ctx.fillStyle = "#fff"; ctx.font = `700 3.4px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(s.n), cx, cy + 0.1);
    }
    ctx.restore();
  }
  const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.93));
  if (!blob) throw new Error("Image trop grande pour ce navigateur");
  const px = [c.width, c.height];
  c.width = 0; // rend la mémoire tout de suite
  return { blob, url: URL.createObjectURL(blob), paper, px };
}

/** Altitudes et pente forte typique (80e centile) de la zone, pour choisir l'équidistance */
async function surveyRelief(z) {
  const span = Math.max(z.east - z.west, z.north - z.south);
  if (span > 0.95) return { slope: 0.3 }; // zone immense : inutile de tout charger
  await loadRelief([z.west, z.south, z.east, z.north]);
  let lo = Infinity; let hi = -Infinity;
  const slopes = [];
  const [dx, dy] = [70 / (111320 * Math.cos((z.south * Math.PI) / 180)), 70 / 111320];
  for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) {
    const [x, y] = [z.west + ((z.east - z.west) * i) / 60, z.south + ((z.north - z.south) * j) / 60];
    const h = elevSync(x, y); if (h == null) continue;
    lo = Math.min(lo, h); hi = Math.max(hi, h);
    const [e, n] = [elevSync(x + dx, y), elevSync(x, y + dy)];
    if (e != null && n != null) slopes.push(Math.hypot(e - h, n - h) / 70);
  }
  slopes.sort((p, q) => p - q);
  return { slope: slopes[Math.floor(slopes.length * 0.8)] ?? 0.3, ...(Number.isFinite(lo) ? { lo: Math.round(lo), hi: Math.round(hi) } : {}) };
}

/* ── Rendu de la carte ───────────────────────────────────────
   Une grande carte réunit des centaines de tuiles : trop pour la mémoire graphique, et l'image dépasse vite
   ce qu'un canevas WebGL accepte. Le fond est donc dessiné par blocs, puis les textes et symboles d'un seul
   tenant (sinon un nom serait coupé d'un bloc à l'autre) mais relevés par morceaux. */
const LOST = "Mémoire graphique insuffisante";
const isTop = (l) => l.type === "symbol" || l.type === "circle";

function openMap(host, [w, h], style, view, pixelRatio) {
  const el = document.createElement("div");
  el.style.cssText = `position:absolute;width:${w}px;height:${h}px`;
  host.replaceChildren(el);
  return new maplibregl.Map({ container: el, style, ...view, interactive: false, attributionControl: false, fadeDuration: 0, pixelRatio, maxCanvasSize: [8192, 8192], maxZoom: 22, maxTileCacheSize: 6, renderWorldCopies: false, canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true } });
}
/** Attend que tout soit chargé et dessiné */
const settled = (map, signal) => new Promise((ok, ko) => {
  const end = Date.now() + 180000;
  const done = (then) => { clearInterval(poll); then(); };
  const poll = setInterval(() => {
    if (signal.aborted) done(() => ko(new DOMException("Annulé", "AbortError")));
    else if (map.painter?.context.gl.isContextLost()) done(() => ko(new Error(LOST)));
    else if (Date.now() > end) done(ok);
  }, 200);
  map.once("idle", () => done(ok));
  map.triggerRepaint();
});
async function ready(map, signal, px) {
  await new Promise((ok, ko) => { map.once("style.load", ok); map.once("webglcontextlost", () => ko(new Error(LOST))); setTimeout(() => ko(new Error("Rendu impossible")), 20000); });
  await addImages(map, px / 7);
  await settled(map, signal);
}

/** Dessine la carte d'une feuille dans `ctx`, à partir du pixel (X0, Y0) */
async function paintMap(ctx, { box, mapMm, style, px, N, D, X0, Y0, host, signal, onPart }) {
  const zoom = Math.log2((mapMm[0] * px) / (512 * ((box.east - box.west) / 360)));
  const world = 512 * 2 ** zoom;
  const left = ((box.west + 180) / 360) * world;
  const top = (0.5 - mercY(box.north) / (2 * Math.PI * R)) * world;
  const at = (x, y) => ({ zoom, center: [((left + x) / world) * 360 - 180, invY((0.5 - (top + y) / world) * 2 * Math.PI * R)] });
  const [cols, rows] = [Math.ceil((mapMm[0] * px) / N - 1e-6), Math.ceil((mapMm[1] * px) / N - 1e-6)];
  const steps = cols * rows + 2;
  const layers = (keep) => ({ ...style, layers: style.layers.filter((l) => isTop(l) === keep) });
  let map = null;
  try {
    for (let k = 0; k < cols * rows; k++) {
      const [i, j] = [k % cols, Math.floor(k / cols)];
      const view = at((i + 0.5) * N, (j + 0.5) * N);
      // les tuiles arrivent sur une vignette ; le bloc n'est dessiné en grand qu'une fois
      if (!map) { map = openMap(host, [N, N], layers(false), view, 0.15); await ready(map, signal, px); } else { map.setPixelRatio(0.15); map.jumpTo(view); await settled(map, signal); }
      map.setPixelRatio(D / N); await settled(map, signal);
      ctx.drawImage(map.getCanvas(), X0 + i * D, Y0 + j * D);
      onPart((k + 1) / steps);
    }
    map.remove(); map = null;
    // textes : la vue entière est placée d'un coup, sur une vignette, puis dessinée morceau par morceau
    const [w, h] = [Math.ceil(mapMm[0] * px), Math.ceil(mapMm[1] * px)];
    map = openMap(host, [w, h], layers(true), at(w / 2, h / 2), Math.min(D / N, 600 / Math.max(w, h)));
    await ready(map, signal, px);
    onPart((steps - 1) / steps);
    const painter = map.painter;
    const port = painter.context.viewport;
    const set = port.set.bind(port);
    let shift = [0, 0];
    const canvas = map.getCanvas();
    canvas.width = D; canvas.height = D;
    map._clampedPixelRatio = D / N; // netteté des textes calculée pour l'image finale
    painter.resize(w, h, D / N);
    port.set = (v) => set(v[0] === 0 && v[1] === 0 && v[2] === painter.width && v[3] === painter.height ? [shift[0], shift[1], v[2], v[3]] : v);
    for (let k = 0; k < cols * rows; k++) {
      const [i, j] = [k % cols, Math.floor(k / cols)];
      shift = [-i * D, -(painter.height - (j + 1) * D)];
      port.set([0, 0, painter.width, painter.height]);
      map.redraw();
      if (painter.context.gl.isContextLost()) throw new Error(LOST);
      ctx.drawImage(canvas, X0 + i * D, Y0 + j * D);
    }
  } finally { try { map?.remove(); } catch { /* contexte déjà perdu */ } host.replaceChildren(); }
}

/** Rend toutes les pages. `styleFor(options, réglages)` fournit le style complet de la carte. */
export async function renderSheets({ plan, title, route, traces, zone, options, styleFor, onProgress, signal }) {
  const multi = plan.sheets.length > 1;
  const jobs = [];
  if (multi) {
    const all = layout({ zone: plan.sheets.reduce((a, s) => ({ west: Math.min(a.west, s.box.west), east: Math.max(a.east, s.box.east), south: Math.min(a.south, s.box.south), north: Math.max(a.north, s.box.north) }), plan.sheets[0].box), coords: route?.coordinates, format: options.format, orient: plan.orient, scale: 0 });
    jobs.push({ pl: all, sheet: all.sheets[0], cover: all.sheets[0] });
  }
  for (const sheet of plan.sheets) jobs.push({ pl: plan, sheet });

  const relief = await surveyRelief(zone);
  const heights = relief.lo != null ? `altitudes ${nf.format(relief.lo)} à ${nf.format(relief.hi)} m` : "";

  const T = printColors(options.look);
  const legend = [];
  if (traces.length) { const t = traceColors(traces[traces.length - 1].color); legend.push({ label: traces.length > 1 ? "Tracés" : "Tracé", lines: [[t.edge, 1.7], [t.halo, 1.4], [t.color, 0.85]] }); }
  legend.push({ label: "Sentier", lines: [[T.path, 0.4, [1.6, 0.7]]] }, { label: "Difficile", lines: [[T.pathHard, 0.42, [0.46, 0.67]]] }, { label: "Expert", lines: [[T.pathExpert, 0.46, [0.48, 1.35]]] }, { label: "Piste", lines: [[T.track, 0.4, [2.2, 0.8]]] });
  if (options.pois) legend.push({ label: "Eau", icon: await image(symbolSvg("drinking-water"), 64) }, { label: "Refuge", icon: await image(symbolSvg("alpine_hut"), 64) });
  legend.push({ label: "Route principale", lines: [[T.casing, 1.15], [T.major, 0.85]] }, { label: "Route", lines: [[T.minorCase, 0.75], [T.minor, 0.45]] }, { label: "Voie ferrée", lines: [[T.rail, 0.6], ["#fff", 0.34, [1.4, 1.4]]] });
  if (options.pistes) legend.push({ label: "Ski", lines: [["#0B4FDB", 0.8]] });
  legend.push({ label: "Ligne électrique", lines: [[T.power, 0.3, [2.2, 0.6]]] }, { label: "Remontée", lines: [[T.rail, 0.25], [T.rail, 1.3, [0.25, 2]]] });

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-30000px;top:0;visibility:hidden";
  document.body.appendChild(host);
  const pages = [];
  let light = 1; // part de la finesse demandée, réduite si la mémoire graphique manque malgré tout
  try {
    for (let i = 0; i < jobs.length; i++) {
      const { pl, sheet, cover } = jobs[i];
      const px = renderPx(pl, sheet.center[1]);
      const step = options.step > 0 ? options.step : autoInterval(pl.scale, relief.slope, { "-1": "light", "-2": "fine" }[options.step]);
      const c = document.createElement("canvas");
      let dp = 1;
      for (;;) {
        if (signal.aborted) throw new DOMException("Annulé", "AbortError");
        onProgress(i, jobs.length, 0);
        dp = density(pl.paper) * light;
        const N = light < 1 ? 640 : 1024; // côté d'un bloc, en pixels de mise en page : quelques tuiles à la fois
        const D = Math.round((N * dp) / px); // et en pixels de l'image : un nombre entier, pour que les blocs se raccordent
        dp = (D / N) * px;
        c.width = Math.round(pl.paper[0] * dp); c.height = Math.round(pl.paper[1] * dp);
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        const [X0, Y0] = [Math.round(pl.ox * dp), Math.round(pl.margin * dp)];
        ctx.save(); ctx.beginPath(); ctx.rect(X0, Y0, pl.mapMm[0] * dp, pl.mapMm[1] * dp); ctx.clip();
        try {
          await paintMap(ctx, { box: sheet.box, mapMm: pl.mapMm, style: styleFor(options, { px, scale: pl.scale, step }), px, N, D, X0, Y0, host, signal, onPart: (part) => onProgress(i, jobs.length, part) });
          ctx.restore();
          break;
        } catch (e) { if (e.message !== LOST || light < 0.4) throw e; light *= 0.66; }
      }
      const info = [route && (cover || pl.single) ? routeLine(route) : "", options.contours && `Équidistance ${step} m`, heights].filter(Boolean).join("  ·  ");
      pages.push(await finishPage({ c, dp, pl, title, sub: info, right: cover ? "Vue d'ensemble" : multi ? `Feuille ${sheet.n}/${plan.sheets.length}` : "", route, scale: pl.scale, legend, plan, sheet, cover, grid: options.grid }));
    }
    onProgress(jobs.length, jobs.length);
    return pages;
  } finally { host.remove(); }
}

/* ── Panneau de réglages ────────────────────────────────────── */
const Seg = ({ value, onChange, items, label }) => <div className="seg" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }} role="group" aria-label={label}>{items.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}</div>;

/** Saisie libre de l'échelle : 25000, 25 000 ou 1:25 000 */
function ScaleField({ value, onChange }) {
  const [text, setText] = useState(String(value || ""));
  const read = (t) => Number(t.replace(/^\s*1\s*[:/]/, "").replace(/\D/g, ""));
  return (
    <label className="field"><span>1 :</span>
      <input inputMode="numeric" value={text} aria-label="Échelle personnalisée" placeholder="25 000" onChange={(e) => { setText(e.target.value); const n = read(e.target.value); if (n >= 500 && n <= 2000000) onChange(n); }} onBlur={() => setText(nf.format(value))} />
    </label>
  );
}

function CmField({ label, value, onChange }) {
  const show = (v) => (Math.round(v) / 10).toString().replace(".", ",");
  const [text, setText] = useState(null); // saisie en cours
  const commit = () => { const n = Number((text ?? "").replace(",", ".")); setText(null); if (n >= 5 && n <= 125 && Math.abs(n * 10 - value) >= 0.5) onChange(n * 10); };
  return <label className="field cm"><span>{label}</span><input inputMode="decimal" aria-label={`${label} de la page en centimètres`} value={text ?? show(value)} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /><span>cm</span></label>;
}

export function PrintPanel({ onArea, onRefit, trackOut, source, setSource, zone, drawing, onDraw, onUseView, route, tracks, opts, setOpts, plan, progress, onGenerate, onCancel, hasResult, onReopen, onClose }) {
  const busy = progress && typeof progress === "object";
  const choices = [...(route ? [["route", "Itinéraire en cours", route]] : []), ...tracks.map((t) => [t.id, t.name, t])];
  const isTrack = source !== "zone";
  const free = opts.format === "free";
  const tooMany = !!plan && (plan.count > MAX_SHEETS || plan.tooBig);
  const cm = (p) => `${nf.format(Math.round(p.paper[0]) / 10)} × ${nf.format(Math.round(p.paper[1]) / 10)} cm`;
  const scales = useMemo(() => {
    if (!plan) return [];
    if (free) return SCALES.map((s) => [s, plan.at(s)]).filter(([, p]) => !p.tooBig && Math.max(...p.mapMm) >= 90).map(([s, p]) => [s, cm(p)]);
    const out = [];
    for (const s of SCALES) { const p = plan.at(s); if (p.count > 1 && p.count <= MAX_SHEETS) out.push([s, p.count]); if (p.count <= 1) break; }
    return out.filter(([, n], i) => out[i - 1]?.[1] !== n).reverse(); // à nombre de feuilles égal, la plus détaillée
  }, [plan, free]);
  const tog = (k, l) => <label className="toggle"><span>{l}</span><Switch checked={opts[k]} onChange={(v) => setOpts({ ...opts, [k]: v })} label={l} /></label>;
  return (
    <Panel title="Carte à imprimer" onClose={onClose} footer={busy
      ? <><button type="button" className="btn" onClick={onCancel}>Annuler</button><span className="btn btn--main" role="status">{progress.total ? `${progress.total > 1 ? `Page ${Math.min(progress.i + 1, progress.total)} sur ${progress.total} · ` : "Dessin de la carte · "}${Math.round((progress.part ?? 0) * 100)} %` : "Lecture du relief…"}</span></>
      : <button type="button" className="btn btn--main" disabled={!plan || tooMany} onClick={onGenerate}>{plan?.count > 1 ? `Créer les ${plan.count + 1} pages` : "Créer la carte"}</button>}>
      <Seg label="Que faut-il imprimer ?" value={isTrack ? "track" : "zone"} onChange={(k) => setSource(k === "zone" ? "zone" : choices[0]?.[0] ?? "none")} items={[["zone", "Une zone"], ["track", "Un tracé"]]} />
      {!isTrack ? (
        <div className="actions"><button type="button" className="btn btn--soft" aria-pressed={drawing} onClick={onDraw}><I n="frame" s={18} />{drawing ? "Tracez un rectangle…" : zone ? "Redessiner" : "Dessiner la zone"}</button><button type="button" className="btn btn--soft" onClick={onUseView}>Vue actuelle</button></div>
      ) : choices.length ? (
        <label className="select"><I n="route" s={18} /><select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Tracé à imprimer">{choices.map(([id, name, t]) => <option key={id} value={id}>{name} ({fmtDist(t.distance)})</option>)}</select></label>
      ) : <p className="hint">Créez d'abord un itinéraire, ou importez un GPX dans « Mes lieux ».</p>}
      {plan && (
        <>
          <h3>Titre</h3>
          <label className="field"><input value={opts.title} maxLength={70} onChange={(e) => setOpts({ ...opts, title: e.target.value })} placeholder={plan.name} aria-label="Titre de la carte" /></label>
          <h3>Format</h3>
          <Seg label="Format" value={opts.format} onChange={(format) => setOpts({ ...opts, format, scale: 0, custom: false })} items={[["free", isTrack ? "Libre" : "Zone exacte"], ["A4", "A4"], ["A3", "A3"]]} />
          {free ? <><div className="cms"><CmField label="Largeur" value={plan.paper[0]} onChange={(w) => { const k = (w - plan.paper[0] + plan.mapMm[0]) / plan.mapMm[0]; if (k > 0) { setOpts({ ...opts, scale: plan.scale }); onArea(stretch(plan.zone, k, 1), true); } }} /><CmField label="Hauteur" value={plan.paper[1]} onChange={(h) => { const k = (h - plan.paper[1] + plan.mapMm[1]) / plan.mapMm[1]; if (k > 0) { setOpts({ ...opts, scale: plan.scale }); onArea(stretch(plan.zone, 1, k), true); } }} /></div></>
            : <Seg label="Orientation" value={opts.orient} onChange={(orient) => setOpts({ ...opts, orient })} items={[["auto", "Auto"], ["portrait", "Portrait"], ["landscape", "Paysage"]]} />}
          <p className="hint">Tirez les poignées bleues sur la carte pour agrandir, réduire ou déplacer le cadre. Il couvre {zoneKm(plan.zone).w} × {zoneKm(plan.zone).h} km.</p>
          {trackOut && <div className="alert">Le tracé dépasse du cadre.</div>}
          {isTrack && <div className="actions">{[["Serré", 0.03], ["Large", 0.25], ["Très large", 0.6]].map(([l, m]) => <button key={l} type="button" className="btn btn--soft" onClick={() => onArea(bboxOf(plan.coords, m))}>{l}</button>)}{plan.framed && <button type="button" className="btn btn--soft" onClick={onRefit}><I n="refresh" s={18} />Recadrer</button>}</div>}
          <h3>{free ? "Échelle et taille" : "Échelle et nombre de feuilles"}</h3>
          <label className="select"><I n="print" s={18} /><select value={opts.custom ? "x" : scales.some(([s]) => s === opts.scale) ? opts.scale : 0} onChange={(e) => setOpts(e.target.value === "x" ? { ...opts, custom: true, scale: opts.scale || plan.at(0).scale } : { ...opts, custom: false, scale: Number(e.target.value) })} aria-label="Échelle">
            <option value={0}>{free ? `Conseillée : 1:${nf.format(plan.at(0).scale)}, ${cm(plan.at(0))}` : `1 feuille au 1:${nf.format(plan.at(0).scale)}`}</option>
            {scales.map(([s, n]) => <option key={s} value={s}>{free ? `1:${nf.format(s)}, ${n}` : `${n} feuilles au 1:${nf.format(s)}`}</option>)}
            <option value="x">Échelle personnalisée…</option>
          </select></label>
          {opts.custom && <ScaleField value={opts.scale} onChange={(scale) => setOpts({ ...opts, scale })} />}
          {plan.tooBig ? <div className="alert">La carte ferait {cm(plan)}. Choisissez une échelle plus petite (un nombre plus grand).</div>
            : tooMany && <div className="alert">{nf.format(plan.count)} feuilles à cette échelle, pour {MAX_SHEETS} au maximum. Choisissez une échelle plus petite (un nombre plus grand).</div>}
          {opts.custom && !tooMany && <p className="hint"><b>{free ? cm(plan) : `${plan.count} feuille${plan.count > 1 ? "s" : ""}`}</b> · 1 cm = {fmtDist(plan.scale / 100)}</p>}
          {!free && <p className="hint">{plan.count > 1 ? "Le découpage est dessiné sur la carte. Une page de garde montre l'ensemble." : "Pour plus de détail, choisissez plusieurs feuilles."}</p>}
          <h3>Aspect</h3>
          <Seg label="Aspect" value={opts.look} onChange={(look) => setOpts({ ...opts, look })} items={[["topo", "Topographique"], ["outdoors", "Organic Maps"]]} />
          {tog("grid", "Quadrillage nord-sud")}{tog("contours", "Courbes de niveau")}
          {opts.contours && <label className="select"><I n="layers" s={18} /><select value={opts.step} onChange={(e) => setOpts({ ...opts, step: Number(e.target.value) })} aria-label="Précision des courbes"><optgroup label="Selon le relief et l'échelle"><option value={-1}>Peu de courbes</option><option value={0}>Automatique (conseillé)</option><option value={-2}>Beaucoup de courbes</option></optgroup><optgroup label="Écart choisi">{INTERVALS.map((v) => <option key={v} value={v}>Une courbe tous les {v} m</option>)}</optgroup></select></label>}
          {tog("hillshade", "Ombrage du relief")}{tog("traces", "Mes tracés et mes lieux")}{tog("pois", "Eau, refuges, campings")}{tog("services", "Commerces et services")}{tog("pistes", "Pistes de ski")}
          {free && tog("bare", "Carte seule, sans marge ni titre")}
        </>
      )}
      {typeof progress === "string" && progress && <div className="alert">{progress}</div>}
      {hasResult && !busy && <button type="button" className="btn btn--soft btn--wide" onClick={onReopen}>Rouvrir la dernière carte</button>}
    </Panel>
  );
}

/* ── Aperçu et téléchargement ───────────────────────────────── */
export function SheetViewer({ pages, title, onClose }) {
  const [i, setI] = useState(0);
  const [full, setFull] = useState(false);
  const main = useRef(null);
  useEffect(() => {
    const key = (e) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowRight") setI((v) => Math.min(pages.length - 1, v + 1)); if (e.key === "ArrowLeft") setI((v) => Math.max(0, v - 1)); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pages, onClose]);
  const p = pages[i];
  return (
    <div className="viewer" role="dialog" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="btn btn--soft" onClick={() => downloadBlob(p.blob, `${slugify(title)}${pages.length > 1 ? `-${i + 1}` : ""}.jpg`)}><I n="download" s={18} />Image</button>
        <button type="button" className="btn btn--main" onClick={async () => downloadBlob(await makePdf(pages, title), `${slugify(title)}.pdf`)}><I n="download" s={18} />PDF{pages.length > 1 ? ` · ${pages.length} pages` : ""}</button>
        <button type="button" className="ib" onClick={onClose} aria-label="Fermer"><I n="close" /></button>
      </header>
      <div className="viewer__body">
        {pages.length > 1 && <nav>{pages.map((q, k) => <button key={q.url} type="button" aria-pressed={k === i} onClick={() => { setI(k); main.current?.scrollTo(0, 0); }}><img src={q.url} alt="" />{k ? `Feuille ${k}` : "Ensemble"}</button>)}</nav>}
        <div className={`viewer__page ${full ? "is-full" : ""}`} ref={main}><img src={p.url} alt={`Page ${i + 1}`} title={full ? "Voir la page entière" : "Voir en détail"} onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect(); const [fx, fy] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
          setFull(!full); requestAnimationFrame(() => { const m = main.current; if (m && !full) m.scrollTo(fx * m.scrollWidth - m.clientWidth / 2, fy * m.scrollHeight - m.clientHeight / 2); });
        }} /></div>
      </div>
    </div>
  );
}
