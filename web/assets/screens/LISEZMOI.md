# Captures de l'application pour le site

Les fenêtres de la section Fonctionnalités affichent pour l'instant des **aperçus illustratifs**
(HTML/CSS avec des jeux fictifs). Pour les remplacer par de vraies captures, déposez ici :

| Fichier                     | Contenu attendu                                      |
| --------------------------- | ---------------------------------------------------- |
| `bibliotheque.webp`         | Bibliothèque avec les filtres par plateforme         |
| `accueil.webp`              | Accueil avec un jeu sélectionné (fond plein écran)   |
| `experience.webp`           | Performances ou Statistiques d'un jeu                |
| `overlay.webp`              | Quick Menu ouvert par-dessus un jeu                  |
| `personnalisation.webp`     | Paramètres › Apparence (thèmes)                      |
| `social.webp` (facultatif)  | Page Amis ou conversation                            |

Format conseillé : WebP, 1600 × 1000 px environ, qualité 80, moins de 200 Ko.

**Droits** : aucune jaquette, aucun logo ni aucun visuel de jeu commercial ne doit être visible.
Utilisez une bibliothèque de test (jeux ajoutés à la main avec des visuels neutres) ou floutez les visuels.

Dans `web/index.html`, chaque fenêtre porte un commentaire `<!-- Capture prévue : … -->`.
Remplacez le bloc `<div class="mock-…">…</div>` qui le suit par :

```html
<img src="assets/screens/bibliotheque.webp" alt="Bibliothèque de Gaming Hub : jeux filtrés par plateforme"
     width="1600" height="1000" loading="lazy" decoding="async">
```

et adaptez la légende `<figcaption>`.
