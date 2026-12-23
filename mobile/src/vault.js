/* Double des lieux, tracés et réglages dans un fichier de l'application, inclus dans la sauvegarde de l'iPhone.
   Si iOS vide le stockage de la carte, tout est remis en place au lancement suivant. */
import { File, Paths } from "expo-file-system";

const file = new File(Paths.document, "carnet.json");
let values = {};
let timer = null;
try { if (file.exists) values = JSON.parse(file.textSync()); } catch (e) { console.warn("[carnet]", e); }

export function setValue(key, value) {
  if ((values[key] ?? null) === value) return;
  if (value == null) delete values[key]; else values[key] = value;
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}
export function flush() {
  if (timer == null) return;
  clearTimeout(timer);
  timer = null;
  try { // écrit à côté puis remplace : une coupure ne peut pas abîmer la copie
    const draft = new File(Paths.document, "carnet.tmp.json");
    draft.writeSync(JSON.stringify(values));
    draft.moveSync(file, { overwrite: true });
  } catch (e) { console.warn("[carnet]", e); }
}

/** U+2028 et U+2029 sont permis en JSON mais coupent une ligne de JavaScript */
export const safeJson = (v) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Exécuté avant la carte : rétablit ce qui manque, puis recopie chaque enregistrement ici */
export const bootScript = () => `(() => {
  const saved = ${safeJson(values)};
  const ours = (k) => String(k).startsWith("trailplanner.");
  const post = (key, value) => window.ReactNativeWebView.postMessage(JSON.stringify({ cmd: "save", key, value }));
  try {
    for (const [k, v] of Object.entries(saved)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    const { setItem, removeItem } = Storage.prototype;
    Storage.prototype.setItem = function (k, v) { setItem.call(this, k, v); if (this === localStorage && ours(k)) post(String(k), String(v)); };
    Storage.prototype.removeItem = function (k) { removeItem.call(this, k); if (this === localStorage && ours(k)) post(String(k), null); };
  } catch (e) { console.warn(e); }
})(); true;`;
