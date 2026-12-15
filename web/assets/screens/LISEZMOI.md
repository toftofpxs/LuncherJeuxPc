# Captures de l'application pour le site

Les démonstrations du site sont pour l'instant des **mises en scène HTML/CSS** fidèles à
l'application (libellés, sections et onglets repris du code du Hub), avec des jeux fictifs.
Pour les remplacer par de vraies captures, déposez ici :

| Fichier                     | Section du site                  | Contenu attendu                                      |
| --------------------------- | -------------------------------- | ---------------------------------------------------- |
| `bibliotheque.webp`         | 03 · `#bibliotheque`             | Bibliothèque avec les filtres par plateforme         |
| `accueil.webp`              | 04 · `#accueil-hub`              | Accueil avec un jeu sélectionné (fond plein écran)   |
| `experience.webp`           | 05 · `#experience`               | Performances ou rapport de session d'un jeu          |
| `overlay.webp`              | 06 · `#overlay`                  | Quick Menu ouvert par-dessus un jeu                  |
| `personnalisation.webp`     | 07 · `#personnalisation`         | Paramètres › Apparence (thèmes)                      |
| `social.webp` (facultatif)  | 09 · `#social`                   | Groupe ou conversation                               |

Format conseillé : WebP, 1600 × 1000 px environ, qualité 80, moins de 200 Ko.

**Droits** : aucune jaquette, aucun logo ni aucun visuel de jeu commercial ne doit être visible.
Utilisez une bibliothèque de test (jeux ajoutés à la main avec des visuels neutres) ou floutez les visuels.

Dans `index.html`, chaque démonstration est précédée d'un commentaire `<!-- Capture prévue : … -->`.
Le plus simple est de garder la composition et de remplacer le contenu de la fenêtre par l'image,
par exemple pour la bibliothèque, à la place de `<ul class="libdemo__grid">…</ul>` (et des filtres) :

```html
<img src="assets/screens/bibliotheque.webp" alt="Bibliothèque de Gaming Hub : jeux filtrés par plateforme"
     width="1600" height="1000" loading="lazy" decoding="async" style="width:100%;height:auto;border-radius:.8rem">
```

puis adaptez la légende `<figcaption>`.
