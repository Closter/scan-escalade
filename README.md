# Scan escalade

Application web de relevé des pans d'un mur d'escalade en réalité augmentée (WebXR), avec export pour [Oblyk](https://oblyk.org) (OBJ zippé) et Fusion 360 (CSV).

**Utilisation :** ouvrir la page GitHub Pages dans Chrome sur un téléphone Android compatible ARCore.

1. Poser le repère : origine au sol, puis un 2e point au sol le long du mur.
2. Toucher les coins de chaque pan, puis « Fermer le pan ».
3. Sur l'écran d'accueil : vérifier l'aperçu 3D, puis exporter.

Coordonnées en mètres. OBJ : Y vertical (format attendu par Oblyk). CSV : Z vertical (Fusion 360), lignes `P;nom;x;y;z` pour les points et `F;pan;P1,P2,...` pour les pans.
