/* GPS et boussole. Pendant une sortie, la position est relevée écran éteint par une tâche en arrière-plan ;
   chaque point est numéroté et écrit sur le disque, la carte réclame ceux qu'elle a manqués.
   Dans Expo Go, l'arrière-plan n'existe pas : on garde alors l'écran allumé. */
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { openLog, appendLog, fixesAfter, logIsOpen } from "./outingLog";

const TASK = "trailplanner-sortie";
const AWAKE = "sortie";
const pos = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const toFix = ({ coords: c, timestamp }) => ({ lng: c.longitude, lat: c.latitude, acc: c.accuracy, alt: c.altitudeAccuracy > 0 ? c.altitude : null, altAcc: pos(c.altitudeAccuracy), speed: pos(c.speed), course: pos(c.heading), t: Math.round(timestamp), seq: 0 });

class LocationService {
  onFix = null; onHeading = null; onStatus = null;
  wanted = false; compass = false; recording = false; active = true;
  mode = "none"; // none | watch (application ouverte) | task (sortie, y compris écran éteint)
  sub = null; headSub = null; noTask = false; heard = 0;
  queue = Promise.resolve();

  start() { this.wanted = true; return this.apply(); }
  stop() { if (this.recording) return this.queue; this.wanted = false; this.compass = false; return this.apply(); }
  setCompass(on) { this.compass = on; return this.apply(); }
  record(on, id) { this.told = true; openLog(id); this.recording = on && !!id; if (this.recording) this.wanted = true; return this.apply(); }
  setActive(active) { this.active = active; return this.apply(); }
  fixesAfter(seq) { return fixesAfter(seq); }

  /* Les changements d'état passent l'un après l'autre : deux démarrages ne peuvent pas se croiser */
  apply() { this.queue = this.queue.then(() => this.settle()).catch((e) => console.warn("[gps]", e?.message ?? e)); return this.queue; }
  async settle() {
    let granted = false;
    let limited = false;
    if (this.wanted) {
      let p = await Location.getForegroundPermissionsAsync();
      if (!p.granted && p.canAskAgain && this.active) p = await Location.requestForegroundPermissionsAsync();
      granted = p.granted;
      limited = p.ios?.accuracy === "reduced";
      this.onStatus?.(granted ? "ok" : "denied", limited);
    }
    const goal = !this.wanted || !granted ? "none" : this.recording && !this.noTask ? "task" : this.active ? "watch" : "none";
    if (goal !== this.mode) {
      // la nouvelle source démarre avant que l'ancienne s'arrête : aucun trou dans la trace
      const old = this.mode;
      const oldSub = this.sub;
      this.sub = null;
      this.mode = goal;
      if (goal === "task") { try { await this.startTask(); } catch (e) { console.warn("[gps] arrière-plan indisponible :", e?.message ?? e); this.noTask = true; this.mode = this.active ? "watch" : "none"; } }
      if (this.mode === "watch") this.sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Highest, distanceInterval: 0, timeInterval: 1000 }, (l) => this.receive([l]), () => {});
      oldSub?.remove();
      if (old === "task") await this.stopTask();
    }
    const awake = this.recording && this.noTask;
    if (awake) await activateKeepAwakeAsync(AWAKE); else if (this.awake) await deactivateKeepAwake(AWAKE);
    this.awake = awake;
    const turn = granted && this.active && this.compass;
    if (turn && !this.headSub) this.headSub = await Location.watchHeadingAsync((h) => this.heading(h), () => {});
    if (!turn && this.headSub) { this.headSub.remove(); this.headSub = null; }
  }
  startTask() {
    return Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.Highest,
      activityType: Location.ActivityType.Fitness,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      deferredUpdatesInterval: 20000, // écran éteint : les points arrivent par paquets, l'iPhone se rendort entre deux
    });
  }
  async stopTask() { if (await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(TASK); }
  /** Tâche restée d'un lancement précédent alors qu'aucune sortie n'est en cours */
  async tidy() { this.queue = this.queue.then(async () => { if (this.mode !== "task") await this.stopTask(); }).catch(() => {}); return this.queue; }

  heading(h) {
    const v = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
    if (!(v >= 0) || Date.now() - this.heard < 120) return;
    this.heard = Date.now();
    this.onHeading?.(v);
  }
  receive(locations, fromTask) {
    let list = locations.map(toFix).filter((f) => f.acc >= 0 && Number.isFinite(f.lng));
    if (!list.length) return;
    // iOS a pu relancer l'application en pleine sortie, avant que la carte ait eu le temps de le dire
    if (this.recording || (fromTask && !this.told && logIsOpen())) list = appendLog(list);
    if (this.active) for (const f of list) this.onFix?.(f); // sinon la carte est en veille : elle demandera la suite au réveil
  }
}

export const location = new LocationService();
if (!TaskManager.isTaskDefined(TASK)) TaskManager.defineTask(TASK, async ({ data }) => { if (data?.locations?.length) location.receive(data.locations, true); });
