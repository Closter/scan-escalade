/* geo.js — géométrie à deux vues, sans dépendance (utilisable dans le navigateur et sous Node).
 *
 * Principe : l'utilisateur pointe les MÊMES coins de pans sur deux photos du mur.
 * Ces correspondances suffisent à retrouver la position relative des deux prises de vue
 * (matrice essentielle, algorithme des 8 points), puis la position 3D de chaque coin
 * (triangulation). La focale vient des EXIF de la photo, sinon elle est estimée en
 * minimisant l'erreur de reprojection.
 */

// ---------- Algèbre linéaire minimale ----------

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, k) => a.map(v => v * k);
const norm = a => Math.hypot(...a);
const unit = a => scale(a, 1 / norm(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const matVec = (M, v) => M.map(r => dot(r, v));
const matMul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
const transpose = A => A[0].map((_, j) => A.map(r => r[j]));
const det3 = M => dot(M[0], cross(M[1], M[2]));

export const vec = { dot, sub, add, scale, norm, unit, cross, matVec, matMul, transpose };

// Valeurs/vecteurs propres d'une matrice symétrique (méthode de Jacobi). Vecteurs en colonnes.
export function symEig(S) {
  const n = S.length;
  const A = S.map(r => r.slice());
  const V = A.map((_, i) => A.map((_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] * A[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-300) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = V[k][p], vkq = V[k][q];
        V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const values = A.map((r, i) => r[i]);
  const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b]);
  return { values: order.map(i => values[i]), vectors: order.map(i => V.map(r => r[i])) }; // croissant
}

// Vecteur x unitaire minimisant |A x| (lignes de A)
export function nullVec(rows) {
  const n = rows[0].length;
  const AtA = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => rows.reduce((s, r) => s + r[i] * r[j], 0)));
  return symEig(AtA).vectors[0];
}

// SVD d'une 3x3 : M = U diag(s) V^T
export function svd3(M) {
  const { values, vectors } = symEig(matMul(transpose(M), M));
  const idx = [2, 1, 0]; // décroissant
  const Vc = idx.map(i => vectors[i]);
  const s = idx.map(i => Math.sqrt(Math.max(values[i], 0)));
  const Uc = [];
  for (let k = 0; k < 3; k++) {
    if (s[k] > 1e-6 * (s[0] || 1)) Uc.push(scale(matVec(M, Vc[k]), 1 / s[k]));
  }
  if (Uc.length === 2) Uc.push(cross(Uc[0], Uc[1]));
  if (Uc.length < 3) throw new Error('svd3 : matrice dégénérée');
  return { U: transpose(Uc), s, V: transpose(Vc) };
}

// ---------- Caméra ----------

// Matrice intrinsèque : focale f (px), point principal au centre de l'image
export const intrinsics = (f, w, h) => ({ f, cx: w / 2, cy: h / 2 });
export const normalize = (K, p) => [(p[0] - K.cx) / K.f, (p[1] - K.cy) / K.f];
export const projectPx = (K, Xc) => [K.f * Xc[0] / Xc[2] + K.cx, K.f * Xc[1] / Xc[2] + K.cy];

// Focale en pixels depuis l'équivalent 35 mm (diagonale 43,27 mm)
export function focalFrom35mm(f35, w, h) { return f35 * Math.hypot(w, h) / 43.27; }

// ---------- Géométrie à deux vues ----------

// Matrice essentielle par l'algorithme des 8 points (coordonnées normalisées)
export function essential8(x1, x2) {
  // Conditionnement de Hartley
  const cond = pts => {
    const m = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
    const d = pts.reduce((a, p) => a + Math.hypot(p[0] - m[0], p[1] - m[1]), 0) / pts.length || 1;
    const k = Math.SQRT2 / d;
    return { T: [[k, 0, -k * m[0]], [0, k, -k * m[1]], [0, 0, 1]], pts: pts.map(p => [k * (p[0] - m[0]), k * (p[1] - m[1])]) };
  };
  const c1 = cond(x1), c2 = cond(x2);
  const rows = c1.pts.map((a, i) => {
    const b = c2.pts[i];
    return [b[0] * a[0], b[0] * a[1], b[0], b[1] * a[0], b[1] * a[1], b[1], a[0], a[1], 1];
  });
  const e = nullVec(rows);
  let E = [e.slice(0, 3), e.slice(3, 6), e.slice(6, 9)];
  E = matMul(matMul(transpose(c2.T), E), c1.T);
  const { U, s, V } = svd3(E);
  const m = (s[0] + s[1]) / 2;
  return matMul(matMul(U, [[m, 0, 0], [0, m, 0], [0, 0, 0]]), transpose(V));
}

// 4 solutions (R, t) d'une matrice essentielle
export function decomposeE(E) {
  let { U, V } = svd3(E);
  if (det3(U) < 0) U = U.map(r => [r[0], r[1], -r[2]]);
  if (det3(V) < 0) V = V.map(r => [r[0], r[1], -r[2]]);
  const W = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const R1 = matMul(matMul(U, W), transpose(V));
  const R2 = matMul(matMul(U, transpose(W)), transpose(V));
  const t = [U[0][2], U[1][2], U[2][2]];
  return [[R1, t], [R1, scale(t, -1)], [R2, t], [R2, scale(t, -1)]];
}

// Triangulation linéaire (DLT) : caméra 1 = [I|0], caméra 2 = [R|t], coordonnées normalisées
export function triangulate(R, t, a, b) {
  const P2 = R.map((r, i) => [...r, t[i]]);
  const rows = [
    [-1, 0, a[0], 0],
    [0, -1, a[1], 0],
    P2[2].map((v, j) => b[0] * v - P2[0][j]),
    P2[2].map((v, j) => b[1] * v - P2[1][j]),
  ];
  const X = nullVec(rows);
  return [X[0] / X[3], X[1] / X[3], X[2] / X[3]];
}

// Reconstruction complète pour des focales données. pts1/pts2 en pixels.
export function reconstructWith(pts1, pts2, K1, K2) {
  const n1 = pts1.map(p => normalize(K1, p)), n2 = pts2.map(p => normalize(K2, p));
  const E = essential8(n1, n2);
  let best = null;
  for (const [R, t] of decomposeE(E)) {
    const X = n1.map((a, i) => triangulate(R, t, a, n2[i]));
    const front = X.filter(x => x[2] > 0 && dot(R[2], x) + t[2] > 0).length;
    if (!best || front > best.front) best = { R, t, X, front };
  }
  // Erreur de reprojection moyenne (px)
  let err = 0;
  best.X.forEach((X, i) => {
    const e1 = sub(projectPx(K1, X), pts1[i]);
    const X2 = add(matVec(best.R, X), best.t);
    const e2 = sub(projectPx(K2, X2), pts2[i]);
    err += (norm(e1) + norm(e2)) / 2;
  });
  best.err = err / best.X.length;
  best.K1 = K1; best.K2 = K2;
  return best;
}


// ---------- Affinage non linéaire (ajustement de faisceaux à deux vues, Levenberg-Marquardt) ----------

function rodrigues(r) {
  const th = norm(r);
  if (th < 1e-12) return [[1, -r[2], r[1]], [r[2], 1, -r[0]], [-r[1], r[0], 1]];
  const k = scale(r, 1 / th), c = Math.cos(th), s = Math.sin(th), v = 1 - c;
  return [
    [c + k[0] * k[0] * v, k[0] * k[1] * v - k[2] * s, k[0] * k[2] * v + k[1] * s],
    [k[1] * k[0] * v + k[2] * s, c + k[1] * k[1] * v, k[1] * k[2] * v - k[0] * s],
    [k[2] * k[0] * v - k[1] * s, k[2] * k[1] * v + k[0] * s, c + k[2] * k[2] * v],
  ];
}

function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-300) return null;
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/* Affine R, t, les points 3D et (si estimateF) la focale commune, en minimisant l'erreur de reprojection. */
export function refine(rec, pts1, pts2, { estimateF = false, iterations = 40 } = {}) {
  const n = pts1.length, R0 = rec.R, t0 = unit(rec.t);
  // base orthonormée autour de t0 pour paramétrer la direction de t (2 degrés de liberté)
  const a0 = Math.abs(t0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const b1 = unit(cross(t0, a0)), b2 = cross(t0, b1);
  const f1 = rec.K1.f, f2 = rec.K2.f, ratio = f2 / f1;
  const nP = 5 + 3 * n + (estimateF ? 1 : 0);
  let p = new Array(nP).fill(0);
  rec.X.forEach((X, i) => { p[5 + 3 * i] = X[0]; p[6 + 3 * i] = X[1]; p[7 + 3 * i] = X[2]; });
  if (estimateF) p[nP - 1] = Math.log(f1);
  const unpack = q => {
    const R = matMul(rodrigues(q.slice(0, 3)), R0);
    const t = unit(add(t0, add(scale(b1, q[3]), scale(b2, q[4]))));
    const fA = estimateF ? Math.exp(q[nP - 1]) : f1;
    return { R, t, K1: { ...rec.K1, f: fA }, K2: { ...rec.K2, f: estimateF ? fA * ratio : f2 } };
  };
  const residuals = q => {
    const { R, t, K1, K2 } = unpack(q), r = [];
    for (let i = 0; i < n; i++) {
      const X = [q[5 + 3 * i], q[6 + 3 * i], q[7 + 3 * i]];
      const a = projectPx(K1, X), b = projectPx(K2, add(matVec(R, X), t));
      r.push(a[0] - pts1[i][0], a[1] - pts1[i][1], b[0] - pts2[i][0], b[1] - pts2[i][1]);
    }
    return r;
  };
  const cost = r => r.reduce((s, v) => s + v * v, 0);
  let r = residuals(p), c = cost(r), lambda = 1e-3;
  for (let it = 0; it < iterations; it++) {
    // Jacobienne numérique
    const J = r.map(() => new Array(nP));
    for (let k = 0; k < nP; k++) {
      const h = 1e-6 * Math.max(1, Math.abs(p[k]));
      const q = p.slice(); q[k] += h;
      const rq = residuals(q);
      for (let m = 0; m < r.length; m++) J[m][k] = (rq[m] - r[m]) / h;
    }
    const JtJ = Array.from({ length: nP }, () => new Array(nP).fill(0)), Jtr = new Array(nP).fill(0);
    for (let m = 0; m < r.length; m++) {
      const row = J[m];
      for (let i = 0; i < nP; i++) {
        if (!row[i]) continue;
        Jtr[i] += row[i] * r[m];
        for (let j = i; j < nP; j++) JtJ[i][j] += row[i] * row[j];
      }
    }
    for (let i = 0; i < nP; i++) for (let j = 0; j < i; j++) JtJ[i][j] = JtJ[j][i];
    let improved = false;
    for (let tries = 0; tries < 10 && !improved; tries++) {
      const A = JtJ.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) + 1e-12 : v)));
      const d = solveLinear(A, Jtr.map(v => -v));
      if (!d) { lambda *= 10; continue; }
      const q = p.map((v, i) => v + d[i]);
      const rq = residuals(q), cq = cost(rq);
      if (cq < c) { p = q; r = rq; improved = c - cq > 1e-10 * c; c = cq; lambda = Math.max(lambda / 3, 1e-9); improved = true; }
      else lambda *= 10;
    }
    if (!improved) break;
  }
  const { R, t, K1, K2 } = unpack(p);
  const X = rec.X.map((_, i) => [p[5 + 3 * i], p[6 + 3 * i], p[7 + 3 * i]]);
  let err = 0;
  for (let i = 0; i < n; i++) err += (Math.hypot(r[4 * i], r[4 * i + 1]) + Math.hypot(r[4 * i + 2], r[4 * i + 3])) / 2;
  const front = X.filter(x => x[2] > 0 && dot(R[2], x) + t[2] > 0).length;
  // erreur par point (px), utile pour repérer un point mal pointé
  const perPoint = X.map((_, i) => (Math.hypot(r[4 * i], r[4 * i + 1]) + Math.hypot(r[4 * i + 2], r[4 * i + 3])) / 2);
  return { R, t, X, K1, K2, err: err / n, front, perPoint };
}

/* Reconstruction avec focale connue (EXIF) ou estimée.
 * img1/img2 : { w, h, f? } (f en px si connue). Retourne aussi la focale retenue. */
export function reconstruct(pts1, pts2, img1, img2) {
  if (pts1.length < 8) throw new Error('Il faut au moins 8 points pointés sur les deux photos.');
  if (img1.f && img2.f) {
    const r0 = reconstructWith(pts1, pts2, intrinsics(img1.f, img1.w, img1.h), intrinsics(img2.f, img2.w, img2.h));
    return refine(r0, pts1, pts2);
  }
  // Focale inconnue : même focale relative supposée pour les deux photos, recherche 1D
  const base1 = Math.max(img1.w, img1.h), base2 = Math.max(img2.w, img2.h);
  let best = null;
  const tryK = k => {
    try {
      const r = reconstructWith(pts1, pts2,
        intrinsics(img1.f || k * base1, img1.w, img1.h), intrinsics(img2.f || k * base2, img2.w, img2.h));
      if (r.front === pts1.length && (!best || r.err < best.err)) best = r;
    } catch (e) { /* configuration dégénérée pour cette focale */ }
  };
  for (let k = 0.4; k <= 2.0; k += 0.05) tryK(k);
  if (!best) throw new Error('Reconstruction impossible : vérifiez que les points correspondent bien entre les deux photos.');
  // Affinage complet, focale comprise, depuis plusieurs focales de départ ; on garde le meilleur
  let out = null;
  for (const k of [0.6, 0.8, 1.0, 1.3, best.K1.f / base1]) {
    try {
      const r0 = reconstructWith(pts1, pts2, intrinsics(k * base1, img1.w, img1.h), intrinsics(k * base2, img2.w, img2.h));
      const r1 = refine(r0, pts1, pts2, { estimateF: true });
      if (r1.front === pts1.length && (!out || r1.err < out.err)) out = r1;
    } catch (e) { /* départ inutilisable */ }
  }
  return out || best;
}

/* Repère de la salle à partir des points 3D reconstruits (repère caméra 1, échelle arbitraire).
 * floor : indices des points au sol (>= 3 pour la verticale ; sinon verticale = « haut » de la photo 1)
 * scaleRef : { a, b, d } distance réelle d (m) entre les points a et b (sinon échelle 1)
 * Sortie : points en mètres, Y vertical, X le long des 2 premiers points au sol, origine au 1er point au sol. */
export function toRoomFrame(X, floor = [], scaleRef = null) {
  let up;
  const camUp = [0, -1, 0]; // en image, y vers le bas
  if (floor.length >= 3) {
    const P = floor.map(i => X[i]);
    const c = P.reduce((a, p) => add(a, scale(p, 1 / P.length)), [0, 0, 0]);
    const C = [0, 1, 2].map(i => [0, 1, 2].map(j => P.reduce((s, p) => s + (p[i] - c[i]) * (p[j] - c[j]), 0)));
    up = symEig(C).vectors[0];
    if (dot(up, camUp) < 0) up = scale(up, -1);
  } else {
    up = camUp;
  }
  // origine : 1er point au sol, sinon le point le plus bas
  const o = floor.length ? X[floor[0]] : X.reduce((m, p) => (dot(p, up) < dot(m, up) ? p : m), X[0]);
  let ex = floor.length >= 2 ? sub(X[floor[1]], o) : [1, 0, 0];
  ex = unit(sub(ex, scale(up, dot(ex, up))));
  const ez = cross(ex, up);
  // Z orienté vers les caméras (la salle)
  const s = scaleRef ? scaleRef.d / norm(sub(X[scaleRef.a], X[scaleRef.b])) : 1;
  const flip = dot(sub([0, 0, 0], o), ez) < 0 ? -1 : 1;
  const exF = scale(ex, flip), ezF = scale(ez, flip);
  return X.map(p => { const q = sub(p, o); return [dot(q, exF) * s, dot(q, up) * s, dot(q, ezF) * s]; });
}
