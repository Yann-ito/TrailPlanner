/* ═══════════════════════════════════════════════════════════════
   Vue 3D : caméra qui ne traverse plus le relief, remontées
   mécaniques en câbles tendus entre pylônes
═══════════════════════════════════════════════════════════════ */
import { drape } from "./dem.js";
import { liftsIn } from "./offline.js";

export const EXAGGERATION = 1.2;

/** MapLibre soulève la caméra quand elle touche le relief, puis la repose d'un coup en fin de geste.
    On limite plutôt l'inclinaison, en continu : la vue se redresse contre la pente et se rabaisse ensuite. */
export function tameCamera(map) {
  const cam = map._camera;
  if (!cam?._raiseCameraByPitchAndZoom || !cam._terrainHeightAboveCamera || !cam._applyAdjustment) { console.warn("[3D] caméra MapLibre non reconnue"); return; }
  let last = null;
  cam._isLiftedByHold = () => false;
  cam._drawnElevation = function (view) { return !this.getCenterClampedToGround() ? view.elevation : this.terrain ? view.elevation : 0; };
  cam._raiseCameraByPitchAndZoom = function (view) {
    if (!this.terrain) return view;
    const at = (pitch, turn) => this._applyAdjustment(view, turn ? { pitch, bearing: shot.bearing + turn } : { pitch });
    const shot = this._projectState(view);
    const margin = Math.min(60, 12 + 0.02 * (shot.cameraToCenterDistance / shot.pixelsPerMeter || 0));
    const clear = (v) => !(this._terrainHeightAboveCamera(this._projectState(v)) > -margin);
    const wanted = shot.pitch;
    if (wanted < 5) return view;
    /* Inclinaison permise dans une direction */
    const limit = (turn) => {
      if (clear(turn ? at(wanted, turn) : view)) return wanted;
      let lo = 0;
      for (let p = wanted - 3; p > 0; p -= 3) if (clear(at(p, turn))) { lo = p; break; }
      let hi = Math.min(wanted, lo + 3);
      for (let i = 0; i < 5; i++) { const mid = (lo + hi) / 2; if (clear(at(mid, turn))) lo = mid; else hi = mid; }
      return lo;
    };
    // On regarde aussi de part et d'autre : la vue commence à se redresser avant l'obstacle
    let allowed = limit(0);
    for (const [turn, k] of [[-5, 0.75], [5, 0.75], [-11, 0.4], [11, 0.4], [-18, 0.15], [18, 0.15]]) allowed = Math.min(allowed, wanted - (wanted - limit(turn)) * k);
    // La vue se redresse tout de suite, mais ne se rabaisse que progressivement : pas d'à-coups sur les bosses
    const now = performance.now();
    if (last && now - last.t < 250) allowed = Math.min(allowed, last.p + Math.max(0, now - last.t) * 0.045);
    last = allowed < wanted ? { p: allowed, t: now } : null;
    return allowed >= wanted ? view : at(allowed);
  };
}

/** Déplacement à la souris en 3D. MapLibre ancre le geste au point saisi sur le relief : s'il est proche de
    l'horizon ou plus haut que la caméra, le mouvement s'emballe ou s'inverse. On déplace la carte au rythme de la
    souris, sur le plan du centre de l'écran, quel que soit l'endroit saisi. */
export function steadyDrag(map) {
  const h = map._handlerManager;
  if (!h?._handleMapControls || !h._terrainGestureElevation || !h._terrainGesture) { console.warn("[3D] gestes MapLibre non reconnus"); return; }
  h._terrainGestureElevation = () => undefined;
  const original = h._handleMapControls;
  h._handleMapControls = function (a) {
    if (a.terrain && a.panDelta && a.combinedEventsInProgress.drag && !this._terrainGesture.inFlight) {
      this._terrainGesture.inFlight = true;
      this._camera.holdElevation("gesture");
    }
    return original.call(this, a);
  };
}
/** Adapte la finesse de l'image à la machine : on mesure les mouvements et on allège si ça saccade */
export function adaptQuality(map, is3d) {
  const full = Math.min(window.devicePixelRatio || 1, 2);
  let level = 1; // part de la finesse maximale, en 3D
  let flat = 1; // et à plat
  // Maillage du relief : le modèle d'altitude a un point tous les 25 m environ, 64 mailles par tuile suffisent (4 fois moins de triangles)
  map.on("terrain", () => { if (map.terrain && "meshSize" in map.terrain) map.terrain.meshSize = 64; });
  let times = [];
  let prev = 0;
  const apply = () => {
    const want = is3d() ? Math.max(0.75, Math.min(full, 1.5) * level) : Math.max(1, full * flat);
    if (Math.abs(map.getPixelRatio() - want) > 0.05) map.setPixelRatio(want);
  };
  map.on("render", () => { const t = performance.now(); if (map.isMoving() && prev && t - prev < 1500) times.push(t - prev); prev = t; });
  map.on("moveend", () => {
    if (times.length >= 12 && !is3d()) { const mid = times.sort((a, b) => a - b)[times.length >> 1]; if (mid > 34) flat = Math.max(0.6, flat * 0.8); }
    if (times.length >= 8 && is3d()) {
      const mid = times.sort((a, b) => a - b)[times.length >> 1];
      if (mid > 30) level = Math.max(0.55, level * 0.78); else if (mid < 13 && level < 1) level = Math.min(1, level * 1.15);
    }
    times = []; prev = 0;
    apply();
  });
  return apply;
}
/** Garde des tuiles détaillées plus loin dans la vue penchée (sentiers, bâtiments) */
export function farDetail(map) {
  for (const id of ["omt", "trails"]) if (map.getSource(id)) try { map.setSourceTileLodParams(3, 5, id); } catch { /* source en cours de remplacement */ }
}

/* ── Câbles ─────────────────────────────────────────────────── */
export const CABLES_FROM = 13;
/* Hauteur minimale au-dessus du sol, hauteur maximale avant d'ajouter un pylône */
const CABLE = { cable_car: [18, 1e9], gondola: [12, 45], mixed_lift: [11, 35], chair_lift: [9, 28], zip_line: [6, 1e9] };
const DRAG = [5, 11];
/** Profil d'un câble tendu : segments droits, pylônes seulement où le relief l'impose */
export function cableProfile(pts, type) {
  const [clear, max] = CABLE[type] ?? DRAG;
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot((pts[i][0] - pts[i - 1][0]) * Math.cos((pts[i][1] * Math.PI) / 180), pts[i][1] - pts[i - 1][1]) * 111320);
  const z = pts.map((p, i) => p[2] + (i === 0 || i === pts.length - 1 ? 5 : clear));
  const span = (a, b) => { // enveloppe haute entre deux appuis
    const h = [a];
    for (let i = a + 1; i <= b; i++) {
      while (h.length > 1) { const q = h[h.length - 1]; const p = h[h.length - 2]; if ((z[q] - z[p]) * (s[i] - s[p]) <= (z[i] - z[p]) * (s[q] - s[p])) h.pop(); else break; }
      h.push(i);
    }
    const out = [];
    for (let k = 1; k < h.length; k++) {
      const [i, j] = [h[k - 1], h[k]];
      let worst = -1;
      let gap = max;
      for (let m = i + 1; m < j; m++) { const c = z[i] + ((z[j] - z[i]) * (s[m] - s[i])) / (s[j] - s[i]) - pts[m][2]; if (c > gap) { gap = c; worst = m; } }
      if (worst > 0 && s[j] - s[i] > 160) out.push(...span(i, worst), ...span(worst, j)); else out.push(i);
    }
    return out;
  };
  // Moins de pylônes sur les bosses : on tend le câble aussi loin que la garde au sol le permet
  const all = [...span(0, pts.length - 1), pts.length - 1];
  const keep = [0];
  for (let i = 0; i < all.length - 1;) {
    let j = i + 1;
    for (let k = i + 2; k < all.length; k++) {
      const [a, b] = [all[i], all[k]];
      let ok = true;
      for (let m = a + 1; m < b && ok; m++) { const gap = z[a] + ((z[b] - z[a]) * (s[m] - s[a])) / (s[b] - s[a]) - pts[m][2]; ok = gap >= clear * 0.45 && gap <= max; }
      if (ok) j = k;
    }
    keep.push(all[j]);
    i = j;
  }
  return keep.map((i) => ({ lng: pts[i][0], lat: pts[i][1], ground: pts[i][2], top: z[i] }));
}

const mx = (lng) => (lng + 180) / 360;
const my = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const VS = `#version 300 es
uniform mat4 u_m; uniform vec2 u_px; in vec3 a_a; in vec3 a_b; in vec3 a_k; in vec4 a_c; out vec4 v_c;
void main(){ vec4 A=u_m*vec4(a_a,1.),B=u_m*vec4(a_b,1.); float e=1e-6;
 if(A.w<e&&B.w<e){gl_Position=vec4(2.,2.,2.,1.);v_c=a_c;return;}
 if(A.w<e){A=mix(B,A,(B.w-e)/(B.w-A.w));} if(B.w<e){B=mix(A,B,(A.w-e)/(A.w-B.w));}
 vec4 P=a_k.x<.5?A:B; vec2 d=(B.xy/B.w-A.xy/A.w)*u_px; float l=length(d); vec2 n=l>0.?vec2(-d.y,d.x)/l:vec2(0.,1.);
 P.xy+=n*a_k.y*a_k.z/u_px*P.w; P.z-=.00002*P.w; gl_Position=P; v_c=a_c; }`;
const FS = `#version 300 es
precision mediump float; in vec4 v_c; out vec4 o; void main(){ o=vec4(v_c.rgb*v_c.a,v_c.a); }`;

/** Couche MapLibre : câbles et pylônes en vraie 3D (non drapés sur le relief) */
export function liftLayer(map) {
  let gl; let prog; let buf; let vao; let loc; let count = 0; let origin = [0, 0]; let pylons = 0; let seq = 0; let last = ""; let timer = 0;
  const build = (lifts) => {
    if (!lifts.length) { count = 0; pylons = 0; return; }
    origin = [mx(lifts[0][0].lng), my(lifts[0][0].lat)];
    const v = [];
    const posts = [];
    const seg = (a, b, width, c) => { for (const [t, side] of [[0, -1], [1, -1], [1, 1], [0, -1], [1, 1], [0, 1]]) v.push(...a, ...b, t, side * (t ? -1 : 1) * (t ? -1 : 1), width, ...c); };
    for (const l of lifts) {
      const p = l.map((q) => {
        const k = EXAGGERATION / (40075016.686 * Math.cos((q.lat * Math.PI) / 180));
        const xy = [mx(q.lng) - origin[0], my(q.lat) - origin[1]];
        return { top: [...xy, (q.ground * EXAGGERATION + (q.top - q.ground)) * k / EXAGGERATION], low: [...xy, (q.ground * EXAGGERATION - 3) * k / EXAGGERATION] };
      });
      p.forEach((q, i) => {
        posts.push([q.low, q.top]);
        if (i) { seg(p[i - 1].top, q.top, 4, [1, 1, 1, 0.55]); seg(p[i - 1].top, q.top, 1.9, [0.13, 0.14, 0.16, 1]); }
      });
    }
    count = v.length / 13;
    for (const [low, top] of posts) seg(low, top, 2.6, [0.2, 0.22, 0.24, 1]); // à la fin : on peut dessiner les câbles sans eux
    pylons = v.length / 13;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  };
  const refresh = async () => {
    if (!gl || map.isMoving()) return;
    if (map.getZoom() < CABLES_FROM - 0.3) { seq += 1; return; } // de loin, la ligne tracée au sol suffit
    const b = map.getBounds();
    const c = map.getCenter();
    const r = Math.min(0.045, 360 / 2 ** map.getZoom() * 1.6); // 5 km : au-delà un câble ne se voit pas
    const box = [Math.max(b.getWest(), c.lng - r * 1.4), Math.max(b.getSouth(), c.lat - r), Math.min(b.getEast(), c.lng + r * 1.4), Math.min(b.getNorth(), c.lat + r)];
    const key = box.map((x) => x.toFixed(2)).join();
    if (key === last) return;
    last = key;
    const id = ++seq;
    const list = await liftsIn(box).catch(() => []);
    const ready = [];
    for (const l of list) { l.profile ??= drape(l.coords, 20).then((p) => cableProfile(p, l.type)); ready.push(await l.profile.catch(() => null)); }
    if (id !== seq || !gl) return;
    build(ready.filter((p) => p?.length > 1));
    map.triggerRepaint();
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); }; // une fois la carte posée, pas pendant le geste
  return {
    id: "lifts-3d", type: "custom", renderingMode: "3d",
    onAdd(_, g) {
      gl = g;
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn("[câbles]", gl.getShaderInfoLog(s)); return s; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      buf = gl.createBuffer(); vao = gl.createVertexArray();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      let off = 0;
      for (const [name, n] of [["a_a", 3], ["a_b", 3], ["a_k", 3], ["a_c", 4]]) { const i = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 52, off); off += n * 4; }
      gl.bindVertexArray(null);
      loc = { m: gl.getUniformLocation(prog, "u_m"), px: gl.getUniformLocation(prog, "u_px") };
      last = "";
      map.on("moveend", later);
      later();
    },
    onRemove() { map.off("moveend", later); clearTimeout(timer); seq += 1; gl?.deleteBuffer(buf); gl?.deleteProgram(prog); gl = null; count = 0; },
    render(g, args) {
      const z = map.getZoom();
      if (!count || z < CABLES_FROM) return;
      const m = Float64Array.from(args.defaultProjectionData.mainMatrix);
      for (let i = 0; i < 4; i++) m[12 + i] += m[i] * origin[0] + m[4 + i] * origin[1];
      g.useProgram(prog);
      g.uniformMatrix4fv(loc.m, false, new Float32Array(m));
      const ratio = map.getPixelRatio();
      g.uniform2f(loc.px, g.drawingBufferWidth / ratio, g.drawingBufferHeight / ratio);
      g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.disable(g.CULL_FACE);
      g.bindVertexArray(vao);
      g.drawArrays(g.TRIANGLES, 0, z >= 14 ? pylons : count);
      g.bindVertexArray(null);
    },
    refresh,
  };
}
