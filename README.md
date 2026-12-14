<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="128" alt="Gaming Hub" />
</p>

<h1 align="center">Gaming Hub</h1>

<p align="center">
  Tous vos jeux PC réunis dans une interface façon console, pilotable à la manette.
</p>

<p align="center">
  <a href="https://github.com/toftofpxs/LuncherJeuxPc/releases/latest/download/GamingHub-Setup.exe"><b>⬇ Télécharger Gaming Hub pour Windows (.exe)</b></a>
  <br />
  <sub><a href="https://github.com/toftofpxs/LuncherJeuxPc/releases/latest">Toutes les versions et les nouveautés</a></sub>
</p>

---

## Installation

1. Téléchargez **GamingHub-Setup.exe** avec le lien ci-dessus.
2. Lancez-le. Windows SmartScreen peut afficher « Windows a protégé votre ordinateur » : l’installeur n’est pas signé par un éditeur reconnu. Cliquez sur **Informations complémentaires**, puis sur **Exécuter quand même**.
3. Le Hub s’ouvre et retrouve vos jeux installés.

**Mises à jour :** inutile de retélécharger. À chaque nouvelle version, le Hub propose lui-même de se mettre à jour au démarrage. Vos jeux, réglages et clips sont conservés.

## Ce que fait le Hub

- **Bibliothèque unique** : Steam, Epic Games, Xbox / Microsoft Store, Ubisoft Connect, EA app, Rockstar, ainsi que les jeux repérés par NVIDIA App ou AMD Software (Riot, jeux autonomes…). Vous pouvez aussi ajouter un jeu à la main.
- **Interface console** : navigation au clavier ou à la manette (Xbox, DualSense, DualShock 4), fonds et couleurs qui suivent le jeu sélectionné, thèmes et presets.
- **Temps de jeu et succès** : heures de Steam et d’AMD Software, mesure par le Hub pour les autres jeux, succès Steam.
- **Performances** : FPS, 1 % low, saccades, charge et températures du processeur et de la carte graphique (AMD et NVIDIA), avec un rapport après chaque partie.
- **Instant Replay** : enregistrement des dernières minutes de jeu en un raccourci.
- **Quick Menu** : touche PS / Xbox en jeu pour le volume, la musique, les téléchargements et l’alimentation.
- **Store, mises à jour des jeux, mods**.

Configuration requise : Windows 10 ou 11, 64 bits.

## Développement

Prérequis : [Node.js](https://nodejs.org) 22 et [Rust](https://rustup.rs).

```bash
npm install
npm run app:dev     # application desktop en développement
npm run dev         # interface seule dans le navigateur (mode démo)
npm run app:build   # installeur local (src-tauri/target/release/bundle/nsis)
```

### Publier une version

1. Augmentez la version dans `package.json`, `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`.
2. Poussez sur `main`.

Le workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) compile alors l’installeur et publie la release. Les Hubs installés la proposent ensuite en mise à jour. Un push qui ne change pas la version ne publie rien.

Pour signer les mises à jour, le dépôt a besoin du secret `TAURI_SIGNING_PRIVATE_KEY` (Settings › Secrets and variables › Actions). Il contient la clé privée dont la clé publique figure dans `tauri.conf.json` (`plugins.updater.pubkey`). Ne publiez jamais cette clé privée.

## Site de présentation

Le site public est dans [`web/`](web/) : HTML, CSS et JS sans framework ni étape de build. Il est publié tel quel sur GitHub Pages par [`.github/workflows/pages.yml`](.github/workflows/pages.yml) à chaque push sur `main` qui touche `web/`. Modifier le site ne change pas la version de l'application.

- `web/index.html` : contenu de la page (textes en français, une section par ancre).
- `web/assets/css/site.css`, `web/assets/js/site.js` : styles et comportements (version de la dernière release lue sur l'API GitHub, avec repli « Dernière version »).
- `web/assets/covers/` : jaquettes **fictives** du mur d'accueil. N'y mettez jamais de visuel de jeu réel.
- `web/assets/screens/` : captures de l'application à fournir, voir [`LISEZMOI.md`](web/assets/screens/LISEZMOI.md).
- `web/assets/og/og-image.png` : image de partage (1200 × 630).
- `web/auth/` et `web/logo.png` : pages des liens de compte et logo des e-mails, à ne pas déplacer.

Pour le voir en local : `npx serve web`, puis ouvrez l'adresse indiquée.
