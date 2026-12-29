// Reconnaissance de texte (Tesseract, français), exécutée sur l'appareil. Chargée seulement au premier usage.
const Ocr = (() => {
  let ready = null, report = () => {};
  async function grab(url, a, b) { // lecture avec progression
    const r = await fetch(url); if (!r.ok) throw new Error('chargement impossible');
    const rd = r.body.getReader(), parts = []; let n = 0; const tot = { 'ocr-core.js': 3954569, 'ocr-fra.json': 943000, 'ocr-worker.js': 111162 }[url];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; report('Préparation de la lecture', a + (b - a) * Math.min(1, n / tot)); }
    return new Blob(parts, { type: /js$/.test(url) ? 'text/javascript' : 'application/json' });
  }
  async function start() {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'ocr.js'; s.onload = ok; s.onerror = () => no(new Error('chargement impossible')); document.head.append(s); });
    const core = await grab('ocr-core.js', 0, .75), wk = await grab('ocr-worker.js', .75, .78), fra = JSON.parse(await (await grab('ocr-fra.json', .78, 1)).text());
    const data = Uint8Array.from(atob(fra[0].gz), c => c.charCodeAt(0));
    return Tesseract.createWorker([{ code: 'fra', data }], 1, {
      workerPath: URL.createObjectURL(wk), corePath: URL.createObjectURL(core) + '#.js', workerBlobURL: false, cacheMethod: 'none', errorHandler: () => {},
      logger: m => m.status === 'recognizing text' && report('Lecture du texte', m.progress)
    });
  }
  // Les traits de tableau gênent la lecture : on les efface sur une copie, jamais sur la page elle-même.
  async function unrule(blob) {
    const bmp = await createImageBitmap(blob), w = bmp.width, h = bmp.height, c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0); bmp.close(); const im = g.getImageData(0, 0, w, h), d = im.data, n = w * h, H = new Uint16Array(n), V = new Uint16Array(n);
    const dark = p => d[p * 4] * .3 + d[p * 4 + 1] * .59 + d[p * 4 + 2] * .11 < 170;
    for (let y = 0; y < h; y++) for (let x = 0, a = 0; x <= w; x++) if (x === w || !dark(y * w + x)) { if (x > a) H.fill(x - a, y * w + a, y * w + x); a = x + 1; }
    for (let x = 0; x < w; x++) for (let y = 0, a = 0; y <= h; y++) if (y === h || !dark(y * w + x)) { for (let q = a; q < y; q++) V[q * w + x] = y - a; a = y + 1; }
    const M = Math.max(w, h), long = M * .035, thin = Math.max(4, M * .005), hit = []; let nh = 0, nv = 0;
    for (let p = 0; p < n; p++) { if (H[p] > long && V[p] <= thin) { nh++; hit.push(p, 1); } else if (V[p] > long && H[p] <= thin) { nv++; hit.push(p, 0); } }
    if (nh < w * .5 || nv < h * .1) return blob; // pas de tableau : on lit la page telle quelle
    const white = p => { if (p >= 0 && p < n) d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = 255; };
    for (let i = 0; i < hit.length; i += 2) { const p = hit[i], s = hit[i + 1] ? w : 1; for (let k = -2; k <= 2; k++) { const q = p + k * s; if (k === 0 || q >= 0 && q < n && (hit[i + 1] ? V[q] : H[q]) <= thin) white(q); } }
    g.putImageData(im, 0, 0); return c.convertToBlob({ type: 'image/png' });
  }
  async function read(blob, w, h, onp) {
    try { if (self.OffscreenCanvas) blob = await unrule(blob); } catch { }
    report = onp || (() => {}); ready ||= start().catch(e => { ready = null; throw e; });
    const { data } = await (await ready).recognize(blob, { rotateAuto: false }, { text: true, blocks: true });
    const words = [], text = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs) {
      const ls = p.lines.map(l => l.words.filter(x => x.confidence > 30).map(x => { words.push([x.text, x.bbox.x0 / w, l.bbox.y0 / h, x.bbox.x1 / w, l.bbox.y1 / h].map(v => typeof v === 'number' ? +v.toFixed(4) : v)); return x.text; }).join(' ')).filter(Boolean);
      if (ls.length) text.push(ls.join('\n'));
    }
    return { text: text.join('\n\n'), words };
  }
  return { read };
})();
