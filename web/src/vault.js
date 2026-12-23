/* Double des tracés, lieux, dossiers et de la sortie en cours dans IndexedDB.
   Il arrive que le navigateur ouvre la page avec un localStorage vide : sans précaution, l'application
   enregistrerait alors une bibliothèque vide par-dessus la vraie. */
import { idbGet, idbWrite } from "./offline.js";

const KEYS = ["tracks", "spots", "folders", "rec"];
const has = (k) => { try { return localStorage.getItem(`trailplanner.${k}`) !== null; } catch { return true; } };
const missing = new Set(KEYS.filter((k) => !has(k)));
const timers = new Map();

/** Vrai tant qu'on ne sait pas si une donnée absente existe ailleurs : il ne faut rien écrire par-dessus */
export const onHold = (k) => missing.has(k);
export function mirror(k, json) {
  if (!KEYS.includes(k)) return;
  clearTimeout(timers.get(k)?.t);
  const go = () => { timers.delete(k); idbWrite("extras", (s) => s.put({ v: json, t: Date.now() }, `carnet/${k}`)).catch(() => {}); };
  timers.set(k, { go, t: setTimeout(go, 400) });
}
window.addEventListener("pagehide", () => { for (const { go, t } of [...timers.values()]) { clearTimeout(t); go(); } });

/** Données retrouvées : { tracks?, spots?, folders?, rec? } */
export const recovered = (async () => {
  const out = {};
  await Promise.all([...missing].map(async (k) => { try { const r = await idbGet("extras", `carnet/${k}`); if (r?.v) out[k] = JSON.parse(r.v); } catch { /* pas de copie */ } }));
  missing.clear();
  return out;
})();
