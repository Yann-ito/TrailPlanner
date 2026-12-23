/* ═══════════════════════════════════════════════════════════════
   Styles des cartes imprimées, écrits en millimètres sur le papier.
   Deux aspects : « topo » (carte topographique claire, relief ombré,
   courbes brunes) et « outdoors » (couleurs d'Organic Maps).
═══════════════════════════════════════════════════════════════ */
import OM from "./gen/omColors.json";
import { ICON_EXPR, HIKE, MINOR_POI, GENERAL, NAME, SHORT_REF, REG, BOLD, ITAL, PISTE_COLOR, trackLayers } from "./omStyle.js";

const PALETTES = {
  topo: {
    bg: "#F7F6F2", forest: "#C2DA9F", scrub: "#DCE6C4", meadow: "#EAF0DC", farmland: "#F6F3E6", orchard: "#DDE8C2", rock: "#E4E0D8", scree: "#E9E5DD", glacier: "#E6F3F8", sand: "#F3E9CC", wetland: "#D3E4DC",
    residential: "#ECEAE5", industrial: "#E3E2E6", cemetery: "#D3DFC4", sport: "#D2E3BE", apron: "#DDDDDF", runway: "#8E9196",
    water: "#8FBDE0", waterEdge: "#3F7FB5", river: "#4F93CB", waterText: "#1D5C99", waterHalo: "#FFFFFF",
    building: "#5A5753", buildingLine: null,
    major: "#C2322F", second: "#C2322F", third: "#F2B544", casing: "#3A2222", minor: "#FFFFFF", minorCase: "#4A4744", service: "#77736D",
    track: "#1F1C19", path: "#8A3307", pathHard: "#B8320A", pathExpert: "#2E140A", foot: "#6D6963", trailHalo: "#FFFFFF",
    rail: "#1F1C19", contour: "#A8682C", contourText: "#8A5220", cliff: "#4A4440", park: "#2E7D46", border: "#7B3FA0", power: "#D2492A",
    text: "#141414", soft: "#33302D", halo: "#FFFFFF", peak: "#3B2A17", shade: ["#3A3442", "#FFFFFF"], shadeK: 0.46,
  },
  outdoors: {
    bg: OM.background, forest: OM.green5, scrub: OM.green2, meadow: OM.green1, farmland: OM.farmland, orchard: OM.green1, rock: OM.barerock, scree: OM.scree, glacier: "#F1F6F7", sand: OM.beach, wetland: "#B9CBAE",
    residential: null, industrial: OM.industrial, cemetery: OM.green2, sport: OM.sport2, apron: "#DCDAE0", runway: "#9A9CA3",
    water: OM.water, waterEdge: OM.river, river: OM.river, waterText: "#17718A", waterHalo: "#FFFFFF",
    building: "#BDB9AC", buildingLine: "#8F8B7F",
    major: OM.primary1, second: OM.secondary0, third: "#FFE08A", casing: "#7A5A1E", minor: "#FFFFFF", minorCase: "#8D8A7B", service: "#FFFFFF",
    track: "#4B4222", path: "#A14A10", pathHard: "#C23A0A", pathExpert: "#3D2617", foot: "#7C6A45", trailHalo: "#FFFDF0",
    rail: "#46443E", contour: "#6E6A45", contourText: "#55522F", cliff: OM.cliff, park: "#2E7D46", border: OM.border_country, power: "#6A6A6A",
    text: OM.label_dark, soft: "#3E3D38", halo: "#FFFFFF", peak: "#5B3D1A", shade: ["#2C2A18", "#FFFFF0"], shadeK: 0.45,
  },
};
export const printColors = (look) => PALETTES[look] ?? PALETTES.topo;

/* ── Équidistance adaptée au relief et à l'échelle ───────────── */
export const INTERVALS = [5, 10, 20, 25, 50, 100, 200, 500];
export const indexOf = (step) => ({ 5: 25, 10: 50, 20: 100, 25: 100, 50: 200, 100: 500, 200: 1000, 500: 1000 })[step];
/** `slope` : pente forte typique de la zone (m/m). On resserre les courbes tant qu'elles restent bien séparées sur le
    papier ; plus la carte couvre large, plus on les espace. `density` : light, fine, ou rien. */
export function autoInterval(scale, slope, density) {
  const gap = scale <= 32000 ? 0.55 : scale <= 65000 ? 0.95 : 1.2; // écart minimal sur le papier, mm
  const floor = scale <= 32000 ? 5 : scale <= 65000 ? 10 : scale <= 130000 ? 20 : scale <= 260000 ? 50 : 100;
  const list = INTERVALS.filter((s) => s !== 25);
  const i = list.findIndex((s) => s >= floor && (s / Math.max(slope, 0.01) / scale) * 1000 >= gap);
  const at = i < 0 ? list.length - 1 : i;
  return list[Math.max(0, Math.min(list.length - 1, at + (density === "light" ? 1 : density === "fine" ? -1 : 0)))];
}

const cls = (...c) => ["match", ["get", "class"], c, true, false];
const sub = (...c) => ["match", ["get", "subclass"], c, true, false];
const notTunnel = ["!=", ["get", "brunnel"], "tunnel"];

/** Couches d'une carte imprimée. px = pixels de rendu par millimètre de papier. */
export function printLayers({ look, px, scale, step, options }) {
  const T = printColors(look);
  const topo = look !== "outdoors";
  const mm = (v) => v * px;
  const real = (metres, min) => mm(Math.max(min, (metres / scale) * 1000)); // largeur réelle, avec un minimum lisible
  const near = scale <= 32000;
  const mid = scale <= 65000;
  const far = scale > 130000;
  const k = near ? 1 : mid ? 0.86 : far ? 0.6 : 0.72; // épaisseur des routes
  const L = [];
  const src = (layer) => ({ source: "omt", "source-layer": layer });
  const fill = (id, layer, filter, color, extra) => color && L.push({ id, type: "fill", ...src(layer), ...(filter ? { filter } : {}), paint: { "fill-color": color, ...extra } });
  const line = (id, layer, filter, color, width, extra = {}, source) => L.push({ id, type: "line", ...(source ?? src(layer)), filter, layout: { "line-join": "round", "line-cap": extra.dash ? "butt" : "round", ...(extra.layout ?? {}) }, paint: { "line-color": color, "line-width": width, ...(extra.dash ? { "line-dasharray": extra.dash } : {}), ...(extra.opacity != null ? { "line-opacity": extra.opacity } : {}), ...(extra.offset ? { "line-offset": extra.offset } : {}) } });

  L.push({ id: "background", type: "background", paint: { "background-color": T.bg } });
  fill("lu-residential", "landuse", cls("residential", "suburb", "neighbourhood", "quarter"), T.residential);
  fill("lu-industrial", "landuse", cls("industrial", "railway", "quarry", "garages", "commercial", "retail"), T.industrial);
  L.push({ id: "landcover", type: "fill", ...src("landcover"), paint: { "fill-antialias": false, "fill-color": ["match", ["get", "class"], "wood", T.forest,
    "farmland", ["match", ["get", "subclass"], ["orchard", "vineyard", "plant_nursery"], T.orchard, T.farmland], "ice", T.glacier, "sand", T.sand, "wetland", T.wetland,
    "rock", ["match", ["get", "subclass"], "scree", T.scree, T.rock], ["match", ["get", "subclass"], "scrub", T.scrub, T.meadow]] } });
  fill("lu-cemetery", "landuse", cls("cemetery"), T.cemetery);
  fill("lu-sport", "landuse", cls("pitch", "playground", "stadium", "track"), T.sport);
  fill("apron", "aeroway", ["all", ["==", ["geometry-type"], "Polygon"], cls("apron", "helipad")], T.apron);

  if (options.hillshade) L.push({ id: "hillshade", type: "hillshade", source: "dem", paint: {
    "hillshade-illumination-anchor": "map", "hillshade-method": "standard", "hillshade-illumination-direction": 315,
    "hillshade-shadow-color": T.shade[0], "hillshade-highlight-color": T.shade[1], "hillshade-accent-color": T.shade[0], "hillshade-exaggeration": T.shadeK } });

  line("park-line", "park", ["all"], T.park, mm(0.35), { opacity: 0.55, dash: [4, 1.6] });
  /* Courbes de niveau : une sur quatre ou cinq est maîtresse, plus forte et cotée */
  if (options.contours) {
    const cl = (id, filter, w, o) => L.push({ id, type: "line", source: "contours", "source-layer": "contours", filter, layout: { "line-join": "round" }, paint: { "line-color": T.contour, "line-width": mm(w), "line-opacity": o } });
    cl("contour-0", ["==", ["get", "level"], 0], near ? 0.13 : mid ? 0.09 : 0.08, near ? 0.78 : mid ? 0.55 : 0.45);
    cl("contour-1", [">=", ["get", "level"], 1], near ? 0.3 : mid ? 0.19 : 0.15, near ? 0.95 : 0.75);
  }
  /* Eau */
  line("water-edge", "water", notTunnel, T.waterEdge, mm(0.3), { opacity: 0.8 });
  fill("water", "water", notTunnel, T.water);
  const wet = ["!=", ["get", "intermittent"], 1];
  if (!far) line("ditch", "waterway", ["all", cls("ditch", "drain"), notTunnel], T.river, mm(0.13), { opacity: near ? 0.8 : 0 });
  line("stream", "waterway", ["all", cls("stream", "canal"), notTunnel, wet], T.river, mm(near ? 0.3 : mid ? 0.24 : 0.15), {});
  line("stream-dry", "waterway", ["all", cls("stream", "canal"), notTunnel, ["!", wet]], T.river, mm(0.22), { dash: [5, 3] });
  line("river", "waterway", ["all", cls("river"), notTunnel], T.river, mm(near ? 0.65 : mid ? 0.55 : 0.42), {});

  if (!far) L.push({ id: "cliff", type: "line", ...src("mountain_peak"), filter: cls("cliff", "earth_bank"), paint: { "line-pattern": "cliff-outdoors", "line-width": mm(mid ? 1.05 : 0.8), "line-opacity": 0.85 } });

  /* Aérodromes : pistes à leur largeur réelle */
  fill("runway-area", "aeroway", ["all", ["==", ["geometry-type"], "Polygon"], cls("runway", "taxiway")], T.runway);
  line("taxiway", "aeroway", ["all", ["==", ["geometry-type"], "LineString"], cls("taxiway")], T.runway, real(18, 0.25), { opacity: 0.75 });
  line("runway", "aeroway", ["all", ["==", ["geometry-type"], "LineString"], cls("runway")], T.runway, real(48, 0.95), { layout: { "line-cap": "butt" } });
  if (near) line("runway-axis", "aeroway", ["all", ["==", ["geometry-type"], "LineString"], cls("runway")], "#FFFFFF", mm(0.14), { dash: [12, 9] });

  if (mid) fill("building", "building", null, near ? T.building : topo ? "#8B8781" : T.building, T.buildingLine && near ? { "fill-outline-color": T.buildingLine } : {});

  /* Routes */
  const BIG = ["motorway", "trunk", "primary"];
  const w = (add = 0) => ["match", ["get", "class"], "motorway", mm(1.05 * k + add), "trunk", mm(0.95 * k + add), "primary", mm(0.85 * k + add), "secondary", mm(0.72 * k + add), "tertiary", mm(0.56 * k + add), "minor", mm(0.36 * k + add), mm(0.2 * k + add)];
  const road = near ? [...BIG, "secondary", "tertiary", "minor", "service"] : mid ? [...BIG, "secondary", "tertiary", "minor"] : [...BIG, "secondary", "tertiary"];
  const isRoad = ["all", cls(...road), ["!", sub("driveway", "parking_aisle")]];
  const isMinor = cls("minor", "service");
  const color = ["match", ["get", "class"], BIG, T.major, "secondary", T.second, "tertiary", T.third, "service", topo ? T.minor : T.service, T.minor];
  const order = { layout: { "line-sort-key": ["match", ["get", "class"], "motorway", 7, "trunk", 6, "primary", 5, "secondary", 4, "tertiary", 3, "minor", 2, 1] } };
  line("road-tunnel", "transportation", ["all", isRoad, ["!", notTunnel]], T.casing, w(0.1), { dash: [1.6, 1.2], opacity: 0.55 });
  line("road-minor-case", "transportation", ["all", isRoad, isMinor, notTunnel], T.minorCase, w(near ? 0.24 : 0.18), order);
  if (!mid) line("road-thin", "transportation", ["all", cls("minor"), notTunnel], T.service, mm(0.12), { opacity: far ? 0 : 0.7 });
  line("road-minor", "transportation", ["all", isRoad, isMinor, notTunnel], T.minor, w(), order);
  line("road-case", "transportation", ["all", isRoad, ["!", isMinor], notTunnel], T.casing, w(0.28), order);
  line("bridge-case", "transportation", ["all", isRoad, ["==", ["get", "brunnel"], "bridge"]], "#1F1C19", w(0.55), { layout: { "line-cap": "butt" } });
  line("road", "transportation", ["all", isRoad, ["!", isMinor], notTunnel], color, w(), order);
  line("bridge-minor", "transportation", ["all", isRoad, isMinor, ["==", ["get", "brunnel"], "bridge"]], T.minor, w(), {});

  /* Voies ferrées */
  const rail = cls("rail", "transit");
  line("rail-tunnel", "transportation", ["all", rail, ["!", notTunnel]], T.rail, mm(0.25), { dash: [6, 5], opacity: 0.6 });
  const mainRail = ["all", rail, notTunnel, ["!", ["has", "service"]]]; // les faisceaux de triage restent en trait fin
  if (mid) line("rail-yard", "transportation", ["all", rail, notTunnel, ["has", "service"]], T.rail, mm(near ? 0.18 : 0.1), { opacity: 0.8 });
  line("rail", "transportation", mainRail, T.rail, mm(near ? 0.6 : 0.45), {});
  line("rail-dash", "transportation", mainRail, "#FFFFFF", mm(near ? 0.34 : 0.25), { dash: [5, 5] });

  /* Sentiers et pistes */
  const trail = (id, filter, c, width, extra) => line(id, null, ["all", filter, notTunnel], c, mm(width), extra, { source: "trails", "source-layer": "trails" });
  const plain = ["!", ["has", "grade"]];
  const graded = (g) => ["all", ["==", ["get", "grade"], g], ["!", sub("steps")]];
  const isPath = ["all", cls("path"), plain, ["!", sub("platform", "corridor", "cycleway", "steps", "footway", "pedestrian")]];
  const isFoot = ["all", cls("path"), plain, sub("footway", "pedestrian")];
  if (!far) {
    if (near) trail("track-halo", cls("track"), T.trailHalo, 0.72, { opacity: 0.6 });
    if (mid) trail("path-halo", ["any", isPath, graded(1), graded(2)], T.trailHalo, near ? 0.7 : 0.5, { opacity: near ? 0.7 : 0.55 });
    trail("track", ["all", cls("track"), plain], T.track, near ? 0.3 : mid ? 0.18 : 0.12, { dash: near ? [6, 2.2] : [8, 3], opacity: near ? 0.95 : 0.65 });
    if (near) trail("foot", isFoot, T.foot, 0.17, { dash: [3, 2.4], opacity: 0.8 });
    trail("path", isPath, T.path, near ? 0.34 : mid ? 0.24 : 0.15, { dash: [4, 1.7] });
    trail("path-hard", graded(1), T.pathHard, near ? 0.36 : mid ? 0.26 : 0.16, { dash: [1.1, 1.6] });
    trail("path-expert", graded(2), T.pathExpert, near ? 0.42 : mid ? 0.3 : 0.19, { dash: [1.05, 2.9] });
    if (near) trail("cycleway", ["==", ["get", "subclass"], "cycleway"], "#2B62C9", 0.2, { dash: [6, 2] });
    if (near) trail("steps", ["all", cls("path"), sub("steps")], T.path, 0.7, { dash: [0.4, 0.4] });
  }
  /* Remontées, lignes électriques, limites */
  line("aerialway", "transportation", cls("aerialway"), T.rail, mm(0.22), {});
  line("aerialway-tick", "transportation", cls("aerialway"), T.rail, mm(1.3), { dash: [0.17, 2.2] });
  line("ferry", "transportation", cls("ferry"), T.waterEdge, mm(0.25), { dash: [5, 3] });
  const power = { source: "extra" };
  if (mid) {
    line("power", null, ["==", ["get", "kind"], "power"], T.power, mm(0.2), { dash: [11, 3] }, power);
    L.push({ id: "power-dot", type: "symbol", source: "extra", filter: ["==", ["get", "kind"], "power"], layout: { "symbol-placement": "line", "symbol-spacing": mm(11), "icon-image": "pylon", "icon-size": mm(0.95) / 8, "icon-allow-overlap": true, "icon-ignore-placement": true } });
  }
  if (options.pistes) {
    const isPiste = (...f) => ["all", ["==", ["get", "kind"], "piste"], ...f];
    const flat = ["==", ["get", "area"], 0];
    L.push({ id: "piste-area", type: "fill", source: "extra", filter: isPiste(["==", ["get", "area"], 1]), paint: { "fill-color": PISTE_COLOR, "fill-opacity": 0.16 } });
    line("piste-case", null, isPiste(flat, ["==", ["get", "type"], "downhill"]), "#FFFFFF", mm(1.2), { opacity: 0.8 }, power);
    line("piste-line", null, isPiste(flat, ["==", ["get", "type"], "downhill"]), PISTE_COLOR, mm(0.7), {}, power);
    line("piste-other", null, isPiste(flat, ["!=", ["get", "type"], "downhill"]), PISTE_COLOR, mm(0.35), { dash: [5, 2.4] }, power);
  }
  line("border-region", "boundary", ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]], T.border, mm(0.3), { dash: [6, 2, 1.5, 2], opacity: 0.5 });
  line("border-country", "boundary", ["all", ["<=", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], T.border, mm(0.55), { dash: [5, 1.6, 1.2, 1.6], opacity: 0.8 });

  /* ── Textes : du moins au plus important, le dernier est placé d'abord ── */
  const text = (id, layer, filter, size, layout, paint = {}, source) => L.push({ id, type: "symbol", ...(source ?? src(layer)), ...(filter ? { filter } : {}),
    layout: { "text-field": NAME, "text-font": REG, "text-size": mm(size), "text-max-width": 8, "text-padding": mm(0.35), ...layout }, paint: { "text-color": T.text, "text-halo-color": T.halo, "text-halo-width": mm(0.3), ...paint } });
  const along = (gap, extra) => ({ "symbol-placement": "line", "symbol-spacing": mm(gap), "text-max-angle": 35, ...extra });
  const poi = (id, source, layer, filter, size, extra = {}) => L.push({ id, type: "symbol", source, ...(layer ? { "source-layer": layer } : {}), filter,
    layout: { "icon-image": ICON_EXPR, "icon-size": mm(size) / 20, "icon-padding": mm(0.2), "symbol-sort-key": ["coalesce", ["get", "rank"], 5], "text-field": NAME, "text-font": REG, "text-size": mm(1.75), "text-anchor": "top", "text-offset": [0, 0.95], "text-optional": true, "text-max-width": 8, "text-padding": mm(0.3), ...extra },
    paint: { "text-color": T.soft, "text-halo-color": T.halo, "text-halo-width": mm(0.28) } });

  if (options.services && near) poi("poi-minor", "omt", "poi", sub(...MINOR_POI), 2.3, { "text-field": "" });
  if (near) text("street-name", "transportation_name", ["all", cls("minor", "service"), ["==", ["geometry-type"], "LineString"]], 1.7, along(70), { "text-color": T.soft });
  if (near) text("path-name", "transportation_name", ["all", cls("path", "track"), ["==", ["geometry-type"], "LineString"]], 1.75, along(60), { "text-color": T.path });
  if (options.services && mid) poi("poi-general", "omt", "poi", ["all", sub(...GENERAL), ["<=", ["coalesce", ["get", "rank"], 99], near ? 60 : 5]], near ? 2.9 : 2.5, near ? {} : { "icon-padding": mm(2.6) });
  if (options.contours) text("contour-label", null, [">=", ["get", "level"], 1], 1.75, along(near ? 45 : 60, { "text-field": ["to-string", ["get", "ele"]], "text-padding": mm(1.4), "text-max-angle": 28 }), { "text-color": T.contourText, "text-halo-color": T.bg, "text-halo-width": mm(0.32) }, { source: "contours", "source-layer": "contours" });
  if (mid) text("stream-name", "waterway", ["all", ["has", "name"], cls("stream", "canal", "ditch", "drain")], 1.9, along(70, { "text-font": ITAL }), { "text-color": T.waterText, "text-halo-color": T.waterHalo });
  if (mid) text("park-name", "park", ["==", ["geometry-type"], "Point"], 1.9, { "text-font": ITAL }, { "text-color": T.park });
  text("place-small", "place", cls("suburb", "neighbourhood", "quarter", "isolated_dwelling", "locality", "farm", "islet"), 1.95, { "text-font": ITAL }, { "text-color": T.soft });
  if (!far) text("road-name", "transportation_name", ["all", cls(...BIG, "secondary", "tertiary"), ["==", ["geometry-type"], "LineString"]], 2, along(75), { "text-color": T.text });
  text("lift-name", "transportation_name", ["all", cls("aerialway"), ["==", ["geometry-type"], "LineString"]], 1.8, along(50, { "text-offset": [0, -0.9] }), {});
  if (options.pistes && mid) text("piste-name", null, ["all", ["==", ["get", "kind"], "piste"], ["==", ["get", "area"], 0], ["!=", ["coalesce", ["get", "label"], ""], ""]], 1.9, along(45, { "text-field": ["get", "label"], "text-font": BOLD, "text-offset": [0, -0.95] }), { "text-color": PISTE_COLOR }, { source: "extra" });
  text("place-hamlet", "place", cls("hamlet"), near ? 2.4 : 2.1, {}, {});
  if (options.pois && !far) { const gap = { "icon-padding": mm(near ? 0.2 : 2.6) }; poi("poi-hike", "trails", "poi", sub(...HIKE), near ? 3.3 : 2.7, gap); poi("extra-poi", "extra", null, ["==", ["get", "kind"], "poi"], near ? 3.3 : 2.7, gap); }

  const ele = ["concat", ["to-string", ["round", ["to-number", ["get", "ele"]]]], " m"];
  const withEle = ["case", ["has", "ele"], ["case", ["has", "name"], ["format", NAME, { "text-font": ["literal", BOLD] }, "\n", {}, ele, { "font-scale": 0.92 }], ele], NAME];
  const byHeight = ["-", 0, ["to-number", ["coalesce", ["get", "ele"], 0]]];
  if (!far) text("saddle", "mountain_peak", cls("saddle"), 2, { "text-field": withEle, "icon-image": "mountain-pass", "icon-size": mm(2.4) / 20, "text-anchor": "top", "text-offset": [0, 0.6], "text-optional": true }, { "text-color": T.peak });
  text("peak", "mountain_peak", cls("peak", "volcano"), near ? 2.25 : 2, { "text-field": withEle, "icon-image": "peak", "icon-size": mm(2.5) / 20, "text-anchor": "top", "text-offset": [0, 0.55], "text-optional": true, "symbol-sort-key": byHeight }, { "text-color": T.peak });
  if (options.flying) poi("fly", "extra", null, ["==", ["get", "kind"], "fly"], 3.8, { "icon-image": ["get", "subclass"] });
  text("water-name", "water_name", near ? ["!=", ["get", "class"], "swimming_pool"] : ["any", ["==", ["geometry-type"], "LineString"], ["match", ["get", "class"], ["sea", "ocean", "bay"], true, false]], 2.7, { "text-font": ITAL, "text-letter-spacing": 0.04 }, { "text-color": T.waterText, "text-halo-color": T.waterHalo });
  text("river-name", "waterway", ["all", ["has", "name"], cls("river")], 2.6, along(95, { "text-font": ITAL, "text-letter-spacing": 0.06, "text-max-angle": 45 }), { "text-color": T.waterText, "text-halo-color": T.waterHalo, "text-halo-width": mm(0.4) });
  text("runway-ref", "aeroway", ["all", cls("runway"), ["has", "ref"], ["==", ["geometry-type"], "LineString"]], 1.9, along(60, { "text-field": ["get", "ref"], "text-font": BOLD, "text-offset": [0, 1.1] }), {});
  /* Numéros des routes dans un cartouche, toujours droits */
  text("shield", "transportation_name", ["all", cls(...(near ? [...BIG, "secondary", "tertiary"] : [...BIG, "secondary"])), ["==", ["geometry-type"], "LineString"], ["has", "ref"], ["<=", ["coalesce", ["get", "ref_length"], 1], 9]], near ? 2.3 : 2.05,
    { "text-field": SHORT_REF, "text-font": BOLD, "symbol-placement": "line", "symbol-spacing": mm(near ? 70 : 60), "text-rotation-alignment": "viewport", "icon-rotation-alignment": "viewport", "icon-image": "shield", "icon-text-fit": "both", "icon-text-fit-padding": [mm(0.25), mm(0.6), mm(0.2), mm(0.6)], "text-padding": mm(5), "icon-padding": mm(5) }, { "text-halo-width": 0 });
  L.push({ id: "poi-airport", type: "symbol", ...src("aerodrome_label"), layout: { "icon-image": "airport-plane", "icon-size": mm(4.6) / 24, "text-field": ["case", ["has", "ele"], ["concat", NAME, "\n", ["to-string", ["get", "ele"]], " m"], NAME], "text-font": BOLD, "text-size": mm(2.4), "text-anchor": "top", "text-offset": [0, 1.05], "text-max-width": 10, "text-optional": true }, paint: { "text-color": T.text, "text-halo-color": T.halo, "text-halo-width": mm(0.35) } });
  text("place-village", "place", cls("village", "island"), near ? 3.3 : mid ? 2.9 : 2.4, { "text-font": topo ? BOLD : REG }, { "text-halo-width": mm(0.42) });
  text("place-city", "place", cls("city", "town"), ["match", ["get", "class"], "city", mm(5.6), mm(near ? 4.5 : 3.7)], { "text-font": BOLD, "symbol-sort-key": ["coalesce", ["get", "rank"], 20], "text-size": ["match", ["get", "class"], "city", mm(5.6), mm(near ? 4.5 : 3.7)] }, { "text-halo-width": mm(0.5) });
  return L;
}

/** Tracés, bornes, départ et lieux de l'utilisateur, par-dessus la carte */
export function printOverlay(px) {
  const mm = (v) => v * px;
  const both = ["Noto Sans Bold"];
  return {
    under: trackLayers("p", "traces", [1.15, 1.95, 2.35].map(mm)),
    over: [
      { id: "p-arrows", type: "symbol", source: "traces", layout: { "symbol-placement": "line", "symbol-spacing": mm(24), "icon-image": "route-arrow", "icon-size": mm(2.2) / 16, "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true } },
      { id: "p-name", type: "symbol", source: "traces", filter: ["has", "label"], layout: { "symbol-placement": "line", "symbol-spacing": mm(110), "text-field": ["get", "label"], "text-font": both, "text-size": mm(2.5), "text-offset": [0, -1.15], "text-max-angle": 40 }, paint: { "text-color": ["get", "ink"], "text-halo-color": "#FFFFFF", "text-halo-width": mm(0.45) } },
      { id: "p-km", type: "circle", source: "km", paint: { "circle-radius": mm(1.75), "circle-color": "#FFFFFF", "circle-stroke-color": ["get", "c"], "circle-stroke-width": mm(0.4) } },
      { id: "p-km-t", type: "symbol", source: "km", layout: { "text-field": ["to-string", ["get", "k"]], "text-font": both, "text-size": mm(2), "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#16161C" } },
      { id: "p-own", type: "circle", source: "own", paint: { "circle-radius": ["case", ["==", ["get", "icon"], ""], mm(1.5), mm(2.35)], "circle-color": ["case", ["==", ["get", "icon"], ""], ["get", "color"], "#FFFFFF"], "circle-stroke-color": ["case", ["==", ["get", "icon"], ""], "#FFFFFF", ["get", "color"]], "circle-stroke-width": mm(0.45) } },
      { id: "p-own-t", type: "symbol", source: "own", layout: { "icon-image": ["get", "icon"], "icon-size": mm(3.4) / 20, "icon-allow-overlap": true, "text-optional": true, "text-field": ["get", "name"], "text-font": both, "text-size": mm(2.2), "text-anchor": "top", "text-offset": [0, 1.25], "text-max-width": 9 }, paint: { "text-color": "#16161C", "text-halo-color": "#FFFFFF", "text-halo-width": mm(0.42) } },
      { id: "p-ends", type: "circle", source: "ends", paint: { "circle-radius": mm(1.9), "circle-color": ["get", "c"], "circle-stroke-color": "#FFFFFF", "circle-stroke-width": mm(0.65) } },
      { id: "p-ends-t", type: "symbol", source: "ends", layout: { "text-field": ["get", "t"], "text-font": both, "text-size": mm(2.6), "text-anchor": "bottom", "text-offset": [0, -0.95], "text-allow-overlap": true }, paint: { "text-color": "#16161C", "text-halo-color": "#FFFFFF", "text-halo-width": mm(0.5) } },
    ],
  };
}
