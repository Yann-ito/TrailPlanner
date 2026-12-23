// Fabrique ../index.html (site) et la page embarquée dans les applications iPhone, chacune en un seul fichier
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
const r = await build({ entryPoints: ["src/main.jsx"], bundle: true, format: "esm", jsx: "automatic", minify: true, legalComments: "none", loader: { ".png": "dataurl", ".svg": "dataurl", ".txt": "text" }, outdir: "out", write: false, logLevel: "warning" });
const get = (ext) => r.outputFiles.find((f) => f.path.endsWith(ext)).text;
const js = get(".js").replaceAll("</script", "<\\/script");
const page = (viewport, head = "", foot = "") => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, ${viewport}">
<title>TrailPlanner</title>
<meta name="description" content="Planification de randonnée : itinéraires, points d'eau, bivouacs, refuges et cartes de secteur.">
${head}<style>${get(".css")}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${js}</script>
${foot}</body>
</html>
`;
writeFileSync("../index.html", page("viewport-fit=cover", `<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/192.png">
<link rel="apple-touch-icon" href="icons/180.png">
<meta name="theme-color" content="#F2F4F3">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="TrailPlanner">
`, `<script>if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});</script>
`));
const app = page("maximum-scale=1, viewport-fit=cover");
writeFileSync("../ios/TrailPlanner/TrailPlanner/index.html", app);
writeFileSync("../mobile/assets/carte.html", app);
