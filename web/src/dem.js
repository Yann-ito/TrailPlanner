/* Altitudes : tuiles Terrarium (zoom 12) décodées et gardées en mémoire */
import { loadDemBlob, DEM_ZOOM } from "./offline.js";

const cache = new Map(); // clé → { p: Promise, d: Float32Array | null }
const SIZE = 256;
function tile(x, y) {
  const n = 2 ** DEM_ZOOM;
  const k = y * n + (((x % n) + n) % n);
  let t = cache.get(k);
  if (!t) {
    t = { d: null };
    t.p = (async () => {
      const bmp = await createImageBitmap(await loadDemBlob(DEM_ZOOM, k % n, y), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const c = new OffscreenCanvas(SIZE, SIZE);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
      const d = new Float32Array(SIZE * SIZE);
      for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768;
      t.d = d;
    })();
    t.p.catch(() => cache.delete(k));
    cache.set(k, t);
    if (cache.size > 160) cache.delete(cache.keys().next().value);
  }
  return t;
}
const world = (lng, lat) => {
  const s = Math.sin((lat * Math.PI) / 180);
  const n = 2 ** DEM_ZOOM * SIZE;
  return [((lng + 180) / 360) * n - 0.5, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5];
};
function pixel(ix, iy) {
  const t = tile(Math.floor(ix / SIZE), Math.floor(iy / SIZE));
  return t.d ? t.d[(iy & 255) * SIZE + (ix & 255)] : NaN;
}
/** Altitude immédiate, ou null si la tuile n'est pas encore là (elle est alors demandée) */
export function elevSync(lng, lat) {
  const [x, y] = world(lng, lat);
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const v = (pixel(ix, iy) * (1 - fx) + pixel(ix + 1, iy) * fx) * (1 - fy) + (pixel(ix, iy + 1) * (1 - fx) + pixel(ix + 1, iy + 1) * fx) * fy;
  return Number.isFinite(v) ? v : null;
}
/** Charge le relief couvrant un cadre [ouest, sud, est, nord] */
export async function loadRelief([w, s, e, n]) {
  const [x0, y0] = world(w, n);
  const [x1, y1] = world(e, s);
  const jobs = [];
  for (let x = Math.floor(x0 / SIZE); x <= Math.floor((x1 + 1) / SIZE); x++) for (let y = Math.floor(y0 / SIZE); y <= Math.floor((y1 + 1) / SIZE); y++) jobs.push(tile(x, y).p);
  await Promise.allSettled(jobs);
}
export async function elevationAt(lng, lat) {
  await loadRelief([lng, lat, lng, lat]);
  const v = elevSync(lng, lat);
  if (v == null) throw new Error("Relief indisponible");
  return Math.round(v);
}
/** Ajoute l'altitude à une ligne, avec un point au moins tous les `step` mètres */
export async function drape(coords, step = 30) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of coords) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
  await loadRelief(b);
  const out = [];
  coords.forEach((c, i) => {
    if (i) {
      const a = coords[i - 1];
      const d = Math.hypot((c[0] - a[0]) * Math.cos((c[1] * Math.PI) / 180), c[1] - a[1]) * 111320;
      const n = Math.min(200, Math.floor(d / step));
      for (let k = 1; k <= n; k++) { const t = k / (n + 1); const x = a[0] + (c[0] - a[0]) * t; const y = a[1] + (c[1] - a[1]) * t; out.push([x, y, elevSync(x, y) ?? 0]); }
    }
    out.push([c[0], c[1], elevSync(c[0], c[1]) ?? 0]);
  });
  return out;
}
