// Lecture de fichiers existants : PDF (pdf.js) et QR codes (jsQR), sur l'appareil, chargés au premier usage.
const Read = (() => {
  const script = (src, ok) => ok() ? Promise.resolve() : new Promise((y, n) => { const s = document.createElement('script'); s.src = src; s.onload = y; s.onerror = () => n(new Error('chargement impossible')); document.head.append(s); });
  let worker = null;
  async function pdf(file, onPage) { // appelle onPage(canvas, i, total) pour chaque page
    await script('pdf-read.js', () => window.pdfjsLib);
    if (!worker) { const r = await fetch('pdf-read-worker.js'); if (!r.ok) throw new Error('chargement impossible'); worker = URL.createObjectURL(new Blob([await r.text()], { type: 'text/javascript' })); }
    pdfjsLib.GlobalWorkerOptions.workerSrc = worker;
    let d; const task = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
    try { d = await task.promise; } catch (e) { throw new Error(e?.name === 'PasswordException' ? 'ce PDF est protégé par un mot de passe' : 'PDF illisible'); }
    try {
      for (let i = 1; i <= d.numPages; i++) {
        const p = await d.getPage(i), v = p.getViewport({ scale: 1 }), c0 = p.getViewport({ scale: 2339 / Math.max(v.width, v.height) }), c = Scan.canvas(c0.width, c0.height), x = Scan.ctx(c);
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); await p.render({ canvasContext: x, viewport: c0 }).promise; await onPage(c, i, d.numPages); Scan.free(c); p.cleanup();
      }
    } finally { task.destroy(); }
  }
  async function qr(img) {
    await script('qr.js', () => window.jsQR);
    for (const m of [900, 1600, 500]) { const c = Scan.fit(img, m), r = jsQR(Scan.ctx(c).getImageData(0, 0, c.width, c.height).data, c.width, c.height); Scan.free(c); if (r?.data) return r.data; }
    return null;
  }
  return { pdf, qr };
})();
