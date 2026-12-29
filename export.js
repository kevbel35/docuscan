// Fabrication des fichiers : PDF (avec texte invisible sélectionnable) et ZIP, sans bibliothèque.
const Export = (() => {
  const enc = new TextEncoder();
  const bin = s => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
  const WIN = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153, 'œ': 156, 'Œ': 140, 'Ÿ': 159 };
  const esc = s => [...s].map(c => { const k = WIN[c] || c.charCodeAt(0); return k > 255 || k < 32 ? '?' : (c === '(' || c === ')' || c === '\\' ? '\\' : '') + String.fromCharCode(k); }).join('');
  let meter;
  const width = s => { meter ||= document.createElement('canvas').getContext('2d'); meter.font = '100px Helvetica, Arial, sans-serif'; return meter.measureText(s).width / 100; };
  // pages : [{jpg:Uint8Array, w, h, words:[[texte,x0,y0,x1,y1] en 0..1]}]
  // --- chiffrement AES-256 (PDF 2.0, révision 6)
  const S = crypto.subtle, cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
  const rnd = n => crypto.getRandomValues(new Uint8Array(n)), hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  const aes = async (key, iv, data, pad) => { const k = await S.importKey('raw', key, 'AES-CBC', false, ['encrypt']), o = new Uint8Array(await S.encrypt({ name: 'AES-CBC', iv }, k, data)); return pad ? o : o.subarray(0, data.length); };
  async function hash(pw, salt, u) {
    let K = new Uint8Array(await S.digest('SHA-256', cat(pw, salt, u))), E = [0];
    for (let i = 0; i < 64 || E[E.length - 1] > i - 32; i++) {
      const one = cat(pw, K, u), all = new Uint8Array(one.length * 64); for (let j = 0; j < 64; j++) all.set(one, j * one.length);
      E = await aes(K.slice(0, 16), K.slice(16, 32), all); let m = 0; for (let j = 0; j < 16; j++) m += E[j];
      K = new Uint8Array(await S.digest(['SHA-256', 'SHA-384', 'SHA-512'][m % 3], E));
    }
    return K.slice(0, 32);
  }
  async function lock(password) {
    const pw = enc.encode(password.normalize('NFKC')).slice(0, 127), own = rnd(24), key = rnd(32), z = new Uint8Array(16), no = new Uint8Array(0);
    const a = rnd(8), b = rnd(8), c = rnd(8), d = rnd(8), U = cat(await hash(pw, a, no), a, b), UE = await aes(await hash(pw, b, no), z, key), O = cat(await hash(own, c, U), c, d), OE = await aes(await hash(own, d, U), z, key);
    const Perms = await aes(key, z, cat(new Uint8Array([252, 255, 255, 255, 255, 255, 255, 255, 84, 97, 100, 98]), rnd(4)));
    return { dict: `<< /Filter /Standard /V 5 /R 6 /Length 256 /CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF /P -4 /U <${hex(U)}> /UE <${hex(UE)}> /O <${hex(O)}> /OE <${hex(OE)}> /Perms <${hex(Perms)}> >>`, enc: async v => { const iv = rnd(16); return cat(iv, await aes(key, iv, v, true)); } };
  }
  async function pdf(pages, { format = 'a4', title = '', password = '' } = {}) {
    const L = password ? await lock(password) : null, seal = async b => L ? L.enc(b) : b;
    const parts = [], off = []; let len = 0;
    const add = v => { const b = typeof v === 'string' ? bin(v) : v; parts.push(b); len += b.length; };
    const obj = (n, head, stream) => { off[n] = len; add(`${n} 0 obj\n${head}\n`); if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); } add('endobj\n'); };
    add(`%PDF-${L ? '2.0' : '1.4'}\n`); add('%\xE2\xE3\xCF\xD3\n');
    const kids = pages.map((_, i) => `${5 + i * 3} 0 R`).join(' ');
    const ti = new Uint8Array(2 + title.length * 2); ti.set([254, 255]); for (let i = 0; i < title.length; i++) { ti[2 + i * 2] = title.charCodeAt(i) >> 8; ti[3 + i * 2] = title.charCodeAt(i) & 255; }
    const utf = `<${hex(await seal(ti))}>`;
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); obj(4, `<< /Title ${utf} /Creator <${hex(await seal(bin('DocuScan')))}> >>`);
    for (const [i, p] of pages.entries()) {
      const n = 5 + i * 3, land = p.w > p.h; let W, H, w, h, x = 0, y = 0;
      if (format === 'fit') { const k = 842 / Math.max(p.w, p.h); W = w = p.w * k; H = h = p.h * k; }
      else { [W, H] = land ? [841.89, 595.28] : [595.28, 841.89]; const k = Math.min(W / p.w, H / p.h); w = p.w * k; h = p.h * k; x = (W - w) / 2; y = (H - h) / 2; }
      const f = v => v.toFixed(2); let s = `q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(y)} cm /I Do Q\n`;
      if (p.words?.length) {
        s += 'BT 3 Tr\n';
        for (const [t, x0, y0, x1, y1] of p.words) { const fs = Math.max(2, (y1 - y0) * h), tw = width(t) * fs || 1; s += `/F ${f(fs)} Tf ${f(Math.max(10, Math.min(400, (x1 - x0) * w / tw * 100)))} Tz 1 0 0 1 ${f(x + x0 * w)} ${f(y + (1 - y1) * h + fs * .18)} Tm (${esc(t)} ) Tj\n`; }
        s += 'ET\n';
      }
      const c = await seal(bin(s)), jpg = p.jpg && await seal(p.jpg);
      obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /XObject << /I ${n + 1} 0 R >> /Font << /F 3 0 R >> >> /Contents ${n + 2} 0 R >>`);
      if (p.bits) { const z = await seal(p.bits); obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode /Length ${z.length} >>`, z); } else obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg);
      obj(n + 2, `<< /Length ${c.length} >>`, c);
    }
    if (L) obj(off.length, L.dict);
    const at = len, N = off.length, id = hex(rnd(16)); add(`xref\n0 ${N}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${N} /Root 1 0 R /Info 4 0 R${L ? ` /Encrypt ${N - 1} 0 R` : ''} /ID [<${id}> <${id}>] >>\nstartxref\n${at}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }
  const T = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
  function zip(files) { // [{name, data}]
    const out = [], dir = []; let at = 0;
    const rec = (sig, xs) => { const b = new DataView(new ArrayBuffer(4 + xs.reduce((s, x) => s + x[0], 0))); b.setUint32(0, sig, true); let o = 4; for (const [n, v] of xs) { n === 2 ? b.setUint16(o, v, true) : b.setUint32(o, v, true); o += n; } return new Uint8Array(b.buffer); };
    for (const f of files) {
      const n = enc.encode(f.name), c = crc(f.data), z = f.data.length, com = [[2, 20], [2, 2048], [2, 0], [2, 0], [2, 33], [4, c], [4, z], [4, z], [2, n.length], [2, 0]];
      const h = rec(0x04034b50, com); out.push(h, n, f.data); dir.push(rec(0x02014b50, [[2, 20], ...com, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), n); at += h.length + n.length + z;
    }
    const sz = dir.reduce((s, d) => s + d.length, 0);
    return new Blob([...out, ...dir, rec(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, sz], [4, at], [2, 0]])], { type: 'application/zip' });
  }
  function docx(pages, title) { // texte reconnu -> Word modifiable
    const x = s => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''), H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const para = (t, brk) => `<w:p>${brk ? '<w:pPr><w:pageBreakBefore/></w:pPr>' : ''}` + t.split('\n').map((l, i) => `<w:r>${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${x(l)}</w:t></w:r>`).join('') + '</w:p>';
    const body = pages.map((t, i) => (t || ' ').split('\n\n').map((p, j) => para(p, i && !j)).join('')).join('');
    const f = { '[Content_Types].xml': `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
      '_rels/.rels': `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      'word/_rels/document.xml.rels': `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      'word/styles.xml': `${H}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="fr-FR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
      'word/document.xml': `${H}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>` };
    return new Blob([zip(Object.entries(f).map(([name, s]) => ({ name, data: enc.encode(s) })))], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }
  async function bits(img) { // page noir et blanc -> 1 bit par point : net et très léger
    if (typeof CompressionStream === 'undefined') return null; const { data: d, width: w, height: h } = img, row = (w + 7) >> 3, o = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 1] > 127) o[y * row + (x >> 3)] |= 128 >> (x & 7);
    return new Uint8Array(await new Response(new Blob([o]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  }
  // --- tableau reconnu -> cellules : lignes par hauteur, colonnes par les vides verticaux
  function table(words) {
    const W = words.map(([t, x0, y0, x1, y1]) => ({ t, x0, x1, y: (y0 + y1) / 2, h: y1 - y0 })).filter(w => /[^|_\-—–\[\]]/.test(w.t)).sort((a, b) => a.y - b.y), lines = []; if (!W.length) return [];
    const hs = W.map(w => w.h).sort((a, b) => a - b), H = hs[hs.length >> 1];
    for (const w of W) { const l = lines.at(-1); if (l && Math.abs(w.y - l.y) < H * .55) { l.w.push(w); l.y = l.w.reduce((s, v) => s + v.y, 0) / l.w.length; } else lines.push({ y: w.y, w: [w] }); }
    for (const l of lines) { l.w.sort((a, b) => a.x0 - b.x0); l.c = []; for (const w of l.w) { const c = l.c.at(-1); if (c && w.x0 - c.x1 < H * .75) { c.t += ' ' + w.t; c.x1 = Math.max(c.x1, w.x1); } else l.c.push({ ...w }); } }
    const multi = lines.filter(l => l.c.length > 1), N = 1000, occ = new Uint16Array(N + 1); if (!multi.length) return lines.map(l => l.c.map(c => c.t));
    for (const l of multi) for (const c of l.c) for (let i = Math.max(0, c.x0 * N | 0); i <= Math.min(N, c.x1 * N); i++) occ[i]++;
    const cut = [], lim = Math.floor(multi.length * .08); let a = -1, seen = false; for (let i = 0; i <= N; i++) { if (occ[i] <= lim) { if (a < 0) a = i; } else { if (a >= 0 && seen && i - a > 4) cut.push((a + i) / 2 / N); a = -1; seen = true; } }
    return lines.map(l => { const r = Array(cut.length + 1).fill(''); for (const c of l.c) { const m = l.c.length === 1 ? c.x0 : (c.x0 + c.x1) / 2; let k = 0; while (k < cut.length && m > cut[k]) k++; r[k] += (r[k] ? ' ' : '') + c.t; } return r; });
  }
  function xlsx(sheets) { // [[cellules]] par page
    const x = s => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''), H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006';
    const col = i => (i > 25 ? String.fromCharCode(64 + (i / 26 | 0)) : '') + String.fromCharCode(65 + i % 26), num = s => { s = s.trim(); if (/^-?(0|[1-9]\d{0,2}([ \u00a0]\d{3})+|[1-9]\d{0,10})(,\d+)?$/.test(s)) return s.replace(/[ \u00a0]/g, '').replace(',', '.'); return /^-?(0|[1-9]\d{0,10})\.\d+$/.test(s) ? s : null; };
    const f = { '[Content_Types].xml': `${H}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
      '_rels/.rels': `${H}<Relationships xmlns="${P}/relationships"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': `${H}<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${sheets.map((_, i) => `<sheet name="Page ${i + 1}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `${H}<Relationships xmlns="${P}/relationships">${sheets.map((_, i) => `<Relationship Id="r${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` };
    sheets.forEach((rows, i) => { const n = Math.max(1, ...rows.map(r => r.length)), wd = Array.from({ length: n }, (_, c) => Math.min(60, Math.max(8, ...rows.map(r => (r[c] || '').length + 2))));
      f[`xl/worksheets/sheet${i + 1}.xml`] = `${H}<worksheet xmlns="${M}"><cols>${wd.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((t, c) => { if (!t) return ''; const v = num(t), a = col(c) + (y + 1); return v != null ? `<c r="${a}"><v>${v}</v></c>` : `<c r="${a}" t="inlineStr"><is><t xml:space="preserve">${x(t)}</t></is></c>`; }).join('')}</row>`).join('')}</sheetData></worksheet>`; });
    return new Blob([zip(Object.entries(f).map(([name, s]) => ({ name, data: enc.encode(s) })))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  return { pdf, zip, docx, xlsx, table, bits };
})();
