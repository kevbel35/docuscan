// Traitement d'image : détection des bords, redressement, filtres. Tout se passe dans le navigateur.
const Scan = (() => {
  const canvas = (w, h) => { w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); return typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }); };
  const ctx = c => c.getContext('2d', { willReadFrequently: true });
  const free = c => { if (c) c.width = c.height = 1; }; // iOS limite la mémoire des canvas

  const pix = s => s.data ? s : ctx(s).getImageData(0, 0, s.width, s.height);
  function fit(src, max) {
    if (src.data) { const c = toCanvas(src), o = fit(c, max); free(c); return o; }
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height, k = Math.min(1, max / Math.max(w, h));
    const c = canvas(w * k, h * k), x = ctx(c);
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  const load = blob => new Promise((ok, no) => {
    const u = URL.createObjectURL(blob), i = new Image();
    i.onload = () => { ok(i); setTimeout(() => URL.revokeObjectURL(u), 1000); };
    i.onerror = () => { URL.revokeObjectURL(u); no(new Error('image illisible')); };
    i.src = u;
  });
  const jpeg = (c, q = .85) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('mémoire insuffisante')), 'image/jpeg', q));

  // --- Détection -----------------------------------------------------------
  // Contours -> droites (Hough) -> meilleur quadrilatère. Renvoie 8 nombres (HG, HD, BD, BG) entre 0 et 1, ou null.
  // Deux passes : l'image telle quelle, puis l'image « sans texte » (fermeture), qui révèle une feuille blanche sur fond clair.
  function detect(src, want) { // want : proportions attendues (carte, passeport)
    const S = Math.max(src.width, src.height) > 420 ? fit(src, 420) : src, W = S.width, H = S.height, N = W * H, d = pix(S).data; if (S !== src) free(S);
    const raw = [0, 1, 2].map(k => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = d[i * 4 + k]; return a; }), soft = a => blur(blur(a, W, H, 1), W, H, 1);
    const A = pass(raw.map(soft), W, H, want, 14, 60, .86); if (want && A) return A.q;
    const B = pass(raw.map(a => soft(close(a, W, H, 6))), W, H, want, 6, 40, .84);
    return !B ? A && A.q : !A || B.s > A.s * 1.02 ? B.q : A.q;
  }
  function close(a, W, H, r) { // maximum puis minimum glissants : efface les traits sombres plus fins que 2r
    const run = (s, n, m, st, sm, f) => { const o = new Float32Array(s.length); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { let v = s[j * sm + i * st]; for (let k = Math.max(0, i - r), e = Math.min(n - 1, i + r); k <= e; k++) { const x = s[j * sm + k * st]; if (f ? x > v : x < v) v = x; } o[j * sm + i * st] = v; } return o; };
    for (const f of [1, 0]) a = run(run(a, W, H, 1, W, f), H, W, W, 1, f); return a;
  }
  function pass(ch, W, H, want, tLo, tHi, pc) {
    const N = W * H;
    const lum = new Float32Array(N); for (let i = 0; i < N; i++) lum[i] = (ch[0][i] + ch[1][i] + ch[2][i]) / 3;
    const mag = new Float32Array(N), ang = new Uint8Array(N);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; let m = 0, bx = 0, by = 0;
      for (const a of ch) {
        const tl = a[i - W - 1], t = a[i - W], tr = a[i - W + 1], l = a[i - 1], r = a[i + 1], bl = a[i + W - 1], b = a[i + W], br = a[i + W + 1];
        const gx = tr + 2 * r + br - tl - 2 * l - bl, gy = bl + 2 * b + br - tl - 2 * t - tr, g = gx * gx + gy * gy;
        if (g > m) { m = g; bx = gx; by = gy; }
      }
      mag[i] = Math.sqrt(m);
      ang[i] = ((Math.round(Math.atan2(by, bx) * 180 / Math.PI) % 180) + 180) % 180;
    }
    const sorted = Float32Array.from(mag).sort(), thr = Math.max(tLo, Math.min(tHi, sorted[Math.floor(N * pc)]));
    const ori = new Uint8Array(N).fill(255), pts = [];
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const i = y * W + x, m = mag[i]; if (m < thr) continue;
      const t = ang[i] * Math.PI / 180, o = Math.round(Math.sin(t)) * W + Math.round(Math.cos(t));
      if (m < mag[i + o] || m < mag[i - o]) continue;
      pts.push(x, y, ang[i], Math.min(m, 160));
      for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) { const j = i + q * W + p; if (ori[j] === 255 || !(p || q)) ori[j] = ang[i]; }
    }
    const D = Math.ceil(Math.hypot(W, H)), R = 2 * D + 1, acc = new Float32Array(180 * R);
    const C = [], Z = []; for (let t = 0; t < 180; t++) { C.push(Math.cos(t * Math.PI / 180)); Z.push(Math.sin(t * Math.PI / 180)); }
    for (let k = 0; k < pts.length; k += 4) for (let e = -4; e <= 4; e++) {
      const t = (pts[k + 2] + e + 180) % 180;
      acc[t * R + Math.round(pts[k] * C[t] + pts[k + 1] * Z[t]) + D] += 1 + pts[k + 3] / 80;
    }
    const near = (a, b) => { let dt = Math.abs(a.t - b.t), r = b.r; if (dt > 90) { dt = 180 - dt; r = -r; } return dt < 7 && Math.abs(a.r - r) < 7; };
    const cand = []; const minV = Math.min(W, H) * .25;
    for (let t = 0; t < 180; t++) for (let r = 1; r < R - 1; r++) { const v = acc[t * R + r]; if (v > minV && v >= acc[t * R + r - 1] && v >= acc[t * R + r + 1]) cand.push({ t, r: r - D, v }); }
    cand.sort((a, b) => b.v - a.v);
    const L = [];
    for (const c of cand) { if (L.length >= 40) break; if (!L.some(l => near(l, c))) L.push(c); }
    // appui cumulé le long de chaque droite
    for (const l of L) {
      const c = C[l.t], s = Z[l.t]; l.c = c; l.s = s; l.p = new Uint16Array(R + 1);
      for (let k = 0; k < R; k++) {
        const q = k - D, x = Math.round(l.r * c - q * s), y = Math.round(l.r * s + q * c); let ok = 0;
        if (x >= 0 && y >= 0 && x < W && y < H) { const o = ori[y * W + x]; if (o !== 255) { let a = Math.abs(o - l.t); if (a > 90) a = 180 - a; ok = a < 16 ? 1 : 0; } }
        l.p[k + 1] = l.p[k] + ok;
      }
    }
    for (const [t, r] of [[0, 1], [0, W - 2], [90, 1], [90, H - 2]]) L.push({ t, r, c: C[t], s: Z[t], edge: 1 });
    const cross = (a, b) => { const k = a.c * b.s - a.s * b.c; return Math.abs(k) < .3 ? null : [(a.r * b.s - b.r * a.s) / k, (a.c * b.r - b.c * a.r) / k]; };
    const sup = (l, a, b) => {
      if (l.edge) return .38;
      let p = Math.round(-a[0] * l.s + a[1] * l.c) + D, q = Math.round(-b[0] * l.s + b[1] * l.c) + D; if (p > q) [p, q] = [q, p];
      p = Math.max(0, p); q = Math.min(R, q); return q - p < 8 ? 0 : (l.p[q] - l.p[p]) / (q - p);
    };
    const pairs = [];
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      let a = Math.abs(L[i].t - L[j].t); const f = a > 90; if (f) a = 180 - a;
      if (a < 38 && Math.abs(L[i].r - (f ? -L[j].r : L[j].r)) > Math.min(W, H) * .15) pairs.push([L[i], L[j]]);
    }
    const m = 6, inside = p => p && p[0] > -m && p[1] > -m && p[0] < W + m && p[1] < H + m, best = [];
    for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
      const [a, b] = pairs[i], [c, e] = pairs[j];
      if (a === c || a === e || b === c || b === e) continue;
      if ((a.edge | 0) + (b.edge | 0) + (c.edge | 0) + (e.edge | 0) > 2) continue;
      const p = cross(a, c); if (!inside(p)) continue; const q = cross(c, b); if (!inside(q)) continue;
      const r = cross(b, e); if (!inside(r)) continue; const s = cross(e, a); if (!inside(s)) continue;
      const Q = [p, q, r, s]; if (!convex(Q.flat())) continue;
      const A = area(Q) / N; if (A < (want ? .05 : .1)) continue;
      const u = [sup(c, p, q), sup(b, q, r), sup(e, r, s), sup(a, s, p)], lo = Math.min(...u); if (lo < .3) continue;
      const mean = (u[0] + u[1] + u[2] + u[3]) / 4;
      best.push({ Q, L: [c, b, e, a], s: Math.sqrt(A) * mean * mean * (.5 + lo / 2) });
    }
    if (!best.length) return null;
    best.sort((a, b) => b.s - a.s);
    const at = (x, y) => lum[Math.max(0, Math.min(H - 1, Math.round(y))) * W + Math.max(0, Math.min(W - 1, Math.round(x)))];
    for (const b of best.splice(40, 1e9) && best) { // le papier est en général plus clair que ce qui l'entoure
      const cx = (b.Q[0][0] + b.Q[2][0]) / 2, cy = (b.Q[0][1] + b.Q[2][1]) / 2; let n = 0, ok = 0;
      for (let k = 0; k < 4; k++) {
        const [p, q] = [b.Q[k], b.Q[(k + 1) % 4]]; let nx = q[1] - p[1], ny = p[0] - q[0]; const h = Math.hypot(nx, ny); nx /= h; ny /= h;
        if ((cx - p[0]) * nx + (cy - p[1]) * ny < 0) { nx = -nx; ny = -ny; }
        for (let t = .08; t < .95; t += .07) { const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t; n++; ok += at(x + nx * 5, y + ny * 5) > at(x - nx * 5, y - ny * 5) + (tLo < 10 ? 2 : 5) ? 1 : 0; }
      }
      b.s *= .55 + .45 * ok / n;
      if (!want) { const r = ratio(order(b.Q).flatMap(p => [p[0] / W, p[1] / H]), W, H), e = Math.abs(Math.abs(Math.log(r)) - .3466); b.s *= .92 + .16 * Math.exp(-((e / .09) ** 2)); } // léger bonus au format A4
      if (want) { const r = ratio(order(b.Q).flatMap(p => [p[0] / W, p[1] / H]), W, H), e = Math.min(Math.abs(Math.log(r / want)), Math.abs(Math.log(r * want))); b.s *= .25 + .9 * Math.exp(-((e / .16) ** 2)); }
    }
    best.sort((a, b) => b.s - a.s);
    if (best[0].s < (want ? .1 : .16)) return null;
    // affinage : moindres carrés sur les points de contour proches de chaque côté
    const { Q, L: side } = best[0], F = side.map((l, k) => {
      if (l.edge) return l;
      const p = Q[k], q = Q[(k + 1) % 4], len = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
      let n = 0, sx = 0, sy = 0, xx = 0, xy = 0, yy = 0;
      for (let i = 0; i < pts.length; i += 4) {
        const dx = pts[i] - p[0], dy = pts[i + 1] - p[1], t = dx * ux + dy * uy; let a = Math.abs(pts[i + 2] - l.t); if (a > 90) a = 180 - a;
        if (t < len * .04 || t > len * .96 || a > 14 || Math.abs(dx * uy - dy * ux) > 3) continue;
        n++; sx += pts[i]; sy += pts[i + 1]; xx += pts[i] ** 2; xy += pts[i] * pts[i + 1]; yy += pts[i + 1] ** 2;
      }
      if (n < 12) return l;
      const mx = sx / n, my = sy / n, th = .5 * Math.atan2(2 * (xy / n - mx * my), xx / n - mx * mx - yy / n + my * my), c = -Math.sin(th), s = Math.cos(th);
      return { c, s, r: mx * c + my * s };
    });
    let P = [cross(F[3], F[0]), cross(F[0], F[1]), cross(F[1], F[2]), cross(F[2], F[3])];
    if (P.some(p => !p) || P.some((p, i) => Math.hypot(p[0] - Q[i][0], p[1] - Q[i][1]) > 10)) P = Q;
    return { s: best[0].s, q: order(P).flatMap(p => [clamp((p[0] + .5) / W), clamp((p[1] + .5) / H)]) };
  }
  const clamp = v => Math.max(0, Math.min(1, v));
  const area = Q => Math.abs(Q.reduce((s, p, i) => { const q = Q[(i + 1) % 4]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  function order(P) { // sens horaire, en partant du coin le plus haut à gauche
    const cx = P.reduce((s, p) => s + p[0], 0) / 4, cy = P.reduce((s, p) => s + p[1], 0) / 4;
    const s = [...P].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    let k = 0; s.forEach((p, i) => { if (p[0] + p[1] < s[k][0] + s[k][1]) k = i; });
    return [0, 1, 2, 3].map(i => s[(k + i) % 4]);
  }
  function convex(q) {
    let sg = 0;
    for (let i = 0; i < 4; i++) {
      const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap(k => [q[(i + k) % 4 * 2], q[(i + k) % 4 * 2 + 1]]);
      const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx); if (Math.abs(z) < 1e-9 || (sg && Math.sign(z) !== sg)) return false; sg = Math.sign(z);
    }
    return true;
  }
  function blur(a, W, H, r) {
    const pass = (s, n, m, st, sm) => { const o = new Float32Array(s.length), k = 1 / (2 * r + 1); for (let j = 0; j < m; j++) { let t = 0; const g = i => s[j * sm + Math.max(0, Math.min(n - 1, i)) * st]; for (let i = -r; i <= r; i++) t += g(i); for (let i = 0; i < n; i++) { o[j * sm + i * st] = t * k; t += g(i + r + 1) - g(i - r); } } return o; };
    return pass(pass(a, W, H, 1, W), H, W, W, 1);
  }

  // --- Redressement --------------------------------------------------------
  function ratio(q, W, H) { // rapport largeur/hauteur réel de la feuille, avec la focale typique d'un téléphone
    const p = [0, 1, 2, 3].map(i => [q[i * 2] * W - W / 2, q[i * 2 + 1] * H - H / 2, 1]), [a, b, d, c] = p; // a=HG b=HD c=BG d=BD
    const X = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const k2 = dot(X(a, d), c) / dot(X(b, d), c), k3 = dot(X(a, d), b) / dot(X(c, d), b), f2 = (.75 * Math.max(W, H)) ** 2;
    const len = k => (v => Math.sqrt((v[0] ** 2 + v[1] ** 2) / f2 + v[2] ** 2))(k);
    let r = len(b.map((v, i) => k2 * v - a[i])) / len(c.map((v, i) => k3 * v - a[i]));
    if (!(r > .08 && r < 12)) r = Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.hypot(c[0] - a[0], c[1] - a[1]);
    for (const s of [1 / Math.SQRT2, Math.SQRT2]) if (Math.abs(r / s - 1) < .07) r = s; // A4
    return r;
  }
  function solve(q, w, h) { // homographie sortie -> photo
    const A = [], src = [[0, 0], [w, 0], [w, h], [0, h]];
    src.forEach(([x, y], i) => { const u = q[i * 2], v = q[i * 2 + 1]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); });
    for (let i = 0; i < 8; i++) {
      let p = i; for (let r = i; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]];
      for (let r = 0; r < 8; r++) if (r !== i) { const f = A[r][i] / A[i][i]; if (f) for (let c = i; c < 9; c++) A[r][c] -= f * A[i][c]; }
    }
    return A.map((r, i) => r[8] / r[i]);
  }
  function warp(src, quad, max, fixed, fine) {
    const W0 = src.width, H0 = src.height, r = fixed || ratio(quad, W0, H0), P = quad.map((v, i) => v * (i % 2 ? H0 : W0));
    const side = (a, b) => Math.hypot(P[a * 2] - P[b * 2], P[a * 2 + 1] - P[b * 2 + 1]);
    let h = Math.max(side(0, 3), side(1, 2), Math.max(side(0, 1), side(3, 2)) / r), w = h * r;
    const k = Math.min(1, max / Math.max(w, h)); w = Math.max(8, Math.round(w * k)); h = Math.max(8, Math.round(h * k));
    // réduire d'abord la photo évite le crénelage des petits aperçus
    const S = k < .6 ? fit(src, Math.max(W0, H0) * k * 1.3) : src, W = S.width, H = S.height, s = pix(S).data; if (S !== src) free(S);
    const m = solve(quad.map((v, i) => v * (i % 2 ? H : W)), w, h), out = new ImageData(w, h), o = out.data;
    if (fine) { // rendu final : interpolation bicubique, plus nette sur les petits caractères
      const wt = new Float32Array(4 * 65); for (let i = 0; i <= 64; i++) { const t = i / 64; wt.set([((-.5 * t + 1) * t - .5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + .5) * t, (.5 * t - .5) * t * t], i * 4); }
      const n = W * 4; for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const X = x + .5, Y = y + .5, z = m[6] * X + m[7] * Y + 1, u = Math.max(1, Math.min(W - 2.01, (m[0] * X + m[1] * Y + m[2]) / z - .5)), v = Math.max(1, Math.min(H - 2.01, (m[3] * X + m[4] * Y + m[5]) / z - .5));
        const a = u | 0, b = v | 0, k = ((u - a) * 64 + .5 | 0) * 4, l = ((v - b) * 64 + .5 | 0) * 4, a0 = wt[k], a1 = wt[k + 1], a2 = wt[k + 2], a3 = wt[k + 3]; let r = 0, g = 0, c = 0, p = ((b - 1) * W + a - 1) * 4;
        for (let q = 0; q < 4; q++, p += n) { const f = wt[l + q]; r += f * (s[p] * a0 + s[p + 4] * a1 + s[p + 8] * a2 + s[p + 12] * a3); g += f * (s[p + 1] * a0 + s[p + 5] * a1 + s[p + 9] * a2 + s[p + 13] * a3); c += f * (s[p + 2] * a0 + s[p + 6] * a1 + s[p + 10] * a2 + s[p + 14] * a3); }
        o[i] = r; o[i + 1] = g; o[i + 2] = c; o[i + 3] = 255;
      }
      return out;
    }
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const X = x + .5, Y = y + .5, z = m[6] * X + m[7] * Y + 1;
      const u = Math.max(0, Math.min(W - 1.001, (m[0] * X + m[1] * Y + m[2]) / z - .5)), v = Math.max(0, Math.min(H - 1.001, (m[3] * X + m[4] * Y + m[5]) / z - .5));
      const a = u | 0, b = v | 0, f = u - a, g = v - b, p = (b * W + a) * 4, n = W * 4, A = (1 - f) * (1 - g), B = f * (1 - g), C = (1 - f) * g, D = f * g;
      o[i] = s[p] * A + s[p + 4] * B + s[p + n] * C + s[p + n + 4] * D;
      o[i + 1] = s[p + 1] * A + s[p + 5] * B + s[p + n + 1] * C + s[p + n + 5] * D;
      o[i + 2] = s[p + 2] * A + s[p + 6] * B + s[p + n + 2] * C + s[p + n + 6] * D;
      o[i + 3] = 255;
    }
    return out;
  }

  // --- Filtres ---------------------------------------------------------------
  function grid(d, w, h, cells, pct, floor) { // couleur du papier, cellule par cellule
    const M = Math.max(w, h), gw = Math.max(4, Math.min(cells, Math.round(w / M * cells))), gh = Math.max(4, Math.min(cells, Math.round(h / M * cells)));
    const G = [0, 1, 2].map(() => new Float32Array(gw * gh)), hist = new Uint32Array(256), step = Math.max(1, Math.round(M / 1000));
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) for (let c = 0; c < 3; c++) {
      hist.fill(0); let n = 0;
      for (let y = Math.floor(j * h / gh); y < (j + 1) * h / gh && y < h; y += step) for (let x = Math.floor(i * w / gw); x < (i + 1) * w / gw && x < w; x += step) { hist[d[(y * w + x) * 4 + c]]++; n++; }
      let k = 255, t = n * pct; while (k > 0 && (t -= hist[k]) > 0) k--; G[c][j * gw + i] = k;
    }
    const wide = (a, f) => { const o = new Float32Array(a.length); for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let v = a[j * gw + i]; for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) v = f(v, a[Math.max(0, Math.min(gh - 1, j + q)) * gw + Math.max(0, Math.min(gw - 1, i + p))]); o[j * gw + i] = v; } return o; };
    return { gw, gh, wide, G: G.map(a => { const m = wide(a, Math.max); let top = 0; for (const v of m) top = Math.max(top, v); for (let i = 0; i < m.length; i++) m[i] = Math.max(m[i], top * floor, 24); return m; }) };
  }
  const bil = (a, gw, gh, x, y) => { x = Math.max(0, Math.min(gw - 1.001, x)); y = Math.max(0, Math.min(gh - 1.001, y)); const i = x | 0, j = y | 0, f = x - i, g = y - j, p = j * gw + i; return (a[p] * (1 - f) + a[p + 1] * f) * (1 - g) + (a[p + gw] * (1 - f) + a[p + gw + 1] * f) * g; };
  // Un grand aplat de couleur (bandeau, photo) n'est pas du papier : on y prolonge la lumière du papier voisin.
  function fill({ G, gw, gh }) {
    const n = gw * gh, L = Array.from({ length: n }, (_, p) => G[0][p] + G[1][p] + G[2][p]), cut = [...L].sort((a, b) => b - a)[Math.floor(n * .3)];
    const med = a => a.sort((x, y) => x - y)[a.length >> 1], top = L.map((v, p) => p).filter(p => L[p] >= cut), ref = G.map(a => med(top.map(p => a[p] / L[p])));
    let bad = L.map((v, p) => { const r = ref.map((k, c) => G[c][p] / v / k); return Math.max(...r) - Math.min(...r) > .2; });
    const count = bad.filter(Boolean).length; if (!count || count > n * .7) return;
    while (bad.some(Boolean)) {
      const next = bad.slice();
      for (let p = 0; p < n; p++) if (bad[p]) {
        const i = p % gw, j = p / gw | 0, s = [0, 0, 0]; let k = 0;
        for (let y = Math.max(0, j - 1); y <= Math.min(gh - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(gw - 1, i + 1); x++) { const q = y * gw + x; if (!bad[q]) { k++; for (let c = 0; c < 3; c++) s[c] += G[c][q]; } }
        if (k) { for (let c = 0; c < 3; c++) G[c][p] = s[c] / k; next[p] = false; }
      }
      bad = next;
    }
  }
  // Deux échelles : la large donne la lumière générale, la fine suit les bords d'ombre et les plis.
  // La fine n'est suivie que si la couleur reste celle du papier, pour garder les aplats, tampons et logos.
  function paper(d, w, h) {
    const A = grid(d, w, h, 26, .15, .38); fill(A); const F = grid(d, w, h, 90, .3, .1), { gw, gh } = F; const S = A.G.map(a => blur(blur(a, A.gw, A.gh, 1), A.gw, A.gh, 1)), out = [0, 1, 2].map(() => new Float32Array(gw * gh)), W = new Float32Array(gw * gh);
    const st = (a, b, v) => { v = Math.max(0, Math.min(1, (v - a) / (b - a))); return v * v * (3 - 2 * v); };
    for (let j = 0, p = 0; j < gh; j++) for (let i = 0; i < gw; i++, p++) {
      const b = S.map(a => bil(a, A.gw, A.gh, (i + .5) * A.gw / gw - .5, (j + .5) * A.gh / gh - .5)), r = b.map((v, c) => F.G[c][p] / v), lo = Math.min(...r), hi = Math.max(...r), mid = (r[0] + r[1] + r[2]) / 3;
      W[p] = (1 - st(.1, .2, (hi - lo) / Math.max(mid, .1))) * st(.5, .66, mid); for (let c = 0; c < 3; c++) out[c][p] = b[c];
    }
    const K = blur(F.wide(W, Math.min), gw, gh, 1); for (let c = 0; c < 3; c++) for (let p = 0; p < K.length; p++) out[c][p] += K[p] * (F.G[c][p] - out[c][p]);
    return { G: out.map(a => blur(a, gw, gh, 1)), gw, gh };
  }
  function sharpen(L, w, h, k) { // accentue les traits sans réveiller le grain du papier
    const o = new Float32Array(L.length); o.set(L);
    for (let y = 1; y < h - 1; y++) for (let i = y * w + 1, e = i + w - 2; i < e; i++) { const D = L[i] - (L[i - 1] + L[i + 1] + L[i - w] + L[i + w] + .7 * (L[i - w - 1] + L[i - w + 1] + L[i + w - 1] + L[i + w + 1])) / 6.8, m = Math.abs(D); if (m > .012) o[i] = L[i] + k * D * Math.min(1, (m - .012) / .03); }
    return o;
  }
  function edges(d, w, h) { // efface le liseré de table resté au bord de la page
    const run = (n, m, st, sm) => { const D = Math.round(n * .014); for (let j = 0; j < m; j++) for (const s of [1, -1]) { const at = k => (j * sm + (s > 0 ? k : n - 1 - k) * st) * 4, dark = k => { const p = at(k); return Math.min(d[p], d[p + 1], d[p + 2]) < 246; }; let a = 0; while (a < 4 && !dark(a)) a++; if (a > 3) continue; let e = a; while (e <= D && dark(e)) e++; if (e > D) continue; for (let k = 0; k < e; k++) { const p = at(k); d[p] = d[p + 1] = d[p + 2] = 255; } } };
    run(w, h, 1, w); run(h, w, w, 1);
  }
  const FILTERS = [['magic', 'Net'], ['orig', 'Original'], ['light', 'Doux'], ['gray', 'Gris'], ['bw', 'Noir et blanc']];
  function filter(img, name, br = 0, ct = 0) {
    const d = img.data, w = img.width, h = img.height, N = w * h, T = new Uint8ClampedArray(256), C = 1 + ct / 100, B = br * .9;
    for (let i = 0; i < 256; i++) T[i] = (i - 128) * C + 128 + B;
    if (name === 'orig') { if (br || ct) for (let i = 0; i < d.length; i += 4) { d[i] = T[d[i]]; d[i + 1] = T[d[i + 1]]; d[i + 2] = T[d[i + 2]]; } return img; }
    const { G, gw, gh } = paper(d, w, h), X0 = new Int16Array(w), XF = new Float32Array(w), rows = G.map(() => new Float32Array(w));
    for (let x = 0; x < w; x++) { const g = Math.max(0, Math.min(gw - 1.001, (x + .5) * gw / w - .5)); X0[x] = g; XF[x] = g - X0[x]; }
    let L = new Float32Array(N); const mono = name === 'gray' || name === 'bw', big = Math.max(w, h) > 1300;
    for (let y = 0, i = 0, n = 0; y < h; y++) { // 1. on divise par la couleur du papier
      const g = Math.max(0, Math.min(gh - 1.001, (y + .5) * gh / h - .5)), y0 = g | 0, fy = g - y0;
      for (let c = 0; c < 3; c++) { const a = G[c], o = rows[c]; for (let x = 0; x < w; x++) { const p = y0 * gw + X0[x], fx = XF[x]; o[x] = 1 / ((a[p] * (1 - fx) + a[p + 1] * fx) * (1 - fy) + (a[p + gw] * (1 - fx) + a[p + gw + 1] * fx) * fy); } }
      for (let x = 0; x < w; x++, i += 4, n++) { const r = d[i] * rows[0][x], v = d[i + 1] * rows[1][x], b = d[i + 2] * rows[2][x]; L[n] = .3 * r + .59 * v + .11 * b; if (!mono) { d[i] = Math.min(255, r * 200); d[i + 1] = Math.min(255, v * 200); d[i + 2] = Math.min(255, b * 200); } }
    }
    const S = sharpen(L, w, h, name === 'light' ? .5 : big ? 1 : .6); // 2. netteté
    if (name === 'bw') { // 3. seuil local : garde le crayon clair, blanchit les fonds colorés
      const r = Math.max(6, Math.round(Math.max(w, h) / 90)), Q = L.map(v => v * v), m0 = blur(blur(L, w, h, Math.max(3, r >> 2)), w, h, Math.max(3, r >> 2)), m1 = blur(blur(L, w, h, r), w, h, r), m2 = blur(blur(Q, w, h, r), w, h, r), soft = big ? .05 : .09;
      for (let n = 0, i = 0; n < N; n++, i += 4) { const m = Math.min(1, m1[n]), sd = Math.sqrt(Math.max(0, m2[n] - m1[n] ** 2)), t = Math.max(.5, Math.min(m1[n] < .42 ? .4 : m * (.8 + .14 * Math.min(1, sd / .16)), m0[n] * .93)); d[i] = d[i + 1] = d[i + 2] = T[Math.max(0, Math.min(255, (S[n] - t + soft) / (2 * soft) * 255)) | 0]; }
    } else {
      const [lo, hi, ga, sat] = { magic: [.17, .9, 1.12, 1.18], light: [.03, .97, 1, 1.03], gray: [.12, .92, 1.08, 1] }[name], V = new Float32Array(512); for (let i = 0; i < 512; i++) V[i] = 255 * Math.max(0, Math.min(1, (i / 400 - lo) / (hi - lo))) ** ga;
      for (let n = 0, i = 0; n < N; n++, i += 4) {
        const y = Math.max(0, Math.min(1.2, S[n]));
        if (mono) d[i] = d[i + 1] = d[i + 2] = T[V[y * 400 | 0] | 0];
        else { const l = L[n], a = V[Math.max(0, Math.min(479, (y + (d[i] / 200 - l) * sat) * 400)) | 0], b = V[Math.max(0, Math.min(479, (y + (d[i + 1] / 200 - l) * sat) * 400)) | 0], c = V[Math.max(0, Math.min(479, (y + (d[i + 2] / 200 - l) * sat) * 400)) | 0]; const hi2 = Math.max(a, b, c), lo2 = Math.min(a, b, c), k = lo2 > 236 && hi2 - lo2 < 16 ? 255 - hi2 : 0; d[i] = T[Math.min(255, a + k) | 0]; d[i + 1] = T[Math.min(255, b + k) | 0]; d[i + 2] = T[Math.min(255, c + k) | 0]; }
      }
    }
    if (name !== 'light') edges(d, w, h);
    return img;
  }
  const toCanvas = img => { const c = canvas(img.width, img.height); ctx(c).putImageData(img, 0, 0); return c; };
  function rotate(c, rot) {
    rot = ((rot % 4) + 4) % 4; if (!rot) return c;
    const o = canvas(rot % 2 ? c.height : c.width, rot % 2 ? c.width : c.height), x = ctx(o);
    x.translate(o.width / 2, o.height / 2); x.rotate(rot * Math.PI / 2); x.drawImage(c, -c.width / 2, -c.height / 2); free(c); return o;
  }
  const copy = img => new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  // --- Papiers d'identité : dimensions réelles en mm, posés sur une page A4 ---
  const CARDS = { id1: [85.6, 54, 2], id2: [105, 74, 2], pass: [125, 88, 1], passo: [125, 176, 1], photo: [35, 45, 1] };
  function landscape(src, quad, kind) { // remet la carte dans le sens de sa largeur
    const r = ratio(quad, src.width, src.height), want = CARDS[kind][0] / CARDS[kind][1]; return (r > 1) === (want > 1) ? quad : [...quad.slice(6), ...quad.slice(0, 6)];
  }
  function cardLayout(card, n) { // position des faces en mm
    if (card.kind === 'photo') return Array.from({ length: 8 }, (_, i) => [26 + i % 4 * 41, 30 + (i >> 2) * 51, 35, 45]);
    const [w, h] = CARDS[card.kind], gap = 12, k = card.big ? Math.min(180 / w, (273 - gap * (n - 1)) / (h * n), 1.75) : 1, H = h * k * n + gap * (n - 1);
    return Array.from({ length: n }, (_, i) => [(210 - w * k) / 2, (297 - H) / 2 + i * (h * k + gap), w * k, h * k]);
  }
  function compose(faces, card, max) { // faces : canvas déjà redressés et filtrés
    const c = canvas(max / Math.SQRT2, max), x = ctx(c), m = c.width / 210; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
    cardLayout(card, faces.length).forEach(([a, b, w, h], i) => {
      x.save(); if (card.kind === 'id1') { x.beginPath(); x.roundRect(a * m, b * m, w * m, h * m, 3.2 * w / 85.6 * m); x.clip(); }
      x.drawImage(faces[i] || faces[0], a * m, b * m, w * m, h * m); x.restore(); if (card.kind === 'photo') { x.strokeStyle = '#bbb'; x.lineWidth = Math.max(1, m * .1); x.strokeRect(a * m, b * m, w * m, h * m); }
    });
    return c;
  }
  const quads = p => p.card?.verso ? [p.quad, p.card.verso] : [p.quad];
  function flats(srcs, p, max, fine) { // images redressées, avant filtre
    if (!p.card) return [warp(srcs[0], p.quad, max, 0, fine)];
    const [w, h] = CARDS[p.card.kind], q = quads(p); return q.map((Q, i) => warp(srcs[i], Q, max / 297 * Math.max(...cardLayout(p.card, q.length)[i].slice(2)), w / h, fine));
  }
  function finish(imgs, p, max, done) { // done : images déjà filtrées
    const f = imgs.map(i => toCanvas(done ? i : filter(i, p.filter, p.br, p.ct))); if (!p.card) return rotate(f[0], p.rot);
    const c = compose(f, p.card, max); f.forEach(free); return c;
  }

  // --- Annotations (coordonnées en fraction de la page) ---
  const font = px => `500 ${px}px Helvetica, Arial, sans-serif`;
  function drawMarks(x, W, H, marks) {
    for (const m of marks || []) {
      x.save(); x.fillStyle = x.strokeStyle = m.c;
      if (m.t === 'box') x.fillRect(Math.min(m.x, m.x + m.w) * W, Math.min(m.y, m.y + m.h) * H, Math.abs(m.w) * W, Math.abs(m.h) * H);
      else if (m.t === 'text') { x.font = font(m.s * W); x.textBaseline = 'top'; m.v.split('\n').forEach((l, i) => x.fillText(l, m.x * W, m.y * H + i * m.s * W * 1.25)); }
      else {
        if (m.t === 'hl') x.globalCompositeOperation = 'multiply'; x.lineWidth = m.s * W; x.lineCap = m.t === 'hl' ? 'butt' : 'round'; x.lineJoin = 'round'; x.beginPath();
        for (let i = 0; i < m.p.length; i += 2) x.lineTo(m.p[i] * W, m.p[i + 1] * H); if (m.p.length === 2) x.lineTo(m.p[0] * W + .5, m.p[1] * H); x.stroke();
      }
      x.restore();
    }
  }
  function textBox(m, W, H) { const x = ctx(textBox.c ||= canvas(1, 1)); x.font = font(m.s * W); const l = m.v.split('\n'); return [m.x, m.y, Math.max(...l.map(t => x.measureText(t).width)) / W, l.length * m.s * W * 1.25 / H]; }
  function stamp(c, text) { // mention de protection, répétée en diagonale
    const x = ctx(c), W = c.width, H = c.height, s = W * .026, t = text + '   '; x.save(); x.font = font(s); x.fillStyle = 'rgba(25,45,140,.3)'; x.translate(W / 2, H / 2); x.rotate(-Math.PI / 6);
    const w = x.measureText(t).width, D = Math.hypot(W, H) / 2; let k = 0; for (let y = -D; y < D; y += s * 3.4, k++) for (let a = -D - (k % 2) * w / 2; a < D; a += w) x.fillText(t, a, y); x.restore();
  }
  // livre ouvert : coupe un quadrilatère en deux pages, dans la perspective
  function split(q) {
    const m = solve(q, 1, 1), at = (x, y) => { const z = m[6] * x + m[7] * y + 1; return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z]; }, a = at(.5, 0), b = at(.5, 1);
    return [[q[0], q[1], ...a, ...b, q[6], q[7]], [...a, q[2], q[3], q[4], q[5], ...b]];
  }
  async function render(srcs, page, max = page.card ? 3300 : 3200) {
    const c = finish(await job('render', srcs.map(pix), { page: slim(page), max }), page, max, true);
    for (const s of page.sigs || []) { const i = new Image(); i.src = s.img; await i.decode(); const w = s.w * c.width; ctx(c).drawImage(i, s.x * c.width, s.y * c.height, w, w * i.height / i.width); }
    drawMarks(ctx(c), c.width, c.height, page.marks);
    return c;
  }
  // --- Travail en arrière-plan : l'écran reste fluide pendant le calcul ---
  const slim = p => ({ quad: p.quad, card: p.card, filter: p.filter, br: p.br, ct: p.ct });
  const JOBS = {
    detect: ([s], o) => detect(s, o.want),
    flats: (s, o) => flats(s, o.page, o.max),
    render: (s, o) => flats(s, o.page, o.max, true).map(i => filter(i, o.page.filter, o.page.br, o.page.ct))
  };
  let worker = null, seq = 0; const wait = new Map();
  function boot() {
    return worker ||= (async () => {
      if (typeof OffscreenCanvas === 'undefined') throw 0; const r = await fetch('scan.js'); if (!r.ok) throw 0;
      const w = new Worker(URL.createObjectURL(new Blob([await r.text(), '\nonmessage = e => Scan.serve(e.data);'], { type: 'text/javascript' })));
      w.onmessage = ({ data: m }) => { const p = wait.get(m.id); wait.delete(m.id); m.err ? p?.no(new Error(m.err)) : p?.ok(m.out); };
      w.onerror = e => { e.preventDefault(); worker = Promise.reject(0); worker.catch(() => {}); for (const p of wait.values()) p.no(null); wait.clear(); };
      return w;
    })();
  }
  async function job(name, imgs, o = {}) { // imgs : ImageData ; recours au calcul direct si le travailleur est refusé
    let w; try { w = await boot(); } catch { return JOBS[name](imgs, o); }
    try { return await new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no }); w.postMessage({ id, name, imgs, o }); }); }
    catch (e) { if (e) throw e; return JOBS[name](imgs, o); }
  }
  function serve({ id, name, imgs, o }) { try { const out = JOBS[name](imgs, o); postMessage({ id, out }, Array.isArray(out) && out[0]?.data ? out.map(i => i.data.buffer) : []); } catch (e) { postMessage({ id, err: String(e?.message || e) }); } }
  const find = async (src, want) => { const s = fit(src, 420), i = pix(s); free(s); return job('detect', [i], { want }); };
  return { job, serve, find, slim, pix, FILTERS, canvas, ctx, free, fit, load, jpeg, detect, convex, warp, filter, rotate, toCanvas, copy, render, CARDS, landscape, flats, finish, drawMarks, textBox, stamp, split };
})();
