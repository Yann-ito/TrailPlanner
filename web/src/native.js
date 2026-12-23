/* Pont avec l'application iOS (WKWebView en Swift, ou react-native-webview avec Expo). Dans un navigateur, `native` vaut null et rien ne change. */
const rn = window.ReactNativeWebView;
const port = window.webkit?.messageHandlers?.trail ?? (rn && { postMessage: (m) => rn.postMessage(JSON.stringify(m)) });
export const native = port ? { send: (cmd, data = {}) => port.postMessage({ cmd, ...data }) } : null;
export const haptic = (kind = "light") => { if (native) native.send("haptic", { kind }); else navigator.vibrate?.(kind === "light" ? 8 : 25); };
/* Contexte non sécurisé (schéma propre à l'application, http local) : randomUUID peut manquer */
if (!crypto.randomUUID) crypto.randomUUID = () => "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));
