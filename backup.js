// Sauvegarde et transfert : tous les documents dans un seul fichier .zip, lisible aussi sans l'appli.
const Backup = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder(), KINDS = { o: 'original.jpg', b: 'verso.jpg', r: 'page.jpg', w: 'texte.json' }, LIST = 'docuscan.json';
  const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  const crc = u => { let c = -1; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const rec = (sig, f) => { const n = f.reduce((s, x) => s + x[0], 4), v = new DataView(new ArrayBuffer(n)); v.setUint32(0, sig, true); let p = 4; for (const [w, x] of f) { w === 2 ? v.setUint16(p, x, true) : v.setUint32(p, x, true); p += w; } return new Uint8Array(v.buffer); };
  const safe = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 60) || 'scan';

  async function make(docs, blob, kv, step) { // les images restent des Blob : rien n'est chargé d'un coup en mémoire
    const out = [], dir = [], list = [], total = docs.reduce((s, d) => s + d.pages.length, 0); let at = 0, done = 0, files = 0;
    const add = async (name, b) => {
      const u = new Uint8Array(await b.arrayBuffer()), nm = enc.encode(name), c = crc(u), h = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, c], [4, u.length], [4, u.length], [2, nm.length], [2, 0]];
      dir.push(rec(0x02014b50, [[2, 20], ...h, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), nm); out.push(rec(0x04034b50, h), nm, b); at += 30 + nm.length + u.length; files++;
    };
    for (const [i, d] of docs.entries()) {
      const { saved, rev, local, ...row } = structuredClone(d), base = `${String(i + 1).padStart(3, '0')} ${safe(d.name)}`;
      for (const [j, p] of row.pages.entries()) {
        step(done++, total); delete p.a; delete p.n; p.f = {};
        for (const k in KINDS) { const b = await blob(d.pages[j], k); if (!b) continue; p.f[k] = `${base}/${String(j + 1).padStart(2, '0')} ${KINDS[k]}`; await add(p.f[k], b); }
        if (!p.f.r) throw new Error(`une page de « ${d.name} » est introuvable`);
      }
      list.push(row);
    }
    await add(LIST, new Blob([JSON.stringify({ app: 'DocuScan', v: 1, docs: list, kv })]));
    const sz = dir.reduce((s, x) => s + x.length, 0);
    return new Blob([...out, ...dir, rec(0x06054b50, [[2, 0], [2, 0], [2, files], [2, files], [4, sz], [4, at], [2, 0]])], { type: 'application/zip' });
  }

  const bad = () => new Error('ce fichier n’est pas une sauvegarde DocuScan complète');
  async function open(file) {
    const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer()), t0 = Math.max(0, file.size - 65557), t = await view(t0, file.size); let e = t.byteLength - 22;
    while (e >= 0 && t.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw bad();
    const n = t.getUint16(e + 10, true), size = t.getUint32(e + 12, true), off = t.getUint32(e + 16, true), v = await view(off, off + size), map = new Map(); let p = 0;
    if (v.byteLength !== size) throw bad();
    for (let i = 0; i < n; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw bad(); const nl = v.getUint16(p + 28, true);
      map.set(dec.decode(new Uint8Array(v.buffer, p + 46, nl)), { m: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true), size: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) });
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    const read = async (name, type) => {
      const f = map.get(name); if (!f || f.m) throw bad(); const h = await view(f.at, f.at + 30); if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw bad();
      const a = f.at + 30 + h.getUint16(26, true) + h.getUint16(28, true), u = new Uint8Array(await file.slice(a, a + f.size).arrayBuffer()); if (u.length !== f.size || crc(u) !== f.crc) throw bad();
      return new Blob([u], { type });
    };
    let info; try { info = JSON.parse(await (await read(LIST)).text()); } catch { throw bad(); }
    if (info?.app !== 'DocuScan' || !Array.isArray(info.docs)) throw bad();
    return { info, read };
  }
  // Un document déjà présent et aussi récent n'est pas touché. Un document n'apparaît qu'une fois toutes ses pages copiées.
  async function restore(file, store, step) {
    const { info, read } = await open(file), total = info.docs.reduce((s, d) => s + d.pages.length, 0); let done = 0, added = 0, same = 0;
    for (const d of info.docs) {
      const old = store.docs.get(d.id); if (old && old.updated >= d.updated) { same++; done += d.pages.length; continue; }
      for (const p of d.pages) { step(done++, total); const f = p.f || {}; delete p.f; p.a = {}; p.n = {}; for (const k in KINDS) if (f[k]) await store.setBlob(p, k, await read(f[k], k === 'w' ? 'application/json' : 'image/jpeg')); }
      await store.adopt(d); added++;
    }
    for (const [k, v] of Object.entries(info.kv || {})) if (v != null && await store.kv(k) == null) await store.setKv(k, v);
    return { added, same };
  }
  return { make, restore };
})();
