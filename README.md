# Scan escalade

Application web de relevé des pans d'un mur d'escalade en réalité augmentée (WebXR), avec export pour [Oblyk](https://oblyk.org) (OBJ zippé) et Fusion 360 (CSV).

**Utilisation :** ouvrir la page GitHub Pages dans Chrome sur un téléphone Android compatible ARCore.

**Relevé par photos** (`photos.html`, plus précis) : charger deux photos du même secteur prises de deux endroits, pointer les mêmes coins de pans sur les deux, indiquer les points au sol et une cote, puis calculer. Le modèle remplace le relevé de l'appli et s'exporte de la même façon.

1. Poser le repère : origine au sol, puis un 2e point au sol le long du mur.
2. Viser les coins de chaque pan avec le cercle central et appuyer sur « Poser le point », puis « Fermer le pan ». Les points s'aimantent sur les coins (12 cm) et arêtes (10 cm) déjà relevés.
3. Sur l'écran d'accueil : vérifier l'aperçu 3D, puis exporter.

Coordonnées en mètres. OBJ : Y vertical (format attendu par Oblyk). CSV : Z vertical (Fusion 360), lignes `P;nom;x;y;z` pour les points et `F;pan;P1,P2,...` pour les pans.

## Développement

Pas de build : `index.html`, `app.js`, `style.css` sont publiés tels quels sur GitHub Pages. Voir [CLAUDE.md](CLAUDE.md) pour l'architecture, les pièges connus et les tests, et [docs/ROADMAP.md](docs/ROADMAP.md) pour la suite.

```bash
npm install && python3 tests/smoke.py
```
