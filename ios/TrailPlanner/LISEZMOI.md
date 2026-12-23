# TrailPlanner pour iPhone

Il faut un iPhone sous iOS 17 ou plus et un compte Apple gratuit.

## Installer sans Mac (GitHub et un PC)

1. Créez un compte sur github.com, puis un dépôt vide.
2. Dans le dépôt : Add file, Create new file. Nommez-le `.github/workflows/ipa.yml` et collez-y le contenu du fichier `ipa.yml`. Validez (Commit changes).
3. Add file, Upload files : déposez `TrailPlanner.xcodeproj`, `TrailPlanner` et `Config`. Validez.
4. Onglet Actions : attendez la coche verte du dernier essai, ouvrez-le et téléchargez `TrailPlanner-ipa`. Décompressez pour obtenir `TrailPlanner.ipa`. Un premier essai en rouge, avant l'étape 3, est normal.
5. Sur le PC, installez Sideloadly (sideloadly.io), branchez l'iPhone, glissez-y le fichier `.ipa` et lancez l'installation avec votre identifiant Apple.
6. Sur l'iPhone : approuvez votre compte (Réglages, Général, VPN et gestion de l'appareil) et activez le mode développeur (Réglages, Confidentialité et sécurité).

À refaire (étape 5 seulement) tous les 7 jours, sans supprimer l'application : vos données restent.

## Installer avec un Mac (Xcode 16 ou plus récent)

1. Ouvrez `TrailPlanner.xcodeproj`.
2. Dans Xcode, Settings, Accounts : ajoutez votre identifiant Apple.
3. Cliquez sur le projet TrailPlanner, onglet Signing & Capabilities, et choisissez votre « Personal Team ».
   Si l'identifiant `com.bob.trailplanner` est refusé, changez-le (par exemple `com.votrenom.trailplanner`), puis gardez toujours le même.
4. Branchez l'iPhone, choisissez-le en haut de la fenêtre, puis cliquez sur ▶.
5. Au premier lancement, sur l'iPhone : activez le mode développeur (Réglages, Confidentialité et sécurité), puis approuvez votre compte (Réglages, Général, VPN et gestion de l'appareil).

Avec un compte gratuit, l'application s'ouvre pendant 7 jours. Relancez ▶ pour la prolonger : vos tracés et vos cartes restent.

## Avant de partir

- Onglet Cartes : téléchargez votre région en Wi-Fi.
- Coupez le réseau et vérifiez que la carte s'affiche encore.
- Onglet Sortie : touchez Démarrer, éteignez l'écran, marchez quelques minutes et contrôlez le tracé.

## Contenu

| Fichier | Rôle |
|---|---|
| `TrailPlannerApp.swift`, `RootView.swift` | Démarrage, écran de chargement |
| `MapEngine.swift` | Lien entre la carte et l'iPhone : partage, vibrations, liens, fichiers GPX reçus |
| `LocationService.swift` | GPS et boussole, y compris écran éteint |
| `OutingLog.swift` | Journal de la sortie en cours, écrit point par point |
| `Vault.swift` | Copie de sauvegarde des lieux et des tracés |
| `index.html` | La carte et toute l'interface, la même que `TrailPlanner.html` |

Pour mettre la carte à jour, remplacez `TrailPlanner/index.html`. Pour voir ses messages d'erreur, lancez en configuration Debug et ouvrez Safari, Développement, votre iPhone.
