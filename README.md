# TrailPlanner

Carte de randonnée : itinéraires modifiables à la main, difficulté des chemins, GPS et enregistrement de sorties, cartes hors ligne, relief 3D et impression à l'échelle.

**Site : https://yann-ito.github.io/TrailPlanner/**

## Sur téléphone
Ouvrez le site, puis « Partager » et « Sur l'écran d'accueil » (iPhone) ou « Installer l'application » (Android). Téléchargez votre région dans l'onglet Cartes avant de partir : tout s'ouvre ensuite sans réseau.

Dans un navigateur, le GPS s'arrête quand l'écran s'éteint. L'application iPhone continue d'enregistrer ; voir [ses instructions](mobile/LISEZMOI.md). Elle est compilée par l'onglet Actions.

## Dossiers
- `index.html`, `sw.js`, `manifest.webmanifest`, `icons` : le site publié
- `web` : le code source (React, MapLibre). `cd web && npm install && npm run build` régénère le site et la page de l'application
- `mobile` : l'application iPhone avec Expo
- `ios` : la même application en Swift, pour Xcode

## Sources
Données © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL). Tuiles [OpenFreeMap](https://openfreemap.org) et [OpenMapTiles](https://openmaptiles.org). Couleurs et symboles adaptés d'[Organic Maps](https://github.com/organicmaps/organicmaps) (Apache 2.0). Recherche Photon, itinéraires de secours BRouter, compléments Overpass.

La difficulté des chemins dépend de ce qui est renseigné dans OpenStreetMap. Ne vous fiez pas à la seule application en montagne.
