# CLAUDE.md — Scan escalade

Instructions pour Claude Code sur ce dépôt. Répondre et commenter en **français**.

## Le projet

Application web (une seule page, sans build) qui relève en **réalité augmentée** les pans d'un mur de salle d'escalade depuis un téléphone Android, puis exporte un modèle 3D léger pour le topo **Oblyk** (oblyk.org) et un CSV pour **Fusion 360**.

- Publiée sur GitHub Pages : https://closter.github.io/scan-escalade/ (branche `main`, racine).
- Appareils de test : Samsung Galaxy A36 et Galaxy Tab S7+ (Chrome Android, ARCore, carte de profondeur disponible).
- Le développeur teste sur téléphone : la partie RA **ne peut pas** être testée en headless.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Écran d'accueil (aperçu 3D, exports, options) + overlay RA (`#overlay`, racine du dom-overlay WebXR). Import map three.js. |
| `app.js` | Toute la logique (module ES) : modèle de données, triangulation, exports, aperçu, session WebXR. |
| `style.css` | Styles (accueil + overlay RA). |
| `photos.html`, `photos.js`, `photos.css` | **Relevé par photos** : on pointe les mêmes coins sur deux photos, calcul 3D, enregistrement dans le relevé de l'appli (`scan-escalade-v1`). Projet de pointage dans `localStorage` `scan-escalade-photos-v1` (les images ne sont pas stockées : à recharger). |
| `geo.js` | Géométrie à deux vues sans dépendance (navigateur + Node) : matrice essentielle (8 points, conditionnement de Hartley), décomposition, triangulation, affinage Levenberg-Marquardt (focale comprise si pas d'EXIF), repère salle (`toRoomFrame`). |
| `tests/geo.test.mjs` | Test Node de `geo.js` sur un mur synthétique (focale connue et estimée). |
| `tests/photos_e2e.py` | Test Playwright de `photos.html` avec deux vraies photos (pointage simulé, calcul, enregistrement). |
| `tests/smoke.py` | Test de fumée Playwright hors RA (erreurs JS, aimantation, découpe d'arête, exports). |
| `docs/ROADMAP.md` | Idées et pistes suivantes. |

Dépendances chargées par CDN (pas de bundler) : three.js **0.170.0** (jsdelivr, import map) et JSZip **3.10.1** (cdnjs). `package.json` ne sert qu'aux tests.

## Modèle de données

```js
data = { points: [[x,y,z], ...], pans: [[i,j,k,...], ...] }  // localStorage 'scan-escalade-v1'
```

- Coordonnées en **mètres**, dans le **repère de la salle**, **Y vertical** : X le long du mur (de la marque d'origine vers la 2e marque au sol), Y la hauteur depuis le sol, Z perpendiculaire (main droite).
- Ce repère est défini à chaque session RA par deux marques au sol (`repere.O`, `repere.A`). Le groupe three `room` porte la matrice repère → espace RA ; `toRoom()` / `toXR()` convertissent.
- Un pan est une liste ordonnée d'indices de points (polygone fermé, supposé à peu près plan). Les points sont partagés entre pans.

## Mesure du point visé (`xrFrame`)

Le point visé est toujours au **centre de l'écran**. Sources, par ordre :
1. 2e marque du repère : intersection du rayon avec le plan du sol (toujours disponible).
2. Hit-test ARCore (`entityTypes` `plane`+`point`, avec repli).
3. Carte de profondeur CPU (médiane de 5 échantillons au centre) si l'option est cochée.
4. « Plan estimé » : prolongement de la dernière surface de hit-test (affiché en orange).

Puis lissage (moyenne des dernières mesures proches) et **aimantation** (`findSnap`) : coin existant à moins de `SNAP_POINT` (12 cm), sinon projection sur une arête existante à moins de `SNAP_EDGE` (10 cm). Un point posé sur une arête est inséré dans tous les pans qui la partagent (`splitEdge`) pour garder un maillage raccordé.

## Relevé par photos (`photos.html`)

- Photo A : chaque toucher crée un point (P1, P2…). Photo B : les points manquants sont proposés dans le même ordre ; l'encadré jaune (`#loupe`) montre le point sélectionné sur l'autre photo. Glisser un point sélectionné ou les flèches pour l'ajuster.
- Au moins 8 points communs (idéalement 15-30, répartis, pas tous dans un même plan). Focale lue dans l'EXIF (`FocalLengthIn35mmFormat`, via exifr depuis jsdelivr), sinon estimée.
- « au sol » sur ≥ 3 points → verticale ; une distance mesurée entre deux points → échelle. Origine : 1er point au sol (sinon le plus bas).
- Les points dont l'erreur de reprojection dépasse 3× la tolérance sont signalés (mal pointés ou mal appariés).
- Validé sur les photos réelles de la salle : rapports de distances à ±4 % d'une reconstruction COLMAP avec seulement 9 points.

## Exports

- **OBJ** zippé (`.obj.zip`, format attendu par Oblyk) : mètres, **Y vertical**, triangles, faces recto-verso (chaque triangle en double, ordre inversé), un groupe `g pan_N` par pan.
- **CSV** pour Fusion 360 (**Z vertical**) : conversion `(x, y, z)_Yup → (x, -z, y)_Zup`. Lignes `P;nom;x;y;z` puis `F;pan_N;P1,P2,...`.
- **JSON** : sauvegarde brute de `data` (import possible).

## Pièges connus (ne pas les réintroduire)

- **Ordre de la boucle d'animation** : `renderer.setAnimationLoop(onXRFrame)` doit être appelé **avant** `renderer.xr.setSession()`. Sinon three.js relance aussi la boucle `requestAnimationFrame` du navigateur et `onXRFrame` est appelé une image sur deux **sans `frame`** : la visée est effacée en permanence (bug « suivi aucun » des versions 3 à 5). `onXRFrame` ignore aussi tout appel sans `frame`.
- **Profondeur en mode CPU** : three.js 0.170 appelle `glBinding.getDepthInformation()` dès que `depth-sensing` figure dans `session.enabledFeatures`, ce qui plante (glBinding nul) et fige la boucle. On masque la fonctionnalité via `Object.defineProperty(session, 'enabledFeatures', …)` et on lit la profondeur nous-mêmes avec `frame.getDepthInformation(view)`.
- **Demande de session** : toujours demandée avec `depth-sensing` en optionnel (la demande sans profondeur figeait l'écran d'accueil sur l'A36). La case « carte de profondeur » ne fait que décider si la profondeur sert à la mesure.
- **Cache GitHub Pages** (10 min) : à chaque version, incrémenter `?v=N` partout (`index.html`, `photos.html`, import de `geo.js` dans `photos.js`, liens entre pages), le libellé « (version N) » de l'accueil, et le préfixe `vN` de la ligne de diagnostic dans `app.js`. Sans ça, le téléphone garde l'ancienne version et les tests sont faussés.
- Les boutons de l'overlay doivent rester sous `#bar`, qui bloque `beforexrselect` (sinon un appui sur un bouton pose aussi un point).
- `localStorage` : toujours dans un `try/catch`.

## Tester

```bash
npm install                       # three + jszip pour servir les CDN en local
pip install playwright && playwright install chromium
python3 tests/smoke.py            # doit afficher OK
node tests/geo.test.mjs           # géométrie à deux vues
python3 tests/photos_e2e.py photoA.jpg photoB.jpg   # page photos (voir les coordonnées pointées dans le script)
```

Le test redirige les URL CDN vers `node_modules` et sert le dépôt sous `https://app.test/`. `?test` dans l'URL expose `window.__test` (fonctions internes) pour les tests. Toute modification de la logique hors RA (aimantation, triangulation, exports) doit garder ce test vert ; ajouter un cas quand on ajoute une règle.

La RA se teste uniquement sur le téléphone : décrire au développeur ce qu'il doit vérifier, et s'appuyer sur la ligne de diagnostic de l'overlay (`vN · suivi ok 98% · hits … · prof. … · img …`).

## Publier

Commit puis push sur `main` : GitHub Pages redéploie en 1 à 2 minutes (workflow `pages-build-deployment`). Messages de commit en français, à l'impératif ou descriptifs.
