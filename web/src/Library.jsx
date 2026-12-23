/* Mes lieux et mes tracés, rangés dans des dossiers */
import { useMemo, useRef, useState } from "react";
import { SPOT_KINDS, spotKind, nf, fmtDist, haversine } from "./core.jsx";
import { I, Panel, SpotBadge, KindGrid, EyeButton } from "./ui.jsx";
import { traceColors } from "./omStyle.js";
import { TraceCard } from "./Trace.jsx";
import { LinkedPlaces, Swatch, Grip, Ghost, useDrag } from "./Linked.jsx";

export const COLORS = ["#D6007A", "#7A12E0", "#E3141E", "#0B3BFF", "#16161C", "#FF4D00", "#00857A", "#0A7A1E", "#FFE000", "#7A3510"];
export const DEFAULT_FOLDER = { id: "main", name: "Mes lieux", color: "#006C35" };
const SORTS = [["recent", "Plus récents"], ["name", "Nom"], ["near", "Plus proches"], ["kind", "Type"], ["length", "Longueur"]];

export function FolderPicker({ folders, value, onChange, onCreate }) {
  return (
    <label className="select"><I n="folder" s={18} />
      <select value={value} aria-label="Dossier" onChange={(e) => {
        if (e.target.value !== "+") { onChange(e.target.value); return; }
        const name = window.prompt("Nom du nouveau dossier")?.trim();
        if (name) onChange(onCreate(name));
      }}>
        {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        <option value="+">Nouveau dossier…</option>
      </select>
    </label>
  );
}
export const Swatches = ({ value, onPick }) => <div className="swatches" role="group" aria-label="Couleur">{COLORS.map((c) => <button key={c} type="button" style={{ background: c }} aria-pressed={traceColors(value).color === traceColors(c).color} aria-label={`Couleur ${c}`} onClick={() => onPick(c)} />)}</div>;

export function SpotForm({ spot, folders, onCreateFolder, onSave, onDelete, onClose }) {
  const [d, setD] = useState({ name: spot.name, kind: spot.kind, note: spot.note ?? "", folder: spot.folder ?? "main" });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ ...spot, ...d, name: d.name.trim() || spotKind(d.kind).label }); }}>
      <label className="field"><input autoFocus value={d.name} maxLength={60} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Nom" aria-label="Nom du lieu" /></label>
      <FolderPicker folders={folders} value={d.folder} onChange={(folder) => setD((x) => ({ ...x, folder }))} onCreate={onCreateFolder} />
      <KindGrid value={d.kind} onPick={(kind) => setD({ ...d, kind })} />
      <label className="field field--area"><textarea rows={2} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder="Note : accès, eau proche, abri du vent…" aria-label="Note" /></label>
      <p className="hint">Faites glisser le repère sur la carte pour l'ajuster.</p>
      <div className="actions"><button type="submit" className="btn btn--main">Enregistrer</button><button type="button" className="btn btn--soft" onClick={() => onDelete(spot)}><I n="trash" s={18} />Supprimer</button></div>
    </form>
  );
}
export function TrackForm({ track, folders, onCreateFolder, onSave, onDelete }) {
  const [d, setD] = useState({ name: track.name, color: track.color, folder: track.folder ?? "main" });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ ...track, ...d, name: d.name.trim() || "Tracé" }); }}>
      <label className="field"><input autoFocus value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Nom du tracé" aria-label="Nom du tracé" /></label>
      <FolderPicker folders={folders} value={d.folder} onChange={(folder) => setD((x) => ({ ...x, folder }))} onCreate={onCreateFolder} />
      <Swatches value={d.color} onPick={(color) => setD({ ...d, color })} />
      <div className="actions"><button type="submit" className="btn btn--main">Enregistrer</button><button type="button" className="btn btn--soft" onClick={() => onDelete(track)}><I n="trash" s={18} />Supprimer</button></div>
    </form>
  );
}
function FolderForm({ folder, first, last, only, onSave, onMove, onDelete }) {
  const [d, setD] = useState({ name: folder.name, color: folder.color });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ ...folder, ...d, name: d.name.trim() || folder.name }); }}>
      <label className="field"><input autoFocus value={d.name} maxLength={40} onChange={(e) => setD({ ...d, name: e.target.value })} aria-label="Nom du dossier" /></label>
      <Swatches value={d.color} onPick={(color) => setD({ ...d, color })} />
      <div className="actions">
        <button type="button" className="btn btn--soft" disabled={first} onClick={() => onMove(-1)}><I n="up" s={18} />Monter</button>
        <button type="button" className="btn btn--soft" disabled={last} onClick={() => onMove(1)}><I n="down" s={18} />Descendre</button>
        <button type="submit" className="btn btn--main">Enregistrer</button>
        {!only && <button type="button" className="btn btn--soft" onClick={onDelete}><I n="trash" s={18} />Supprimer</button>}
      </div>
    </form>
  );
}

export function LibraryPanel({ spots, tracks, folders, setFolders, onCreateFolder, editing, setEditing, placing, setPlacing, center, onSaveSpot, onDeleteSpot, onSaveTrack, onDeleteTrack, onFocus, onOpenTrack, onExportFolder, onDeleteFolder, onImport, onFit, onClose, current, live, adding, setAdding, onPlaces, onMove, onOpenRef, suggest, onShowTrack, onReshape, editingTrack, opened, setOpened, isShown, onEye, onHover, load }) {
  const file = useRef(null);
  const [closed, setClosed] = useState(() => new Set());
  const [sort, setSort] = useState("recent");
  const [target, setTarget] = useState(null); // dossier en cours de modification
  /* Un lieu rangé sous un tracé n'est plus répété dans son dossier */
  const nested = useMemo(() => new Set([...tracks, ...(current ? [current] : [])].flatMap((t) => (t.places ?? []).map((p) => p.spotId).filter(Boolean))), [tracks, current]);
  const toggle = (id, on) => setOpened((o) => { const n = new Set(o); if (on ?? !n.has(id)) n.add(id); else n.delete(id); return n; });
  const { drag, props: dragProps } = useDrag(
    (item, over) => { const [kind, id] = [over.slice(0, over.indexOf(":")), over.slice(over.indexOf(":") + 1)]; onMove(item, kind, id); if (kind === "track") toggle(id, true); },
    (over) => { if (over.startsWith("track:")) toggle(over.slice(6), true); else setClosed((o) => { const n = new Set(o); n.delete(over.slice(7)); return n; }); },
  );
  const spot = editing && spots.find((s) => s.id === editing);
  const track = editing && tracks.find((t) => t.id === editing);
  const back = () => setEditing(null);
  if (spot) return <Panel title="Modifier le lieu" onClose={onClose} onBack={back}><SpotForm key={spot.id} {...{ spot, folders, onCreateFolder }} onSave={(s) => { onSaveSpot(s); back(); }} onDelete={onDeleteSpot} onClose={back} /></Panel>;
  if (track) return <Panel title="Modifier le tracé" onClose={onClose} onBack={back}><TrackForm key={track.id} {...{ track, folders, onCreateFolder }} onSave={(t) => { onSaveTrack(t); back(); }} onDelete={onDeleteTrack} /></Panel>;
  const f = target && folders.find((x) => x.id === target);
  if (f) {
    const i = folders.indexOf(f);
    return (
      <Panel title="Modifier le dossier" onClose={onClose} onBack={() => setTarget(null)}>
        <FolderForm key={f.id} folder={f} first={i === 0} last={i === folders.length - 1} only={folders.length === 1}
          onSave={(n) => { setFolders((l) => l.map((x) => (x.id === n.id ? n : x))); setTarget(null); }}
          onMove={(d) => setFolders((l) => { const a = [...l]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); return a; })}
          onDelete={() => { if (onDeleteFolder(f)) setTarget(null); }} />
      </Panel>
    );
  }
  const where = (x) => (x.coords ? x.coords[0] : [x.lng, x.lat]);
  const cmp = {
    recent: (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0), name: (a, b) => a.name.localeCompare(b.name, "fr", { numeric: true }),
    near: (a, b) => haversine(center, where(a)) - haversine(center, where(b)),
    kind: (a, b) => (a.coords ? "zz" : spotKind(a.kind).label).localeCompare(b.coords ? "zz" : spotKind(b.kind).label, "fr") || a.name.localeCompare(b.name, "fr"),
    length: (a, b) => (b.distance ?? -1) - (a.distance ?? -1),
  }[sort];
  const known = new Set(folders.map((x) => x.id));
  const inside = (id) => [...spots, ...tracks].filter((x) => (known.has(x.folder) ? x.folder : folders[0].id) === id).sort(cmp);
  const trackItem = (t) => {
    const on = opened.has(t.id);
    const places = live(t.places);
    const ref = (p) => ({ type: "ref", ref: p, from: t.id, label: p.name || "Lieu" });
    return (
      <li key={t.id} data-drop={`track:${t.id}`} className={`trk ${on ? "is-open" : ""} ${(t.id === "route" ? t.hidden : !isShown(t)) ? "is-off" : ""} ${drag?.over === `track:${t.id}` ? "is-over" : ""}`}>
        <div className="with-end" {...(t.id === "route" ? {} : dragProps({ type: "track", id: t.id, label: t.name }))}>
          {t.id !== "route" && <Grip />}
          <button type="button" className="row" aria-expanded={on} onClick={() => { toggle(t.id); if (!on) onShowTrack(t); }}>
            <Swatch color={t.color} />
            <span className="row__main"><b>{t.name}</b><small>{[fmtDist(t.distance), t.ascent ? `↗ ${nf.format(t.ascent)} m` : "", places.length ? `${places.length} lieu${places.length > 1 ? "x" : ""}` : ""].filter(Boolean).join(" · ")}</small></span>
            {sort === "near" && t.id !== "route" && <span className="row__end">{fmtDist(haversine(center, where(t)))}</span>}
            <span className={`turn ${on ? "is-on" : ""}`}><I n="chevron" s={18} /></span>
          </button>
          <EyeButton hidden={t.id === "route" ? t.hidden : !isShown(t)} name={t.name} onClick={() => onEye(t)} />
          {t.id !== "route" && <button type="button" className="ib" aria-label={`Modifier ${t.name}`} title="Nom, couleur, dossier" onClick={() => setEditing(t.id)}><I n="edit" s={18} /></button>}
        </div>
        {on && (
          <div className="trk__in">
            <TraceCard track={t} load={load} onHover={onHover} />
            <LinkedPlaces title={false} coords={t.coords} places={places} adding={adding === t.id} onAdding={() => setAdding(adding === t.id ? null : t.id)} onChange={(p) => onPlaces(t.id, p)} onOpen={onOpenRef} suggest={suggest} dragProps={(d) => dragProps(ref(d.ref))} />
            <button type="button" className="link" onClick={() => onOpenTrack(t)}>Ouvrir la fiche</button>
            {t.id !== "route" && <button type="button" className="link" onClick={() => onReshape(t)}>Modifier le tracé</button>}
          </div>
        )}
      </li>
    );
  };
  return (
    <Panel title="Mes lieux" onClose={onClose}>
      <h3>Ajouter un lieu</h3>
      <KindGrid value={placing} onPick={(k) => setPlacing(placing === k ? null : k)} />
      <p className="hint">{placing ? <>Touchez la carte pour placer : <b>{SPOT_KINDS[placing].label}</b></> : "Choisissez un type, puis touchez la carte."}</p>
      <div className="listbar">
        <label className="select select--small"><I n="sort" s={17} /><select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Classer par">{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <button type="button" className="btn btn--soft" onClick={() => { const n = window.prompt("Nom du nouveau dossier")?.trim(); if (n) onCreateFolder(n); }}><I n="plus" s={18} />Dossier</button>
      </div>
      {current && <section className="folder"><ul className="list">{trackItem(current)}</ul></section>}
      {tracks.length > 0 && spots.some((x) => !nested.has(x.id)) && <p className="hint">Glissez un lieu sur un tracé pour l'y ranger.</p>}
      {folders.map((fo) => {
        const items = inside(fo.id);
        const shown = items.filter((x) => x.coords || !nested.has(x.id));
        const isOpen = !closed.has(fo.id);
        return (
          <section key={fo.id} data-drop={`folder:${fo.id}`} className={`folder ${fo.hidden ? "is-hidden" : ""} ${drag?.over === `folder:${fo.id}` ? "is-over" : ""}`}>
            <header>
              <button type="button" className="folder__name" aria-expanded={isOpen} onClick={() => setClosed((o) => { const n = new Set(o); if (n.has(fo.id)) n.delete(fo.id); else n.add(fo.id); return n; })}>
                <span style={{ color: fo.color }}><I n="folder" s={21} /></span><b>{fo.name}</b><small>{items.length}</small></button>
              <EyeButton hidden={fo.hidden} name={fo.name} onClick={() => setFolders((l) => l.map((x) => (x.id === fo.id ? { ...x, hidden: !x.hidden } : x)))} />
              <button type="button" className="ib" disabled={!items.length} aria-label={`Exporter ${fo.name} en GPX`} title="Exporter en GPX" onClick={() => onExportFolder(fo, items)}><I n="download" s={18} /></button>
              <button type="button" className="ib" aria-label={`Modifier le dossier ${fo.name}`} title="Modifier" onClick={() => setTarget(fo.id)}><I n="edit" s={18} /></button>
            </header>
            {isOpen && (shown.length ? (
              <ul className="list">{shown.map((x) => (x.coords ? x.id !== editingTrack && trackItem(x) : (
                <li key={x.id} className={`with-end ${isShown(x) ? "" : "is-off"}`} {...dragProps({ type: "spot", id: x.id, label: x.name })}>
                  <Grip />
                  <button type="button" className="row" onClick={() => onFocus(x)}>
                    <SpotBadge kind={x.kind} />
                    <span className="row__main"><b>{x.name}</b><small>{x.note || spotKind(x.kind).label}</small></span>
                    {sort === "near" && <span className="row__end">{fmtDist(haversine(center, where(x)))}</span>}
                  </button>
                  <EyeButton hidden={!isShown(x)} name={x.name} onClick={() => onEye(x)} />
                  <button type="button" className="ib" aria-label={`Modifier ${x.name}`} onClick={() => setEditing(x.id)}><I n="edit" s={18} /></button>
                </li>
              )))}</ul>
            ) : <p className="hint">Dossier vide.</p>)}
          </section>
        );
      })}
      <div className="actions">
        <button type="button" className="btn btn--soft" disabled={!spots.length && !tracks.length} onClick={onFit}><I n="frame" s={18} />Tout voir</button>
        <button type="button" className="btn btn--soft" onClick={() => file.current.click()}><I n="upload" s={18} />Importer GPX</button>
        <input ref={file} type="file" accept=".gpx,application/gpx+xml" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) onImport(x); e.target.value = ""; }} />
      </div>
      <Ghost drag={drag} />
    </Panel>
  );
}
