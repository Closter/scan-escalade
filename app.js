import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* ------------------------------------------------------------------
 * Modèle de données
 * Les points sont stockés dans le REPÈRE DE LA SALLE (mètres, Y vers le haut) :
 *   X = le long du mur (de l'origine vers le 2e repère au sol)
 *   Y = hauteur depuis le sol
 *   Z = perpendiculaire au mur (règle de la main droite)
 * Ainsi, d'une session RA à l'autre, il suffit de reposer le repère
 * sur les mêmes marques au sol pour retrouver les mêmes coordonnées.
 * ------------------------------------------------------------------ */
const STORAGE_KEY = 'scan-escalade-v1';
// Aimantation : évite les petits décalages entre pans voisins
const SNAP_POINT = 0.12; // m : réutilise un coin existant si on vise à moins de 12 cm
const SNAP_EDGE = 0.10;  // m : sinon, pose le point SUR une arête existante si on vise à moins de 10 cm

let data = load();          // { points: [[x,y,z],...], pans: [[i,j,k,...],...] }
let currentPan = [];        // indices des points du pan en cours

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (d && Array.isArray(d.points) && Array.isArray(d.pans)) return d;
  } catch (e) { /* stockage indisponible ou vide */ }
  return { points: [], pans: [] };
}
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
}

/* ---------------- Géométrie ---------------- */

// Triangule un polygone 3D (supposé à peu près plan) : projection sur son plan moyen.
function triangulatePan(indices) {
  const pts = indices.map(i => new THREE.Vector3(...data.points[i]));
  if (pts.length < 3) return [];
  if (pts.length === 3) return [[0, 1, 2]];
  // Normale de Newell
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  }
  n.normalize();
  const u = new THREE.Vector3().subVectors(pts[1], pts[0]);
  u.sub(n.clone().multiplyScalar(u.dot(n))).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const flat = pts.map(p => new THREE.Vector2(p.dot(u), p.dot(v)));
  try {
    return THREE.ShapeUtils.triangulateShape(flat, []);
  } catch (e) {
    // repli : éventail
    const t = [];
    for (let i = 1; i < pts.length - 1; i++) t.push([0, i, i + 1]);
    return t;
  }
}

// Construit le contenu 3D (points, arêtes, faces) dans un groupe
function buildContent(group, { pointSize = 0.025 } = {}) {
  group.traverse(o => { if (o !== group) { o.geometry?.dispose(); o.material?.dispose(); } });
  group.clear();
  const sphere = new THREE.SphereGeometry(pointSize, 12, 8);
  const ptMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const curMat = new THREE.MeshBasicMaterial({ color: 0xffd400 });
  data.points.forEach((p, i) => {
    const m = new THREE.Mesh(sphere, currentPan.includes(i) ? curMat : ptMat);
    m.position.set(...p);
    group.add(m);
  });

  const palette = [0xff6b35, 0x4ecdc4, 0x9b5de5, 0xf15bb5, 0x00bbf9, 0x00f5d4, 0xfee440];
  data.pans.forEach((pan, k) => {
    const tris = triangulatePan(pan);
    const pos = [];
    tris.forEach(t => t.forEach(j => pos.push(...data.points[pan[j]])));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      color: palette[k % palette.length], transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false,
    }));
    group.add(mesh);
    const loop = pan.map(i => new THREE.Vector3(...data.points[i]));
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loop),
      new THREE.LineBasicMaterial({ color: 0xffffff })));
  });

  if (currentPan.length > 1) {
    const line = currentPan.map(i => new THREE.Vector3(...data.points[i]));
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line),
      new THREE.LineBasicMaterial({ color: 0xffd400 })));
  }
}

/* ---------------- Exports ---------------- */

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const f = x => x.toFixed(4);

// OBJ en mètres, Y vers le haut (convention OBJ / three.js), faces recto-verso
function buildOBJ() {
  let s = '# Scan escalade - unites : metres, Y vertical\n';
  data.points.forEach(p => { s += `v ${f(p[0])} ${f(p[1])} ${f(p[2])}\n`; });
  data.pans.forEach((pan, k) => {
    s += `g pan_${k + 1}\n`;
    triangulatePan(pan).forEach(t => {
      const [a, b, c] = t.map(j => pan[j] + 1);
      s += `f ${a} ${b} ${c}\nf ${a} ${c} ${b}\n`;
    });
  });
  return s;
}

// CSV pour Fusion 360 (Z vertical) : (x, y, z)_Yup -> (x, -z, y)_Zup
function buildCSV() {
  let s = 'type;nom;x;y;z\n';
  data.points.forEach((p, i) => { s += `P;P${i + 1};${f(p[0])};${f(-p[2])};${f(p[1])}\n`; });
  data.pans.forEach((pan, k) => { s += `F;pan_${k + 1};${pan.map(i => 'P' + (i + 1)).join(',')}\n`; });
  return s;
}

async function exportOBJ() {
  if (!data.pans.length) return alert('Aucun pan fermé à exporter.');
  const obj = buildOBJ();
  const name = `mur_${stamp()}`;
  if (window.JSZip) {
    const zip = new JSZip();
    zip.file(`${name}.obj`, obj);
    download(await zip.generateAsync({ type: 'blob' }), `${name}.obj.zip`);
  } else {
    download(new Blob([obj], { type: 'text/plain' }), `${name}.obj`);
  }
}

/* ---------------- Écran d'accueil + aperçu 3D ---------------- */

const $ = id => document.getElementById(id);
const previewEl = $('preview');
const pvRenderer = new THREE.WebGLRenderer({ antialias: true });
pvRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
previewEl.appendChild(pvRenderer.domElement);
const pvScene = new THREE.Scene();
pvScene.background = new THREE.Color(0x0b0d10);
const pvCam = new THREE.PerspectiveCamera(50, 1, 0.01, 200);
const pvControls = new OrbitControls(pvCam, pvRenderer.domElement);
const pvGroup = new THREE.Group();
pvScene.add(pvGroup, new THREE.GridHelper(20, 20, 0x444444, 0x222222), new THREE.AxesHelper(0.5));

function refreshHome() {
  buildContent(pvGroup, { pointSize: 0.03 });
  $('stats').textContent = data.points.length
    ? `${data.points.length} point(s), ${data.pans.length} pan(s) fermé(s).`
    : 'Aucun point.';
  // Cadrage
  const box = new THREE.Box3().setFromObject(pvGroup);
  if (!box.isEmpty()) {
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 2;
    pvControls.target.copy(c);
    pvCam.position.set(c.x + size * 0.3, c.y + size * 0.4, c.z + size * 1.1);
  } else {
    pvControls.target.set(0, 1, 0);
    pvCam.position.set(2, 2.5, 5);
  }
  pvControls.update();
}
function resizePreview() {
  const w = previewEl.clientWidth, h = previewEl.clientHeight;
  pvRenderer.setSize(w, h);
  pvCam.aspect = w / h;
  pvCam.updateProjectionMatrix();
}
addEventListener('resize', resizePreview);
resizePreview();
refreshHome();
const pvLoop = () => { pvControls.update(); pvRenderer.render(pvScene, pvCam); };
pvRenderer.setAnimationLoop(pvLoop);

$('btn-obj').onclick = exportOBJ;
$('btn-csv').onclick = () => data.points.length
  ? download(new Blob([buildCSV()], { type: 'text/csv' }), `mur_${stamp()}.csv`)
  : alert('Aucun point à exporter.');
$('btn-json').onclick = () => download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `scan_${stamp()}.json`);
$('in-json').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.points) || !Array.isArray(d.pans)) throw new Error('format');
    data = d; currentPan = []; save(); refreshHome();
  } catch (err) { alert('Fichier JSON invalide.'); }
  e.target.value = '';
};
$('btn-clear').onclick = () => {
  if (!confirm('Effacer tous les points et pans ?')) return;
  data = { points: [], pans: [] }; currentPan = []; save(); refreshHome();
};

/* ---------------- Session RA (WebXR) ---------------- */
/*
 * Le point visé est TOUJOURS au centre de l'écran (cercle). Pour le trouver,
 * trois sources sont essayées dans l'ordre :
 *   1. carte de profondeur (WebXR depth-sensing) : marche sur n'importe quelle surface, dévers compris ;
 *   2. hit-test ARCore sur les plans détectés (sol, murs verticaux) ;
 *   3. plan estimé : prolongement de la dernière surface touchée (ou le sol, pour le 2e repère).
 * Un point se pose avec le gros bouton « Poser » (ou en touchant l'écran).
 */

const btnAR = $('btn-ar');
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-ar').then(ok => {
    if (ok) { btnAR.disabled = false; btnAR.textContent = 'Démarrer le relevé en RA'; }
    else { btnAR.textContent = 'RA non disponible'; $('ar-msg').textContent = 'Ouvrez cette page dans Chrome sur un téléphone Android compatible ARCore.'; }
  }).catch(() => { btnAR.textContent = 'RA non disponible'; });
} else {
  btnAR.textContent = 'RA non disponible';
  $('ar-msg').textContent = 'WebXR absent : utilisez Chrome sur Android (page servie en HTTPS).';
}

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 50);
const room = new THREE.Group();          // repère de la salle -> placé dans l'espace RA
room.matrixAutoUpdate = false;
room.visible = false;
scene.add(room);
const content = new THREE.Group();
room.add(content);

// Viseur posé sur la surface (disque orienté selon la normale)
const reticle = new THREE.Mesh(
  new THREE.RingGeometry(0.025, 0.04, 32),
  new THREE.MeshBasicMaterial({ color: 0x00ff88, side: THREE.DoubleSide, depthTest: false })
);
reticle.visible = false;
reticle.renderOrder = 10;
scene.add(reticle);

const markerGeo = new THREE.ConeGeometry(0.03, 0.08, 16).translate(0, 0.04, 0);
const markers = new THREE.Group();
scene.add(markers);
const previewLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
  new THREE.LineDashedMaterial({ color: 0xffd400, dashSize: 0.03, gapSize: 0.02, depthTest: false }));
previewLine.visible = false;
previewLine.renderOrder = 9;
scene.add(previewLine);
function setPreview(a, b) {
  const pos = previewLine.geometry.attributes.position;
  pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x, b.y, b.z);
  pos.needsUpdate = true;
  previewLine.geometry.computeBoundingSphere();
  previewLine.computeLineDistances();
  previewLine.visible = true;
}

let session = null, hitSource = null, depthOK = false;
const diag = { hitTypes: '-', tracking: '-', hits: 0, depth: '-', frames: 0 };
let repere = null;          // { O: Vector3, A?: Vector3, done: bool }
let target = null;          // { p: Vector3, n: Vector3, src: 'depth'|'plane'|'estimé', t }
let lastSurface = null;     // { p, n } dernière surface fiable (pour l'estimation)
let snap = null;            // { type: 'point', idx } | { type: 'edge', a, b, p: [x,y,z] } (repère salle)
const recent = [];          // derniers points mesurés (lissage)

const statusEl = $('status'), distEl = $('dist'), srcEl = $('source'), btnPlace = $('ar-place');

function setStatus(msg) {
  if (msg) { statusEl.innerHTML = msg; return; }
  if (!repere || !repere.done) {
    statusEl.innerHTML = !repere
      ? '<b>Repère 1/2</b> : visez la marque d\'<b>origine</b> au sol puis « Poser ».'
      : '<b>Repère 2/2</b> : visez une marque au sol <b>plus loin le long du mur</b> (1 m ou plus) puis « Poser ».';
    $('ar-close').disabled = true; return;
  }
  $('ar-close').disabled = currentPan.length < 3;
  statusEl.innerHTML = currentPan.length
    ? `<b>Pan ${data.pans.length + 1}</b> : ${currentPan.length} coin(s). Visez le coin suivant puis « Poser ».`
    : `${data.pans.length} pan(s). Visez le <b>premier coin</b> d'un nouveau pan.`;
}

function applyRepere() {
  const { O, A } = repere;
  const ex = new THREE.Vector3(A.x - O.x, 0, A.z - O.z).normalize();
  const ey = new THREE.Vector3(0, 1, 0);
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  const m = new THREE.Matrix4().makeBasis(ex, ey, ez);
  m.setPosition(O);
  room.matrix.copy(m);
  room.updateMatrixWorld(true);
  room.visible = true;
  markers.clear();
  refreshAR();
}

function refreshAR() { buildContent(content); setStatus(); }
function toRoom(vXR) { return room.worldToLocal(vXR.clone()); }
function toXR(p) { return room.localToWorld(new THREE.Vector3(...p)); }

// Point lissé : moyenne des dernières mesures proches (réduit le tremblement)
function smoothedTarget() {
  if (!target) return null;
  const close = recent.filter(r => r.distanceTo(target.p) < 0.03);
  if (close.length < 3) return target.p.clone();
  const m = new THREE.Vector3();
  close.forEach(r => m.add(r));
  return m.divideScalar(close.length);
}

function placePoint() {
  if (!target) {
    flash('Aucune surface visée : balayez lentement la zone avec le téléphone.');
    return;
  }
  const P = smoothedTarget();
  navigator.vibrate?.(30);
  if (!repere) {
    repere = { O: P.clone(), done: false };
    const m = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: 0xff3355 }));
    m.position.copy(P); markers.add(m);
    setStatus(); return;
  }
  if (!repere.done) {
    if (P.clone().setY(0).distanceTo(repere.O.clone().setY(0)) < 0.3) {
      flash('Le 2<sup>e</sup> repère doit être à plus de 30 cm de l\'origine (1 m ou plus conseillé).'); return;
    }
    repere.A = P.clone(); repere.done = true;
    applyRepere(); return;
  }
  let idx;
  if (snap && snap.type === 'point') {
    idx = snap.idx;
  } else if (snap && snap.type === 'edge') {
    data.points.push(snap.p.slice());
    idx = data.points.length - 1;
    splitEdge(snap.a, snap.b, idx);
  } else {
    const p = toRoom(P);
    data.points.push([p.x, p.y, p.z]);
    idx = data.points.length - 1;
  }
  if (currentPan[currentPan.length - 1] === idx) return;
  if (currentPan.length >= 3 && idx === currentPan[0]) { closePan(); return; }
  currentPan.push(idx);
  save(); refreshAR();
}

// Insère le point idx au milieu de l'arête (a,b) dans tous les pans qui la contiennent :
// les pans voisins restent raccordés, sans trou ni décalage.
function splitEdge(a, b, idx) {
  for (const pan of [...data.pans, currentPan]) {
    for (let k = 0; k < pan.length; k++) {
      const i = pan[k], j = pan[(k + 1) % pan.length];
      if (pan === currentPan && k === pan.length - 1) break; // le pan en cours n'est pas fermé
      if ((i === a && j === b) || (i === b && j === a)) { pan.splice(k + 1, 0, idx); break; }
    }
  }
}

// Cherche l'aimantation pour une position visée (repère salle) : coin d'abord, puis arête
function findSnap(v) {
  let best = SNAP_POINT, res = null;
  data.points.forEach((p, i) => {
    const d = v.distanceTo(new THREE.Vector3(...p));
    if (d < best) { best = d; res = { type: 'point', idx: i }; }
  });
  if (res) return res;
  best = SNAP_EDGE;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), AB = new THREE.Vector3(), Q = new THREE.Vector3();
  const seen = new Set();
  const edges = [];
  for (const pan of data.pans) pan.forEach((i, k) => edges.push([i, pan[(k + 1) % pan.length]]));
  for (let k = 0; k < currentPan.length - 1; k++) edges.push([currentPan[k], currentPan[k + 1]]);
  for (const [a, b] of edges) {
    const key = a < b ? a + '-' + b : b + '-' + a;
    if (seen.has(key)) continue;
    seen.add(key);
    A.set(...data.points[a]); B.set(...data.points[b]);
    AB.subVectors(B, A);
    const len2 = AB.lengthSq();
    if (len2 < 1e-6) continue;
    const t = Q.subVectors(v, A).dot(AB) / len2;
    if (t < 0.02 || t > 0.98) continue;
    Q.copy(A).addScaledVector(AB, t);
    const d = Q.distanceTo(v);
    if (d < best) { best = d; res = { type: 'edge', a, b, p: [Q.x, Q.y, Q.z] }; }
  }
  return res;
}

let flashTimer = null;
function flash(msg) {
  setStatus(msg);
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => setStatus(), 2500);
}

function closePan() {
  if (currentPan.length < 3) return;
  data.pans.push(currentPan);
  currentPan = [];
  save(); refreshAR();
}

function undo() {
  if (!repere || !repere.done) { repere = null; markers.clear(); setStatus(); return; }
  if (currentPan.length) {
    const idx = currentPan.pop();
    const used = data.pans.some(p => p.includes(idx)) || currentPan.includes(idx);
    if (!used && idx === data.points.length - 1) data.points.pop();
  } else if (data.pans.length) {
    currentPan = data.pans.pop();
  }
  save(); refreshAR();
}

async function startAR() {
  const overlay = $('overlay');
  const base = {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay'],
    domOverlay: { root: overlay },
  };
  const wantDepth = $('opt-depth').checked;
  try {
    // Essai avec la carte de profondeur, puis sans si le navigateur refuse
    session = await navigator.xr.requestSession('immersive-ar', {
      ...base,
      optionalFeatures: ['dom-overlay', 'depth-sensing'],
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] },
    });
  } catch (e) {
    try { session = await navigator.xr.requestSession('immersive-ar', base); }
    catch (e2) { $('ar-msg').textContent = 'Impossible de démarrer la RA : ' + e2.message; return; }
  }
  // La session est toujours demandée de la même façon ; la case décide seulement si on utilise la profondeur
  depthOK = wantDepth && session.depthUsage === 'cpu-optimized';
  // three.js lit la profondeur côté GPU dès que « depth-sensing » est actif, ce qui plante en mode CPU
  // (et bloquait toute la boucle d'affichage). On lui masque cette fonctionnalité : on lit la profondeur nous-mêmes.
  try {
    const feats = (session.enabledFeatures || []).filter(f => f !== 'depth-sensing');
    Object.defineProperty(session, 'enabledFeatures', { value: feats, configurable: true });
  } catch (e) { depthOK = false; }

  overlay.hidden = false;
  $('home').hidden = true;
  // Les boutons ne doivent pas déclencher un « select » (pose involontaire)
  $('bar').addEventListener('beforexrselect', e => e.preventDefault());

  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);
  // IMPORTANT : la boucle doit être définie AVANT setSession. Sinon three.js relance aussi la boucle
  // du navigateur, et notre fonction est appelée une image sur deux sans données RA (frame vide) :
  // le point visé était effacé en permanence.
  pvRenderer.setAnimationLoop(null);   // l'aperçu est inutile pendant la RA
  renderer.setAnimationLoop(onXRFrame);
  await renderer.xr.setSession(session);

  const viewerSpace = await session.requestReferenceSpace('viewer');
  // « point » = points caractéristiques (texture), plus permissif que les seuls plans
  hitSource = null;
  for (const types of [['plane', 'point'], ['point'], null]) {
    try {
      hitSource = await session.requestHitTestSource(types ? { space: viewerSpace, entityTypes: types } : { space: viewerSpace });
      diag.hitTypes = types ? types.join('+') : 'défaut';
      break;
    } catch (e) { /* type non supporté : on essaie le suivant */ }
  }

  repere = null; currentPan = []; markers.clear(); room.visible = false;
  target = null; lastSurface = null; recent.length = 0;
  setStatus();
  session.addEventListener('select', placePoint);
  session.addEventListener('end', onEnd);
}

function onEnd() {
  renderer.setAnimationLoop(null);
  pvRenderer.setAnimationLoop(pvLoop);
  hitSource = null; session = null;
  renderer.domElement.remove();
  $('overlay').hidden = true;
  $('home').hidden = false;
  currentPan = [];
  save(); refreshHome(); resizePreview();
}

/* --- Mesure du point visé --- */
const camPos = new THREE.Vector3(), camDir = new THREE.Vector3(), camQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

function depthAtCenter(frame, view) {
  if (!depthOK) { diag.depth = 'off'; return 0; }
  let info;
  try { info = frame.getDepthInformation(view); } catch (e) { depthOK = false; diag.depth = 'erreur ' + e.name; return 0; }
  if (!info) { diag.depth = 'pas de données'; return 0; }
  diag.depth = 'centre ' + info.getDepthInMeters(0.5, 0.5).toFixed(2) + ' m';
  const s = [];
  for (const [dx, dy] of [[0, 0], [0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]]) {
    const d = info.getDepthInMeters(0.5 + dx, 0.5 + dy);
    if (d > 0.1 && d < 8) s.push(d);
  }
  if (s.length < 3) return 0;
  s.sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function rayPlane(p0, n) {
  const denom = n.dot(camDir);
  if (Math.abs(denom) < 0.15) return null;          // rayon presque parallèle au plan
  const t = n.dot(new THREE.Vector3().subVectors(p0, camPos)) / denom;
  if (t < 0.2 || t > 10) return null;
  return camPos.clone().addScaledVector(camDir, t);
}

let frameError = 0;
function onXRFrame(time, frame) {
  if (!frame) return;   // appel hors RA (boucle du navigateur) : ignoré
  try { xrFrame(frame); }
  catch (e) {
    // Une erreur ne doit jamais figer l'affichage : on la montre et on continue
    if (frameError++ < 3) console.error(e);
    srcEl.textContent = 'erreur : ' + e.message; srcEl.className = 'ko';
    renderer.render(scene, camera);
  }
}

function xrFrame(frame) {
  const refSpace = renderer.xr.getReferenceSpace();
  snap = null;
  const pose = frame && frame.getViewerPose(refSpace);
  diag.frames++;
  diag.ok = (diag.ok || 0) + (pose && !pose.emulatedPosition ? 1 : 0);
  diag.tracking = (!pose ? 'aucun' : pose.emulatedPosition ? 'perdu' : 'ok') + ` ${Math.round(100 * diag.ok / diag.frames)}%`;
  // Sans pose sur cette image : on garde brièvement la dernière visée au lieu de tout effacer
  const now = performance.now();
  if (pose || !target || now - (target.t || 0) > 400) target = null;
  if (pose) {
    const view = pose.views[0];
    const tr = view.transform;
    camPos.set(tr.position.x, tr.position.y, tr.position.z);
    camQ.set(tr.orientation.x, tr.orientation.y, tr.orientation.z, tr.orientation.w);
    camDir.set(0, 0, -1).applyQuaternion(camQ);

    // 2e repère : intersection avec le sol (hauteur de l'origine) -> toujours disponible
    if (repere && !repere.done) {
      const p = rayPlane(repere.O, UP);
      if (p) target = { p, n: UP.clone(), src: 'sol' };
    }

    // 1. hit-test sur plan détecté
    let hit = null;
    if (hitSource) {
      const hits = frame.getHitTestResults(hitSource);
      diag.hits = hits.length;
      if (hits.length) {
        const hp = hits[0].getPose(refSpace);
        if (hp) {
          const m = new THREE.Matrix4().fromArray(hp.transform.matrix);
          const p = new THREE.Vector3().setFromMatrixPosition(m);
          const n = new THREE.Vector3(0, 1, 0).transformDirection(m);
          hit = { p, n, src: 'plan' };
        }
      }
    }
    // 2. carte de profondeur
    const d = depthAtCenter(frame, view);
    let depthPt = d ? { p: camPos.clone().addScaledVector(camDir, d), src: 'profondeur' } : null;

    if (!target) {
      if (depthPt && hit && Math.abs(depthPt.p.distanceTo(camPos) - hit.p.distanceTo(camPos)) < 0.08) {
        target = hit;                                  // les deux concordent : plan (plus précis)
      } else if (depthPt) {
        // normale : celle du plan si proche, sinon face à la caméra
        depthPt.n = hit && hit.p.distanceTo(depthPt.p) < 0.15 ? hit.n : camDir.clone().negate();
        target = depthPt;
      } else if (hit) {
        target = hit;
      } else if (lastSurface) {
        const p = rayPlane(lastSurface.p, lastSurface.n);
        if (p && p.distanceTo(lastSurface.p) < 3) target = { p, n: lastSurface.n.clone(), src: 'estimé' };
      }
    }
    if (target) target.t = now;
    if (target && target.src !== 'estimé' && target.src !== 'sol' && target.src !== 'profondeur') {
      lastSurface = { p: target.p.clone(), n: target.n.clone() };
    }
  }

  // Lissage
  if (target) { recent.push(target.p.clone()); if (recent.length > 8) recent.shift(); }
  else recent.length = 0;

  // Aimantation sur un coin ou une arête existants
  if (target && repere && repere.done && $('opt-snap').checked) snap = findSnap(toRoom(target.p));
  const snapXR = !snap ? null : snap.type === 'point' ? toXR(data.points[snap.idx]) : toXR(snap.p);

  // Viseur
  if (target) {
    const p = snapXR || target.p;
    reticle.position.copy(p);
    reticle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), target.n);
    reticle.visible = true;
    const col = snap ? (snap.type === 'point' ? 0xffd400 : 0x00d8ff) : target.src === 'estimé' ? 0xff9100 : 0x00ff88;
    reticle.material.color.set(col);
  } else reticle.visible = false;

  const labels = { plan: 'surface détectée', profondeur: 'profondeur', sol: 'sol', 'estimé': 'plan estimé (prudence)' };
  $('diag').textContent = `v7 · suivi ${diag.tracking} · hits ${diag.hits} (${diag.hitTypes}) · prof. ${diag.depth} · img ${diag.frames}`;
  srcEl.textContent = target
    ? (snap ? (snap.type === 'point' ? 'aimanté : coin existant' : 'aimanté : sur une arête') : labels[target.src]) + (depthOK ? '' : ' · profondeur indispo')
    : 'aucune surface : balayez lentement';
  srcEl.className = target ? (target.src === 'estimé' ? 'warn' : 'ok') : 'ko';
  btnPlace.disabled = !target;

  // Ligne + distance
  const lastIdx = currentPan[currentPan.length - 1];
  if (target && lastIdx !== undefined) {
    const from = toXR(data.points[lastIdx]);
    const to = snapXR || target.p;
    setPreview(from, to);
    distEl.textContent = (from.distanceTo(to) * 100).toFixed(0) + ' cm';
  } else if (target && repere && !repere.done) {
    setPreview(repere.O, target.p);
    distEl.textContent = (target.p.clone().sub(repere.O).setY(0).length() * 100).toFixed(0) + ' cm';
  } else {
    previewLine.visible = false;
    distEl.textContent = target && repere && repere.done ? `h ${(toRoom(snapXR || target.p).y * 100).toFixed(0)} cm` : '';
  }

  renderer.render(scene, camera);
}

btnAR.onclick = startAR;
btnPlace.onclick = placePoint;
$('ar-undo').onclick = undo;
$('ar-close').onclick = closePan;
$('ar-exit').onclick = () => session && session.end();
$('ar-repere').onclick = () => {
  if (!confirm('Reposer le repère au sol ? (les points déjà relevés sont conservés)')) return;
  repere = null; currentPan = []; room.visible = false; markers.clear(); setStatus();
};

// Point d'accès pour les tests automatisés (tests/smoke.py), actif seulement avec ?test
if (new URLSearchParams(location.search).has('test')) {
  window.__test = { findSnap, splitEdge, triangulatePan, buildOBJ, buildCSV, getData: () => data, setCurrentPan: p => { currentPan = p; }, V: THREE.Vector3 };
}
