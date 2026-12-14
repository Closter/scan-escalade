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
const SNAP_DIST = 0.06; // m : réutilise un point existant si on vise à moins de 6 cm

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
pvRenderer.setAnimationLoop(() => { pvControls.update(); pvRenderer.render(pvScene, pvCam); });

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

const reticle = new THREE.Mesh(
  new THREE.RingGeometry(0.03, 0.045, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x00ff88 })
);
reticle.matrixAutoUpdate = false;
reticle.visible = false;
scene.add(reticle);

// Repère en cours de pose : marqueurs dans l'espace RA
const markerGeo = new THREE.ConeGeometry(0.03, 0.08, 16).translate(0, 0.04, 0);
const markers = new THREE.Group();
scene.add(markers);
const previewLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
  new THREE.LineDashedMaterial({ color: 0xffd400, dashSize: 0.03, gapSize: 0.02 }));
previewLine.visible = false;
scene.add(previewLine);
function setPreview(a, b) {
  const pos = previewLine.geometry.attributes.position;
  pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x, b.y, b.z);
  pos.needsUpdate = true;
  previewLine.geometry.computeBoundingSphere();
  previewLine.computeLineDistances();
  previewLine.visible = true;
}

let session = null, hitSource = null;
let repere = null;          // { O: Vector3, A?: Vector3, done: bool }
let lastHit = null;         // Vector3 (espace RA)
let snapIndex = -1;

const statusEl = $('status'), distEl = $('dist');

function setStatus() {
  if (!repere || !repere.done) {
    statusEl.innerHTML = !repere
      ? '<b>Repère 1/2</b> : visez la marque d\'<b>origine</b> au sol et touchez l\'écran.'
      : '<b>Repère 2/2</b> : visez une marque au sol <b>plus loin le long du mur</b> et touchez.';
    $('ar-close').disabled = true; return;
  }
  $('ar-close').disabled = currentPan.length < 3;
  statusEl.innerHTML = currentPan.length
    ? `<b>Pan ${data.pans.length + 1}</b> : ${currentPan.length} coin(s). Touchez le coin suivant, puis « Fermer le pan ».`
    : `${data.pans.length} pan(s). Touchez le <b>premier coin</b> d'un nouveau pan.`;
}

function applyRepere() {
  const { O, A } = repere;
  const ex = new THREE.Vector3(A.x - O.x, 0, A.z - O.z).normalize();
  const ey = new THREE.Vector3(0, 1, 0);
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  const m = new THREE.Matrix4().makeBasis(ex, ey, ez);
  m.setPosition(O);
  room.matrix.copy(m);
  room.matrixWorldNeedsUpdate = true;
  room.updateMatrixWorld(true);
  room.visible = true;
  markers.clear();
  refreshAR();
}

function refreshAR() {
  buildContent(content);
  setStatus();
}

function toRoom(vXR) { return room.worldToLocal(vXR.clone()); }
function toXR(p) { return room.localToWorld(new THREE.Vector3(...p)); }

function onSelect() {
  if (!lastHit) return;
  if (!repere) {
    repere = { O: lastHit.clone(), done: false };
    const m = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: 0xff3355 }));
    m.position.copy(lastHit); markers.add(m);
    setStatus(); return;
  }
  if (!repere.done) {
    if (lastHit.clone().setY(0).distanceTo(repere.O.clone().setY(0)) < 0.3) {
      statusEl.innerHTML = 'Le 2<sup>e</sup> repère doit être à plus de 30 cm de l\'origine (1 m ou plus conseillé).'; return;
    }
    repere.A = lastHit.clone(); repere.done = true;
    applyRepere(); return;
  }
  let idx = snapIndex;
  if (idx < 0) {
    const p = toRoom(lastHit);
    data.points.push([p.x, p.y, p.z]);
    idx = data.points.length - 1;
  }
  if (currentPan[currentPan.length - 1] === idx) return; // double tap au même endroit
  if (currentPan.length >= 3 && idx === currentPan[0]) { closePan(); return; } // retour au 1er coin = fermer
  currentPan.push(idx);
  save(); refreshAR();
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
    // supprime le point s'il n'est utilisé nulle part ailleurs et qu'il est le dernier créé
    const used = data.pans.some(p => p.includes(idx)) || currentPan.includes(idx);
    if (!used && idx === data.points.length - 1) data.points.pop();
  } else if (data.pans.length) {
    currentPan = data.pans.pop(); // rouvre le dernier pan
  }
  save(); refreshAR();
}

async function startAR() {
  const overlay = $('overlay');
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: { root: overlay },
    });
  } catch (e) {
    $('ar-msg').textContent = 'Impossible de démarrer la RA : ' + e.message; return;
  }
  overlay.hidden = false;
  $('home').hidden = true;
  // Empêche les boutons de l'overlay de déclencher un « select » (pose de point)
  $('bar').addEventListener('beforexrselect', e => e.preventDefault());

  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);
  await renderer.xr.setSession(session);

  const viewerSpace = await session.requestReferenceSpace('viewer');
  try {
    hitSource = await session.requestHitTestSource({ space: viewerSpace, entityTypes: ['plane', 'point'] });
  } catch (e) {
    hitSource = await session.requestHitTestSource({ space: viewerSpace });
  }

  repere = null; currentPan = []; markers.clear(); room.visible = false;
  setStatus();
  session.addEventListener('select', onSelect);
  session.addEventListener('end', onEnd);
  renderer.setAnimationLoop(onXRFrame);
}

function onEnd() {
  renderer.setAnimationLoop(null);
  hitSource = null; session = null;
  renderer.domElement.remove();
  $('overlay').hidden = true;
  $('home').hidden = false;
  // un pan non fermé est abandonné (ses points restent)
  currentPan = [];
  save(); refreshHome(); resizePreview();
}

const tmp = new THREE.Vector3();
function onXRFrame(time, frame) {
  const refSpace = renderer.xr.getReferenceSpace();
  lastHit = null; snapIndex = -1; reticle.visible = false;
  if (frame && hitSource) {
    const hits = frame.getHitTestResults(hitSource);
    if (hits.length) {
      const pose = hits[0].getPose(refSpace);
      if (pose) {
        reticle.matrix.fromArray(pose.transform.matrix);
        reticle.visible = true;
        lastHit = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
      }
    }
  }

  // Aimantation sur un point existant
  if (lastHit && repere && repere.done) {
    let best = SNAP_DIST;
    data.points.forEach((p, i) => {
      const d = toXR(p).distanceTo(lastHit);
      if (d < best) { best = d; snapIndex = i; }
    });
    reticle.material.color.set(snapIndex >= 0 ? 0xffd400 : 0x00ff88);
  }

  // Ligne + distance depuis le dernier coin
  const lastIdx = currentPan[currentPan.length - 1];
  if (lastHit && lastIdx !== undefined) {
    const from = toXR(data.points[lastIdx]);
    const to = snapIndex >= 0 ? toXR(data.points[snapIndex]) : lastHit;
    setPreview(from, to);
    distEl.textContent = (from.distanceTo(to) * 100).toFixed(0) + ' cm';
  } else if (lastHit && repere && !repere.done) {
    setPreview(repere.O, lastHit);
    distEl.textContent = (tmp.copy(lastHit).sub(repere.O).setY(0).length() * 100).toFixed(0) + ' cm';
  } else {
    previewLine.visible = false;
    distEl.textContent = lastHit && repere && repere.done
      ? `h ${(toRoom(lastHit).y * 100).toFixed(0)} cm` : '';
  }

  renderer.render(scene, camera);
}

btnAR.onclick = startAR;
$('ar-undo').onclick = undo;
$('ar-close').onclick = closePan;
$('ar-exit').onclick = () => session && session.end();
$('ar-repere').onclick = () => {
  if (!confirm('Reposer le repère au sol ? (les points déjà relevés sont conservés)')) return;
  repere = null; currentPan = []; room.visible = false; markers.clear(); setStatus();
};
