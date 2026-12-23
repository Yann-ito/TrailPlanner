# TrailPlanner avec Expo

Deux façons de l'utiliser sur iPhone. Aucune ne demande de Mac ni de compte Apple payant.

| | Expo Go | Application installée |
|---|---|---|
| Pour | essayer, voir vos modifications en direct | partir en randonnée |
| Sans ordinateur | non | oui |
| GPS écran éteint | non, l'écran reste allumé | oui |
| À renouveler | non | tous les 7 jours (compte Apple gratuit) |

## Essayer avec Expo Go

1. Sur l'iPhone, installez Expo Go depuis l'App Store. Ce projet utilise le SDK 58 : Expo Go doit être à jour.
2. Sur l'ordinateur, installez Node.js 22 (nodejs.org) et téléchargez ce dépôt (Code, Download ZIP).
3. Dans un terminal, ouvert dans le dossier `mobile` :

       npm install
       npx expo start

4. L'iPhone et l'ordinateur sur le même Wi-Fi, scannez le QR code avec l'appareil photo. Si rien ne s'ouvre, lancez `npx expo start --tunnel`.

## Installer l'application

1. Onglet Actions du dépôt, « Fabriquer l'application iPhone (Expo) », dernier essai avec une coche verte : téléchargez `TrailPlanner-Expo-ipa` et décompressez-le.
2. Sur un PC, installez `TrailPlanner-Expo.ipa` avec Sideloadly et votre identifiant Apple.
3. Sur l'iPhone : approuvez votre compte (Réglages, Général, VPN et gestion de l'appareil) et activez le mode développeur (Réglages, Confidentialité et sécurité).

Avant une vraie randonnée, enregistrez une sortie de dix minutes écran éteint et contrôlez le tracé.

## Contenu

| Fichier | Rôle |
|---|---|
| `src/App.js` | Affiche la carte et relie ses demandes à l'iPhone : partage, vibrations, liens, GPX reçus |
| `src/location.js` | GPS et boussole, y compris écran éteint |
| `src/outingLog.js` | Journal de la sortie, écrit point par point |
| `src/vault.js` | Copie de sauvegarde des lieux et des tracés |
| `assets/carte.html` | La carte et toute l'interface, fabriquées par `web` (`npm run build`) |
| `app.json` | Nom, icône, autorisations |
