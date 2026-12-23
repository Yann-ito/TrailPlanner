/* Journal de la sortie en cours : une ligne JSON par position, écrite aussitôt.
   Il survit à la mise en veille de la carte et à la fermeture de l'application. */
import { File, Paths } from "expo-file-system";

const file = new File(Paths.document, "sortie.jsonl");
let id = "";
let entries = [];
let next = 1;

try {
  if (file.exists) {
    const text = file.textSync();
    if (text && !text.endsWith("\n")) file.writeSync("\n", { append: true }); // ligne coupée par un arrêt brutal : la suite repart proprement
    for (const line of text.split("\n")) {
      if (!line) continue;
      try { const o = JSON.parse(line); if (o.id) id = o.id; else entries.push(o); } catch { /* ligne incomplète */ }
    }
    if (!id) entries = [];
    next = (entries.at(-1)?.seq ?? 0) + 1;
  }
} catch (e) { console.warn("[journal]", e); }

/** Le même identifiant reprend le journal, un nouveau en ouvre un autre, vide l'efface */
export function openLog(newId) {
  if (newId === id) return;
  id = newId;
  entries = [];
  next = 1;
  try { if (id) file.writeSync(`${JSON.stringify({ id })}\n`); else if (file.exists) file.delete(); } catch (e) { console.warn("[journal]", e); }
}

/** Numérote les positions et les range */
export function appendLog(fixes) {
  const out = fixes.map((f) => ({ ...f, seq: next++ }));
  entries.push(...out);
  try { file.writeSync(out.map((f) => `${JSON.stringify(f)}\n`).join(""), { append: true }); } catch (e) { console.warn("[journal]", e); }
  return out;
}
export const logIsOpen = () => !!id;
export const fixesAfter = (seq) => entries.filter((f) => f.seq > seq);
