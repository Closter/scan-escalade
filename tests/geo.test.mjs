// Test de geo.js sur des données synthétiques : node tests/geo.test.mjs
import { reconstruct, toRoomFrame, vec, focalFrom35mm } from '../geo.js';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// Mur synthétique : coins de pans (m), Y vertical, mur dans le plan z≈0 avec dévers
const P = [];
for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
  const y = j * 2.1, x = i * 1.6 - 3.2;
  P.push([x + 0.2 * Math.sin(i * 7 + j), y, -0.5 * y + 0.4 * Math.cos(i + 3 * j)]);
}
const floorIdx = [0, 3, 6, 9]; // points y = 0

// Caméras : position, cible, focale ; conversion monde -> caméra (x droite, y bas, z avant)
function cam(pos, target) {
  const z = vec.unit(vec.sub(target, pos));
  const x = vec.unit(vec.cross([0, -1, 0], z));   // droite
  const y = vec.cross(z, x);                        // bas
  return { R: [x, y, z], pos };
}
const W = 4000, H = 3000, f = focalFrom35mm(26, W, H);
const project = (c, X) => {
  const q = vec.matVec(c.R, vec.sub(X, c.pos));
  return [f * q[0] / q[2] + W / 2 + gauss() * 1.0, f * q[1] / q[2] + H / 2 + gauss() * 1.0];
};
const c1 = cam([-2.5, 1.6, 7], [0, 2, 0]), c2 = cam([3, 1.4, 6.5], [0, 2.2, 0]);
const p1 = P.map(X => project(c1, X)), p2 = P.map(X => project(c2, X));

let ok = true;
function check(label, rec, tol) {
  const Xr = toRoomFrame(rec.X, floorIdx, { a: 0, b: 12, d: vec.norm(vec.sub(P[0], P[12])) });
  // comparaison des distances entre tous les couples de points (invariant au repère)
  let maxe = 0;
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const e = Math.abs(vec.norm(vec.sub(Xr[i], Xr[j])) - vec.norm(vec.sub(P[i], P[j])));
    maxe = Math.max(maxe, e);
  }
  // hauteurs : les points du bas doivent être à ~0, ceux du haut à ~4,2 m
  const hTop = Math.max(...Xr.map(p => p[1]));
  const pass = maxe < tol && Math.abs(hTop - 4.2) < 0.15;
  ok = ok && pass;
  console.log(`${pass ? 'OK ' : 'KO '} ${label} : écart max ${(maxe * 100).toFixed(1)} cm, haut ${hTop.toFixed(2)} m, reproj ${rec.err.toFixed(2)} px, f ${rec.K1.f.toFixed(0)} (vraie ${f.toFixed(0)})`);
}
check('focale connue', reconstruct(p1, p2, { w: W, h: H, f }, { w: W, h: H, f }), 0.08);
check('focale estimée', reconstruct(p1, p2, { w: W, h: H }, { w: W, h: H }), 0.15);
process.exit(ok ? 0 : 1);
