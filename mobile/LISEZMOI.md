# TrailPlanner avec Expo

Deux façons de l'utiliser sur iPhone. Aucune ne demande de Mac ni de compte Apple payant.

| | Expo Go | Application installée |
|---|---|---|
| Pour | essayer, voir vos modifications en direct | partir en randonnée |
| Sans ordinateur | non | oui |
| GPS écran éteint | non, l'écran reste allumé | oui |
| À renouveler | non | tous les 7 jours (compte Apple gratuit) |

## Expo Go

Depuis septembre 2026, Expo Go n'ouvre un projet sur iPhone que s'il est connecté au même compte Expo que celui qui publie. Il faut donc un compte gratuit sur expo.dev, et le QR code dépend de ce compte.

### QR code permanent, sans ordinateur allumé

1. Créez un compte sur [expo.dev](https://expo.dev/signup), puis une clé dans [Access tokens](https://expo.dev/settings/access-tokens).
2. Collez-la dans ce dépôt : [Settings, Secrets and variables, Actions, New repository secret](https://github.com/Yann-ito/TrailPlanner/settings/secrets/actions/new). Nom : `EXPO_TOKEN`. Ne la mettez nulle part ailleurs.
3. Onglet Actions, « [QR code pour Expo Go](https://github.com/Yann-ito/TrailPlanner/actions/workflows/expo-go.yml) », Run workflow.
4. Ouvrez l'essai terminé : le QR code est affiché sur sa page. Il reste valable, chaque modification du dépôt est publiée derrière le même code.
5. Sur l'iPhone, installez Expo Go, connectez-vous avec le même compte et scannez le code avec l'appareil photo. Ce projet utilise le SDK 58 : si Expo Go le dit incompatible, mettez-le à jour.

### Depuis votre ordinateur

Installez Node.js 22 (nodejs.org), téléchargez ce dépôt (Code, Download ZIP), puis dans un terminal ouvert dans le dossier `mobile` :

    npm install
    npx expo login
    npx expo start --tunnel

Le QR code s'affiche dans le terminal. Il ne marche que tant que cette fenêtre reste ouverte.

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
