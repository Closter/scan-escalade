# Feuille de route

## Fait

- v1 : prototype WebXR (repère au sol, pans, aperçu 3D, exports OBJ zip / CSV / JSON).
- v2 à v6 : fiabilisation de la mesure (bouton « Poser le point », profondeur CPU, sol calculé pour le 2e repère, plan estimé, lissage, diagnostic à l'écran, correction de la double boucle d'animation, anti-cache).
- v7 : aimantation sur coins (12 cm) et arêtes (10 cm) existants, avec découpe des arêtes des pans voisins.

- v8 : relevé par photos (pointage des coins sur deux photos, reconstruction 3D à deux vues dans le navigateur, focale EXIF ou estimée, verticale par points au sol, échelle par une cote).

## Pistes

- **Rendre les pans plans** : après fermeture, projeter les coins d'un pan sur son plan moyen (moindres carrés), en respectant les points partagés avec les pans voisins.
- **Aimantation au plan** : si la visée tombe sur un pan existant, la projeter sur son plan.
- **Édition** : sélectionner un point dans l'aperçu pour le déplacer, le supprimer ou fusionner deux points proches.
- **Réglage des rayons d'aimantation** depuis l'accueil (et mémorisation des options).
- **Plusieurs secteurs** : nommer les secteurs, un export OBJ par secteur ou par espace Oblyk.
- **Contrôle de cotes** : saisir une cote mesurée au mètre entre deux points pour corriger l'échelle.
- **Script Fusion 360** : lire le CSV et reconstruire les pans en surfaces (Utilitaires > Scripts et compléments).
- **Relevé photos à plus de 2 vues** : ajouter une 3e photo recalée sur les points déjà connus (PnP) pour couvrir tout le mur, et un ajustement global.
- **Détection automatique des arêtes** (contraste des pans) pour aimanter le pointage sur les coins réels.
- **Mode hors ligne** (service worker) pour les salles sans réseau.
