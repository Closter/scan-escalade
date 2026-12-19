/* Relevé par photos : on pointe les mêmes coins de pans sur deux photos,
 * geo.js retrouve les prises de vue et calcule les points 3D. */
import { reconstruct, toRoomFrame, focalFrom35mm } from './geo.js?v=8';

const STORE = 'scan-escalade-photos-v1';
const APP_STORE = 'scan-escalade-v1';
const $ = id => document.getElementById(id);

// ---------- État ----------
let proj = load();         // { points: [{id, name, a:[x,y]|null, b:[x,y]|null, floor}], pans: [[id...]], scale: {a,b,d}, photos: {a:name,b:name} }
const imgs = { a: null, b: null };   // { el: HTMLImageElement, w, h, f? }
let cur = 'a';             // photo affichée
let mode = 'pts';          // 'pts' | 'pans'
let selId = null;          // point sélectionné
let curPan = null;         // pan en cours de saisie (liste d'ids)
let lastRec = null;        // dernier calcul

function load() {
  try {
    const p = JSON.parse(localStorage.getItem(STORE));
    if (p && Array.isArray(p.points)) return { pans: [], scale: {}, photos: {}, ...p };
  } catch (e) { /* vide */ }
  return { points: [], pans: [], scale: {}, photos: {} };
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(proj)); } catch (e) { /* ignore */ } }
const byId = id => proj.points.find(p => p.id === id);
const nextName = () => { let n = 1; while (proj.points.some(p => p.name === 'P' + n)) n++; return 'P' + n; };
const newId = () => (proj.points.reduce((m, p) => Math.max(m, p.id), 0) + 1);

// ---------- Chargement des photos (EXIF : focale équivalente 35 mm) ----------
async function readFocal35(file) {
  try {
    const { default: exifr } = await import('https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/lite.esm.mjs');
    const ex = await exifr.parse(file, ['FocalLengthIn35mmFormat', 'FocalLength']);
    return ex && ex.FocalLengthIn35mmFormat ? ex.FocalLengthIn35mmFormat : null;
  } catch (e) { return null; }
}
async function loadPhoto(which, file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const el = new Image();
  await new Promise((res, rej) => { el.onload = res; el.onerror = rej; el.src = url; });
  const f35 = await readFocal35(file);
  const w = el.naturalWidth, h = el.naturalHeight;
  imgs[which] = { el, w, h, f: f35 ? focalFrom35mm(f35, w, h) : null, f35, name: file.name };
  if (proj.photos[which] && proj.photos[which] !== file.name && proj.points.some(p => p[which])) {
    if (!confirm(`Ce n'est pas la photo utilisée pour le pointage (${proj.photos[which]}). Garder quand même les points ?`)) {
      proj.points.forEach(p => { p[which] = null; });
    }
  }
  proj.photos[which] = file.name;
  save();
  show(which); fit(); updatePhotoInfo(); draw();
}
function updatePhotoInfo() {
  const t = ['a', 'b'].map(k => {
    const im = imgs[k];
    if (!im) return `Photo ${k.toUpperCase()} : ${proj.photos[k] ? 'à recharger (' + proj.photos[k] + ')' : '—'}`;
    return `Photo ${k.toUpperCase()} : ${im.w}×${im.h}, ${im.f35 ? 'focale ' + im.f35 + ' mm (éq. 35)' : 'focale inconnue (sera estimée)'}`;
  });
  $('photo-info').textContent = t.join(' · ');
  $('empty').hidden = !!imgs[cur];
}
$('file-a').onchange = e => loadPhoto('a', e.target.files[0]);
$('file-b').onchange = e => loadPhoto('b', e.target.files[0]);

// ---------- Visionneuse : zoom / déplacement ----------
const cv = $('cv'), ctx = cv.getContext('2d');
const view = { a: { s: 1, x: 0, y: 0 }, b: { s: 1, x: 0, y: 0 } };
const toImg = (sx, sy) => { const v = view[cur]; return [(sx - v.x) / v.s, (sy - v.y) / v.s]; };
const toScr = p => { const v = view[cur]; return [p[0] * v.s + v.x, p[1] * v.s + v.y]; };
function resize() {
  const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}
function fit() {
  const im = imgs[cur]; if (!im) return;
  const r = cv.getBoundingClientRect();
  const s = Math.min(r.width / im.w, r.height / im.h);
  view[cur] = { s, x: (r.width - im.w * s) / 2, y: (r.height - im.h * s) / 2 };
}
function zoomAt(sx, sy, k) {
  const v = view[cur];
  const ns = Math.min(Math.max(v.s * k, 0.02), 20);
  v.x = sx - (sx - v.x) * ns / v.s; v.y = sy - (sy - v.y) * ns / v.s; v.s = ns;
  draw();
}

const pointers = new Map();
let gesture = null;
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (pointers.size === 1) {
    gesture = { type: 'tap', x0: e.offsetX, y0: e.offsetY, moved: 0 };
    // glisser le point sélectionné pour l'ajuster
    const p = byId(selId);
    if (mode === 'pts' && p && p[cur]) {
      const s = toScr(p[cur]);
      if (Math.hypot(s[0] - e.offsetX, s[1] - e.offsetY) < 24) gesture.drag = p;
    }
  }
  else if (pointers.size === 2) {
    const [p, q] = [...pointers.values()];
    gesture = { type: 'pinch', d0: Math.hypot(p.x - q.x, p.y - q.y), s0: view[cur].s };
  }
});
cv.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  const now = { x: e.offsetX, y: e.offsetY };
  pointers.set(e.pointerId, now);
  if (!gesture) return;
  if (gesture.type === 'pinch' && pointers.size === 2) {
    const [p, q] = [...pointers.values()];
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    const k = (gesture.s0 * d / gesture.d0) / view[cur].s;
    zoomAt((p.x + q.x) / 2, (p.y + q.y) / 2, k);
  } else if (pointers.size === 1) {
    gesture.moved += Math.hypot(now.x - prev.x, now.y - prev.y);
    if (gesture.drag && gesture.moved > 4) {
      gesture.type = 'drag';
      const v = view[cur];
      gesture.drag[cur][0] += (now.x - prev.x) / v.s; gesture.drag[cur][1] += (now.y - prev.y) / v.s;
      draw();
    } else if (gesture.moved > 8) {
      gesture.type = 'pan';
      view[cur].x += now.x - prev.x; view[cur].y += now.y - prev.y; draw();
    }
  }
});
const endPointer = e => {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if (gesture && gesture.type === 'tap' && pointers.size === 0) onTap(e.offsetX, e.offsetY);
  if (gesture && gesture.type === 'drag') { save(); }
  if (pointers.size === 0) gesture = null;
};
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); gesture = null; });
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
cv.addEventListener('dblclick', () => { fit(); draw(); });
addEventListener('resize', resize);

// ---------- Interaction ----------
function pointNear(sx, sy, r = 22) {
  let best = null, bd = r;
  for (const p of proj.points) {
    if (!p[cur]) continue;
    const s = toScr(p[cur]); const d = Math.hypot(s[0] - sx, s[1] - sy);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function onTap(sx, sy) {
  if (!imgs[cur]) return;
  const near = pointNear(sx, sy);
  if (mode === 'pans') {
    if (!near) return;
    if (!curPan) curPan = [];
    if (curPan.length >= 3 && near.id === curPan[0]) { closePan(); return; }
    if (!curPan.includes(near.id)) curPan.push(near.id);
    renderPans(); draw(); return;
  }
  if (near) { select(near.id); return; }
  const xy = toImg(sx, sy);
  const im = imgs[cur];
  if (xy[0] < 0 || xy[1] < 0 || xy[0] > im.w || xy[1] > im.h) return;
  // le point sélectionné s'il n'est pas encore sur cette photo, sinon un nouveau point
  let p = byId(selId);
  if (!p || p[cur]) p = addPoint();
  p[cur] = xy;
  // passe au point suivant à pointer sur cette photo (ou aucun : le prochain toucher créera un point)
  const todo = proj.points.find(q => !q[cur]);
  selId = todo ? todo.id : null;
  save(); select(selId);
}
function addPoint() {
  const p = { id: newId(), name: nextName(), a: null, b: null, floor: false };
  proj.points.push(p); selId = p.id; save(); renderChips(); renderScaleSelects(); return p;
}
function select(id) {
  selId = id;
  const p = byId(id);
  $('pt-label').textContent = p ? p.name : '—';
  $('pt-floor').checked = !!(p && p.floor);
  renderChips(); draw();
}
$('pt-new').onclick = () => { addPoint(); select(selId); help(); };
$('pt-next').onclick = () => {
  // prochain point sans position sur la photo affichée
  const todo = proj.points.find(p => !p[cur]);
  if (todo) select(todo.id); else flash('Tous les points sont pointés sur cette photo.');
};
$('pt-del').onclick = () => {
  const p = byId(selId); if (!p) return;
  if (!confirm(`Supprimer ${p.name} ?`)) return;
  proj.points = proj.points.filter(q => q.id !== p.id);
  proj.pans = proj.pans.map(pan => pan.filter(id => id !== p.id)).filter(pan => pan.length >= 3);
  selId = null; save(); select(null); renderPans(); renderScaleSelects();
};
$('pt-floor').onchange = e => { const p = byId(selId); if (p) { p.floor = e.target.checked; save(); renderChips(); draw(); } };
document.querySelectorAll('.nudge button[data-dx], .nudge button[data-dy]').forEach(b => {
  b.onclick = () => {
    const p = byId(selId); if (!p || !p[cur]) return;
    const step = 1 / Math.max(view[cur].s, 0.25); // 1 pixel écran
    p[cur][0] += (+b.dataset.dx || 0) * step; p[cur][1] += (+b.dataset.dy || 0) * step;
    save(); draw();
  };
});

function show(which) {
  cur = which;
  $('tab-a').classList.toggle('on', which === 'a'); $('tab-b').classList.toggle('on', which === 'b');
  // propose le premier point qui reste à pointer sur cette photo
  const sp = byId(selId);
  if (!sp || sp[which]) { const todo = proj.points.find(q => !q[which]); selId = todo ? todo.id : null; }
  updatePhotoInfo(); help(); select(selId);
}
$('tab-a').onclick = () => show('a');
$('tab-b').onclick = () => show('b');
function setMode(m) {
  mode = m;
  $('mode-pts').classList.toggle('on', m === 'pts'); $('mode-pans').classList.toggle('on', m === 'pans');
  $('ui-pts').hidden = m !== 'pts'; $('ui-pans').hidden = m !== 'pans';
  help(); draw();
}
$('mode-pts').onclick = () => setMode('pts');
$('mode-pans').onclick = () => setMode('pans');

function help(msg) {
  if (msg) { $('help').textContent = msg; return; }
  $('help').textContent = mode === 'pts'
    ? 'Zoom : pincer ou molette · déplacer la vue : glisser · vue entière : double-clic. Photo A : touchez chaque coin de pan (un point est créé à chaque toucher). Photo B : les points sont proposés dans le même ordre, l\'encadré jaune montre où il était sur A ; touchez le même coin. Pour corriger : touchez un point puis faites-le glisser (ou flèches). Au moins 8 points communs, idéalement 15 à 30.'
    : 'Touchez les coins d\'un pan dans l\'ordre (en faisant le tour), puis « Fermer le pan » ou retouchez le premier coin.';
}
let flashT = null;
function flash(m) { help(m); clearTimeout(flashT); flashT = setTimeout(() => help(), 3000); }

// ---------- Pans ----------
$('pan-new').onclick = () => { curPan = []; renderPans(); draw(); };
function closePan() {
  if (!curPan || curPan.length < 3) return flash('Un pan a au moins 3 coins.');
  proj.pans.push(curPan); curPan = null; save(); renderPans(); draw();
}
$('pan-close').onclick = closePan;
$('pan-undo').onclick = () => { if (curPan && curPan.length) curPan.pop(); else if (proj.pans.length) curPan = proj.pans.pop(); save(); renderPans(); draw(); };
$('pan-del').onclick = () => { if (curPan) curPan = null; else if (proj.pans.length && confirm('Supprimer le dernier pan ?')) proj.pans.pop(); save(); renderPans(); draw(); };
function renderPans() {
  const names = pan => pan.map(id => (byId(id) || {}).name).join('-');
  $('pan-list').innerHTML = proj.pans.map((p, i) => `<span class="chip both">Pan ${i + 1} : ${names(p)}</span>`).join('')
    + (curPan ? `<span class="chip sel">En cours : ${names(curPan) || '…'}</span>` : '');
}

// ---------- Listes ----------
let badIds = new Set();
function renderChips() {
  $('chips').innerHTML = proj.points.map(p => {
    const cls = p.id === selId ? 'sel' : badIds.has(p.id) ? 'bad' : (p.a && p.b) ? 'both' : 'one';
    return `<button class="chip ${cls}" data-id="${p.id}">${p.name}${p.floor ? ' ▁' : ''} ${p.a ? 'A' : '·'}${p.b ? 'B' : '·'}</button>`;
  }).join('');
  $('chips').querySelectorAll('button').forEach(b => b.onclick = () => select(+b.dataset.id));
  $('pt-label').textContent = byId(selId)?.name || '—';
}
function renderScaleSelects() {
  const opts = '<option value="">—</option>' + proj.points.map(p => `<option value="${p.id}">${p.name}</option>`).join('');
  for (const k of ['a', 'b']) {
    const s = $('sc-' + k); s.innerHTML = opts; s.value = proj.scale[k] ?? '';
  }
  $('sc-d').value = proj.scale.d ?? '';
}
['sc-a', 'sc-b', 'sc-d'].forEach(id => $(id).onchange = () => {
  proj.scale = { a: $('sc-a').value ? +$('sc-a').value : null, b: $('sc-b').value ? +$('sc-b').value : null, d: parseFloat($('sc-d').value) || null };
  save();
});

// ---------- Dessin ----------
const PAL = ['#ff6b35', '#4ecdc4', '#9b5de5', '#f15bb5', '#00bbf9', '#00f5d4', '#fee440'];
function draw() {
  const r = cv.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  const im = imgs[cur];
  if (!im) { drawLoupe(); return; }
  const v = view[cur];
  ctx.drawImage(im.el, v.x, v.y, im.w * v.s, im.h * v.s);
  // pans
  const poly = (ids, color, fill) => {
    const pts = ids.map(id => byId(id)).filter(p => p && p[cur]).map(p => toScr(p[cur]));
    if (pts.length < 2) return;
    ctx.beginPath(); pts.forEach((s, i) => i ? ctx.lineTo(...s) : ctx.moveTo(...s));
    if (fill) { ctx.closePath(); ctx.fillStyle = color + '40'; ctx.fill(); }
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  };
  proj.pans.forEach((p, i) => poly(p, PAL[i % PAL.length], true));
  if (curPan) poly(curPan, '#ffd400', false);
  // points
  ctx.font = 'bold 13px system-ui';
  for (const p of proj.points) {
    if (!p[cur]) continue;
    const [x, y] = toScr(p[cur]);
    const col = p.id === selId ? '#ffd400' : badIds.has(p.id) ? '#ff5252' : (p.a && p.b) ? '#2ecc71' : '#f39c12';
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 12, y); ctx.lineTo(x - 3, y); ctx.moveTo(x + 3, y); ctx.lineTo(x + 12, y);
    ctx.moveTo(x, y - 12); ctx.lineTo(x, y - 3); ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 12); ctx.stroke();
    ctx.fillStyle = '#000'; ctx.fillText(p.name, x + 10, y - 9); ctx.fillStyle = col; ctx.fillText(p.name, x + 9, y - 10);
  }
  drawLoupe();
}
// Encadré : le point sélectionné vu sur l'AUTRE photo
const lp = $('loupe'), lctx = lp.getContext('2d');
function drawLoupe() {
  const p = byId(selId), other = cur === 'a' ? 'b' : 'a', im = imgs[other];
  if (!p || !p[other] || !im) { lp.hidden = true; return; }
  lp.hidden = false;
  const half = Math.max(im.w, im.h) / 25;
  lctx.clearRect(0, 0, 180, 180);
  lctx.drawImage(im.el, p[other][0] - half, p[other][1] - half, 2 * half, 2 * half, 0, 0, 180, 180);
  lctx.strokeStyle = '#ffd400'; lctx.lineWidth = 1.5;
  lctx.beginPath(); lctx.moveTo(90, 70); lctx.lineTo(90, 110); lctx.moveTo(70, 90); lctx.lineTo(110, 90); lctx.stroke();
  lctx.fillStyle = '#ffd400'; lctx.font = 'bold 14px system-ui';
  lctx.fillText(`${p.name} sur ${other.toUpperCase()}`, 6, 172);
}

// ---------- Calcul ----------
$('compute').onclick = () => {
  const rep = $('report'); $('save-row').hidden = true; badIds = new Set();
  if (!imgs.a || !imgs.b) { rep.innerHTML = '<span class="ko">Chargez les deux photos.</span>'; return; }
  const both = proj.points.filter(p => p.a && p.b);
  const missing = proj.points.filter(p => !(p.a && p.b));
  if (both.length < 8) { rep.innerHTML = `<span class="ko">${both.length} point(s) pointé(s) sur les deux photos : il en faut au moins 8.</span>`; return; }
  let rec;
  try {
    rec = reconstruct(both.map(p => p.a), both.map(p => p.b),
      { w: imgs.a.w, h: imgs.a.h, f: imgs.a.f }, { w: imgs.b.w, h: imgs.b.h, f: imgs.b.f });
  } catch (e) { rep.innerHTML = `<span class="ko">${e.message}</span>`; return; }
  const idx = new Map(both.map((p, i) => [p.id, i]));
  const floor = both.filter(p => p.floor).map(p => idx.get(p.id));
  const sc = proj.scale;
  const scaleRef = sc.a != null && sc.b != null && sc.d && idx.has(sc.a) && idx.has(sc.b) ? { a: idx.get(sc.a), b: idx.get(sc.b), d: sc.d } : null;
  const X = toRoomFrame(rec.X, floor, scaleRef);
  const diag = Math.hypot(imgs.a.w, imgs.a.h);
  const tol = Math.max(3, diag / 1000);
  rec.perPoint.forEach((e, i) => { if (e > 3 * tol) badIds.add(both[i].id); });
  const pans = proj.pans.filter(pan => pan.every(id => idx.has(id)));
  const lines = [];
  lines.push(`<span class="${rec.err < tol ? 'ok' : 'warn'}">Erreur moyenne : ${rec.err.toFixed(1)} px</span> sur ${both.length} points · focale ${rec.K1.f.toFixed(0)} px ${imgs.a.f ? '(EXIF)' : '(estimée)'}`);
  if (badIds.size) lines.push(`<span class="warn">Points à vérifier (mal placés ou mal appariés) : ${[...badIds].map(id => byId(id).name).join(', ')}</span>`);
  if (missing.length) lines.push(`<span class="warn">Ignorés (pas sur les deux photos) : ${missing.map(p => p.name).join(', ')}</span>`);
  if (pans.length < proj.pans.length) lines.push(`<span class="warn">${proj.pans.length - pans.length} pan(s) ignoré(s) : un de leurs coins n'est pas sur les deux photos.</span>`);
  lines.push(floor.length >= 3 ? `Verticale : ${floor.length} points au sol.` : '<span class="warn">Verticale approximative : cochez « au sol » sur au moins 3 points.</span>');
  lines.push(scaleRef ? `Échelle : ${byId(sc.a).name}–${byId(sc.b).name} = ${sc.d} m.` : '<span class="warn">Pas d\'échelle : dimensions arbitraires.</span>');
  const hmax = Math.max(...X.map(p => p[1]));
  if (scaleRef) lines.push(`Hauteur du point le plus haut : ${hmax.toFixed(2)} m.`);
  lines.push(`${pans.length} pan(s) prêts.`);
  rep.innerHTML = lines.join('<br>');
  lastRec = { points: X.map(p => p.map(v => Math.round(v * 10000) / 10000)), pans: pans.map(pan => pan.map(id => idx.get(id))) };
  $('save-row').hidden = false;
  renderChips(); draw();
};
$('save-replace').onclick = () => {
  if (!lastRec) return;
  if (!confirm('Remplacer le relevé actuel de l\'appli par ce modèle ? (pensez à faire une sauvegarde JSON avant si besoin)')) return;
  try { localStorage.setItem(APP_STORE, JSON.stringify(lastRec)); } catch (e) { alert('Enregistrement impossible.'); return; }
  location.href = './?v=8';
};
$('reset').onclick = () => {
  if (!confirm('Effacer tous les points et pans de ce relevé photo ?')) return;
  proj = { points: [], pans: [], scale: {}, photos: proj.photos }; selId = null; curPan = null;
  save(); renderChips(); renderPans(); renderScaleSelects(); draw();
};

// ---------- Démarrage ----------
resize(); renderChips(); renderPans(); renderScaleSelects(); updatePhotoInfo(); help();
if (proj.points.length) select(proj.points[0].id);

// Accès pour les tests automatisés
if (new URLSearchParams(location.search).has('test')) {
  window.__ph = { get proj() { return proj; }, set proj(v) { proj = v; }, loadPhoto, show, setMode, onTap, toScr, renderChips, renderPans, renderScaleSelects };
}
