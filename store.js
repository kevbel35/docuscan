// Rangement : d'abord sur l'appareil (IndexedDB), puis copie dans l'espace privé du compte Claude quand il est disponible.
const Store = (() => {
  const docs = new Map(), mem = new Map(); // mem : secours si IndexedDB est refusé
  let idb = null, cloud = null, onchange = () => {}, state = 'local', timer = 0, running = false, again = false, tomb = [], busy = () => false, volatile = false;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const KINDS = ['o', 'b', 'r', 'w']; // o : photo d'origine, b : verso, r : page finie, w : texte reconnu (JSON)
  const TYPE = { o: 'image/jpeg', b: 'image/jpeg', r: 'image/jpeg', w: 'application/json' };

  const open = () => new Promise((ok, no) => {
    const q = indexedDB.open('docuscan', 1);
    q.onupgradeneeded = () => { q.result.createObjectStore('docs'); q.result.createObjectStore('blobs'); q.result.createObjectStore('kv'); };
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); setTimeout(() => no(new Error('délai')), 4000);
  });
  const run = (st, mode, f) => idb ? new Promise((ok, no) => { const t = idb.transaction(st, mode), r = f(t.objectStore(st)); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }) : null;
  const get = (st, k) => idb ? run(st, 'readonly', s => s.get(k)) : Promise.resolve(mem.get(st + k));
  const put = (st, k, v) => idb ? run(st, 'readwrite', s => s.put(v, k)) : Promise.resolve(void mem.set(st + k, v));
  const del = (st, k) => idb ? run(st, 'readwrite', s => s.delete(k)) : Promise.resolve(void mem.delete(st + k));

  async function init(o) {
    onchange = o.onchange; busy = o.busy;
    try { idb = await open(); for (const d of await run('docs', 'readonly', s => s.getAll())) docs.set(d.id, d); tomb = await get('kv', 'tomb') || []; } catch { idb = null; volatile = true; }
    connect();
  }
  async function connect() {
    if (!window.claude?.use) return;
    try {
      const [db, assets, user] = await Promise.all(['db', 'assets', 'user'].map(n => claude.use(n)));
      const id = user && await user.id(); if (!db || !assets || !id) return;
      const col = db.collection('data/users/' + id); state = 'sync'; onchange('state');
      col.onSnapshot(s => { if (s.metadata.fromCache || s.metadata.hasPendingWrites) return; const first = !cloud; cloud = { col, assets }; merge(s.docs); if (first) sync(); }, () => { cloud = null; state = 'local'; onchange('state'); });
    } catch { /* on reste sur l'appareil */ }
  }
  const dirty = d => !d.local && d.rev !== d.saved; // local : l'utilisateur ne veut pas de copie en ligne
  const used = () => new Set([...docs.values()].flatMap(d => d.pages.flatMap(ids)));
  async function merge(rows) {
    const seen = new Set(); let ch = false;
    for (const r of rows) {
      seen.add(r.id); if (tomb.some(t => t.id === r.id)) continue;
      const v = r.data(), d = docs.get(r.id);
      if (d && (dirty(d) || v.updated <= d.updated)) continue;
      if (busy(r.id)) continue;
      const n = { ...structuredClone(v), id: r.id, rev: 0, saved: 0 };
      for (const p of n.pages) {
        p.n = {}; const old = d?.pages.find(x => x.id === p.id);
        for (const k of KINDS) if (old && old.a?.[k] !== p.a?.[k]) await del('blobs', p.id + k).catch(() => {});
      }
      docs.set(r.id, n); put('docs', r.id, n).catch(() => {}); ch = true;
    }
    const known = [...docs.values()].filter(d => d.saved != null).length;
    if (rows.length || known < 2) for (const d of [...docs.values()]) if (!d.local && d.saved != null && !dirty(d) && !seen.has(d.id) && !busy(d.id)) { await forget(d); ch = true; } // supprimé depuis un autre appareil
    if (ch) onchange('docs');
  }
  async function forget(d) { docs.delete(d.id); await del('docs', d.id).catch(() => {}); for (const p of d.pages) for (const k of KINDS) await del('blobs', p.id + k).catch(() => {}); }
  const row = d => ({ name: d.name, created: d.created, updated: d.updated, folder: d.folder || '', pages: d.pages.map(({ n, ...p }) => p) });

  function schedule(ms = 1200) { clearTimeout(timer); if (cloud) timer = setTimeout(sync, ms); }
  async function sync() {
    if (!cloud) return; if (running) { again = true; return; } running = true;
    state = 'sync'; onchange('state');
    const { col, assets } = cloud;
    try {
      for (const t of [...tomb]) {
        if (t.id) await col.doc(t.id).delete();
        for (const a of t.a) await assets.delete(a).catch(() => {});
        tomb = tomb.filter(x => x !== t); await put('kv', 'tomb', tomb);
      }
      for (const d of [...docs.values()]) {
        if (!dirty(d)) continue; const rev = d.rev, old = [];
        for (const p of [...d.pages]) for (const k of KINDS) {
          const n = p.n?.[k]; if (!n) continue;
          const b = await get('blobs', p.id + k); if (!b) continue;
          const up = await assets.upload(b, { type: TYPE[k] });
          p.a ||= {}; if (p.a[k]) old.push(p.a[k]); p.a[k] = up.id; if (p.n[k] === n) p.n[k] = 0;
        }
        if (docs.get(d.id) !== d) { const u = used(); for (const p of d.pages) for (const a of ids(p)) if (!u.has(a)) await assets.delete(a).catch(() => {}); continue; }
        await col.doc(d.id).set(JSON.parse(JSON.stringify(row(d)))); d.saved = rev; await put('docs', d.id, d);
        for (const a of old) await assets.delete(a).catch(() => {});
      }
      state = 'cloud';
    } catch (e) { state = /quota/.test(e?.code) ? 'full' : 'error'; if (state === 'error') schedule(30000); }
    running = false; onchange('state'); if (again) { again = false; schedule(300); }
  }

  async function save(d) { d.updated = Date.now(); d.rev = (d.rev || 0) + 1; docs.set(d.id, d); try { await put('docs', d.id, d); } finally { schedule(); } }
  async function adopt(d) { d.rev = 1; delete d.saved; delete d.local; await put('docs', d.id, d); docs.set(d.id, d); schedule(); } // document venu d'une sauvegarde
  async function setBlob(p, k, b) { p.n ||= {}; p.n[k] = Date.now(); await put('blobs', p.id + k, b); }
  async function blob(p, k) {
    const b = await get('blobs', p.id + k); if (b) return b;
    if (!p.a?.[k]) return null;
    const r = await fetch('/_blob/' + p.a[k]); if (!r.ok) throw new Error('page introuvable');
    const v = await r.blob(); put('blobs', p.id + k, v).catch(() => {}); return v;
  }
  const bury = async t => { tomb.push(t); await put('kv', 'tomb', tomb).catch(() => {}); schedule(300); };
  const ids = p => Object.values(p.a || {}).filter(Boolean);
  async function remove(d) { await forget(d); if (d.saved != null || d.pages.some(p => ids(p).length)) await bury({ id: d.id, a: d.pages.flatMap(ids) }); }
  async function removePage(d, p) { d.pages = d.pages.filter(x => x !== p); await save(d); for (const k of KINDS) await del('blobs', p.id + k).catch(() => {}); if (ids(p).length) await bury({ a: ids(p) }); }
  async function dropText(p) { p.q = ''; if (p.n) p.n.w = 0; const a = p.a?.w; if (a) { delete p.a.w; await bury({ a: [a] }); } await del('blobs', p.id + 'w').catch(() => {}); }
  async function moved(d) { docs.delete(d.id); await del('docs', d.id).catch(() => {}); if (d.saved != null) await bury({ id: d.id, a: [] }); } // ses pages vivent maintenant dans un autre document
  async function setLocal(d, on) {
    if (on) { for (const p of d.pages) for (const k of KINDS) await blob(p, k); const a = d.pages.flatMap(ids); for (const p of d.pages) p.a = {}; d.local = true; delete d.saved; await save(d); await bury({ id: d.id, a }); }
    else { delete d.local; for (const p of d.pages) { p.n = {}; for (const k of KINDS) if (await get('blobs', p.id + k)) p.n[k] = Date.now(); } await save(d); }
  }
  async function clone(p) { // copie une page et ses images
    const c = { ...structuredClone(p), id: uid(), a: {}, n: {} }; for (const k of KINDS) { const b = await blob(p, k); if (b) await setBlob(c, k, b); } return c;
  }
  return { adopt, moved, setLocal, clone, init, docs, uid, save, setBlob, blob, remove, removePage, dropText, retry: () => sync(), get state() { return state; }, get volatile() { return volatile; }, kv: k => get('kv', k).catch(() => null), setKv: (k, v) => put('kv', k, v).catch(() => {}) };
})();
