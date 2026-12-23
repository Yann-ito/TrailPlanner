import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { StatusBar } from "expo-status-bar";
import { Asset } from "expo-asset";
import { File, Paths } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import * as SplashScreen from "expo-splash-screen";
import { location } from "./location";
import { bootScript, flush, safeJson, setValue } from "./vault";

SplashScreen.preventAutoHideAsync().catch(() => {});

/* La page est embarquée ; cette adresse fixe lui donne un espace de stockage stable d'une version à l'autre */
const HOME = "https://yann-ito.github.io/TrailPlanner/";

async function readPage() {
  const asset = await Asset.fromModule(require("../assets/carte.html")).downloadAsync();
  return new File(asset.localUri).text();
}
function vibrate(kind) {
  const p = kind === "success" ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    : kind === "warning" ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
      : Haptics.impactAsync(kind === "medium" ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
  p.catch(() => {});
}
/** GPX, PDF ou image : feuille de partage du système */
async function share({ name, base64 }) {
  const file = new File(Paths.cache, String(name).replace(/[/:]/g, "-"));
  await file.write(base64, { encoding: "base64" });
  await Sharing.shareAsync(file.uri);
}

export default function App() {
  const web = useRef(null);
  const ready = useRef(false);
  const waiting = useRef(null); // GPX reçu avant que la carte soit prête
  const [html, setHtml] = useState(null);
  const [problem, setProblem] = useState(null);
  const [round, setRound] = useState(0); // change quand la carte doit être rechargée

  const call = useCallback((method, ...args) => {
    if (ready.current) web.current?.injectJavaScript(`window.trailNative?.${method}(${args.map((a) => safeJson(a ?? null)).join(",")});true;`);
  }, []);
  const sendFile = useCallback(() => { if (ready.current && waiting.current) { const { name, text } = waiting.current; waiting.current = null; call("openFile", name, text); } }, [call]);

  const load = useCallback(() => {
    setProblem(null);
    ready.current = false;
    readPage().then(setHtml).catch((e) => { setProblem(e?.message ?? String(e)); SplashScreen.hide(); });
    setRound((n) => n + 1);
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    location.onFix = (f) => call("fix", f);
    location.onHeading = (h) => call("heading", h);
    location.onStatus = (s, limited) => call("status", s, limited);
    const open = async (url) => { // GPX ouvert depuis Fichiers, Mail ou AirDrop
      if (!url?.startsWith("file:")) return;
      try { const file = new File(url); waiting.current = { name: decodeURIComponent(file.name), text: await file.text() }; sendFile(); } catch (e) { console.warn("[gpx]", e); }
    };
    Linking.getInitialURL().then(open).catch(() => {});
    const link = Linking.addEventListener("url", (e) => open(e.url));
    const state = AppState.addEventListener("change", (s) => {
      if (s === "active") { location.setActive(true); call("wake"); }
      if (s === "background") { location.setActive(false); flush(); }
    });
    return () => { link.remove(); state.remove(); location.onFix = location.onHeading = location.onStatus = null; };
  }, [call, sendFile]);

  const onMessage = useCallback((e) => {
    let m;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    switch (m.cmd) {
      case "ready": ready.current = true; SplashScreen.hide(); sendFile(); setTimeout(() => location.tidy(), 4000); break;
      case "start": location.start(); break;
      case "stop": location.stop(); break;
      case "compass": location.setCompass(!!m.on); break;
      case "record": location.record(!!m.on, m.id ?? ""); break;
      case "since": call("batch", location.fixesAfter(m.seq ?? 0)); break;
      case "haptic": vibrate(m.kind); break;
      case "share": share(m).catch((err) => console.warn("[partage]", err)); break;
      case "save": setValue(m.key, m.value ?? null); break;
      case "settings": Linking.openSettings(); break;
      default:
    }
  }, [call, sendFile]);

  const source = useMemo(() => html && { html, baseUrl: HOME }, [html]);
  const boot = useMemo(() => bootScript(), [round]); // eslint-disable-line react-hooks/exhaustive-deps
  const outside = useCallback(({ url }) => { // les liens s'ouvrent hors de l'application
    if (url === HOME || /^(about|blob|data):/.test(url)) return true;
    Linking.openURL(url).catch(() => {});
    return false;
  }, []);

  return (
    <View style={s.page}>
      <StatusBar style="dark" />
      {source && !problem && (
        <WebView
          key={round}
          ref={web}
          source={source}
          style={s.web}
          originWhitelist={["*"]}
          injectedJavaScriptBeforeContentLoaded={boot}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={outside}
          onOpenWindow={(e) => Linking.openURL(e.nativeEvent.targetUrl).catch(() => {})}
          onContentProcessDidTerminate={load}
          onError={(e) => { setProblem(e.nativeEvent.description); SplashScreen.hide(); }}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          scrollEnabled={false}
          bounces={false}
          allowsLinkPreview={false}
          hideKeyboardAccessoryView
          webviewDebuggingEnabled={__DEV__}
        />
      )}
      {problem && (
        <View style={s.problem}>
          <Text style={s.title}>La carte ne s'ouvre pas</Text>
          <Text style={s.text}>{problem}</Text>
          <Pressable accessibilityRole="button" style={({ pressed }) => [s.button, pressed && s.pressed]} onPress={load}><Text style={s.buttonText}>Réessayer</Text></Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F2F4F3" },
  web: { flex: 1, backgroundColor: "#F2F4F3" },
  problem: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 },
  title: { fontSize: 22, fontWeight: "600", color: "#1C211E" },
  text: { fontSize: 16, color: "#59615C", textAlign: "center" },
  button: { marginTop: 8, minHeight: 50, justifyContent: "center", paddingHorizontal: 28, borderRadius: 25, backgroundColor: "#006C35" },
  pressed: { opacity: 0.7 },
  buttonText: { fontSize: 17, fontWeight: "600", color: "#FFFFFF" },
});
