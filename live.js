// Caméra en direct : contour de la feuille, déclenchement automatique, plusieurs pages à la suite.
const Live = (() => {
  const $ = id => document.getElementById(id); let S = null, blocked = false;
  (async () => { try { const p = window.claude?.use && await claude.use('permissions'); if (p && await p.state?.('camera') === 'unavailable') blocked = true; } catch {} })();
  const usable = () => !blocked && !!navigator.mediaDevices?.getUserMedia;
  // o : { want, multi, title, face, onShot(canvas), onDone(), onClose() }
  async function open(o) {
    stop(); const me = S = { ...o, auto: $('live-auto').checked, q: null, show: null, since: 0, armed: true, count: 0, shots: Promise.resolve() };
    $('live-t').textContent = o.title; $('live-done').hidden = true; $('live-off').hidden = true; $('live-thumb').hidden = true; $('live-auto').parentElement.hidden = !!o.face; $('live-shot').disabled = true; msg('Ouverture de la caméra…'); draw();
    try { await start(me, o.face ? { facingMode: 'user' } : { facingMode: { ideal: 'environment' } }); }
    catch (e) { if (S !== me) return; if (e?.name === 'NotAllowedError') blocked = true; msg(''); $('live-off').hidden = false; $('live-why').textContent = e?.name === 'NotFoundError' ? 'Aucune caméra trouvée sur cet appareil.' : e?.name === 'NotReadableError' ? 'La caméra est déjà utilisée par une autre application.' : 'La caméra en direct n’est pas disponible ici.'; }
  }
  async function start(me, pick) {
    me.stream?.getTracks().forEach(t => t.stop());
    const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...pick, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    if (S !== me) return st.getTracks().forEach(t => t.stop());
    me.stream = st; me.track = st.getVideoTracks()[0]; const v = $('live-v'); v.srcObject = st; v.classList.toggle('mirror', !!me.face); await v.play();
    const cap = me.track.getCapabilities?.() || {}; $('live-torch').hidden = !cap.torch; me.torch = false; $('live-torch').ariaPressed = 'false';
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); me.cams = cams; $('live-flip').hidden = cams.length < 2;
    $('live-shot').disabled = false; msg(me.face ? 'Regarde l’objectif, fond clair et uni' : 'Cadre la feuille'); if (!me.face && !me.looping) loop(me); frame();
  }
  const msg = t => { $('live-msg').textContent = t; $('live-msg').hidden = !t; };
  function stop() { if (!S) return; S.stream?.getTracks().forEach(t => t.stop()); $('live-v').srcObject = null; S = null; }
  const gap = (a, b) => { let m = 0; for (let i = 0; i < 8; i += 2) m = Math.max(m, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1])); return m; };
  async function loop(me) {
    me.looping = true; const v = $('live-v'), c = Scan.canvas(1, 1); let lost = 0;
    while (S === me) {
      if (!v.videoWidth || document.hidden || me.busy) { await new Promise(r => setTimeout(r, 200)); continue; }
      const k = 340 / Math.max(v.videoWidth, v.videoHeight); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); Scan.ctx(c).drawImage(v, 0, 0, c.width, c.height);
      const t0 = performance.now(); let q = null; try { q = await Scan.job('detect', [Scan.pix(c)], { want: me.want }); } catch {} if (S !== me) return; const now = performance.now();
      if (!q) { if (++lost > 1) { me.q = null; me.since = 0; me.hits = 0; if (lost > 2) me.armed = true; msg('Cadre la feuille'); } }
      else {
        lost = 0; const still = me.q && gap(me.q, q) < .02; if (!still) { me.since = now; me.hits = 0; } me.hits++; me.q = q; if (me.last && gap(me.last, q) > .12) me.armed = true;
        const full = me.want ? .06 : .14, area = Math.abs((q[0] - q[4]) * (q[3] - q[7]) - (q[2] - q[6]) * (q[1] - q[5])) / 2;
        if (area < full) msg('Rapproche-toi'); else if (!me.armed) msg('Page prise. Passe à la suivante.'); else if (!me.auto) msg('Feuille trouvée'); else { msg('Ne bouge plus…'); if (me.hits > 2 && now - me.since > 850) await shot(); }
      }
      await new Promise(r => setTimeout(r, Math.max(30, 140 - (now - t0))));
    }
  }
  const view = () => { const s = $('live-stage'), v = $('live-v'), W = s.clientWidth, H = s.clientHeight, w = v.videoWidth || 3, h = v.videoHeight || 4, k = Math.min(W / w, H / h); return [(W - w * k) / 2, (H - h * k) / 2, w * k, h * k]; };
  let raf = 0; function frame() { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (S) { draw(); frame(); } }); }
  function draw() { // le contour glisse vers la dernière position trouvée
    const e = $('live-edge'); if (!S?.q) { if (S) S.show = null; e.setAttribute('d', ''); return; }
    S.show = S.show && gap(S.show, S.q) < .4 ? S.show.map((v, i) => v + (S.q[i] - v) * .28) : [...S.q]; const [x, y, w, h] = view(), p = S.show;
    e.setAttribute('d', 'M' + [0, 1, 2, 3].map(i => `${(x + p[i * 2] * w).toFixed(1)} ${(y + p[i * 2 + 1] * h).toFixed(1)}`).join('L') + 'Z'); e.classList.toggle('ok', S.armed);
  }
  async function grab(me) { // photo pleine résolution si l'appareil le permet, sinon l'image de la vidéo
    const v = $('live-v');
    if (window.ImageCapture && !me.torch) try { const b = await Promise.race([new ImageCapture(me.track).takePhoto(), new Promise((_, n) => setTimeout(() => n(0), 2500))]), i = await Scan.load(b); if (i.naturalWidth * i.naturalHeight > v.videoWidth * v.videoHeight * 1.05) return Scan.fit(i, 3800); } catch {}
    const c = Scan.canvas(v.videoWidth, v.videoHeight); Scan.ctx(c).drawImage(v, 0, 0); return c;
  }
  async function shot() {
    const me = S; if (!me?.track || me.busy) return; me.busy = true; $('live-shot').disabled = true; const f = $('live-flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); navigator.vibrate?.(30);
    try {
      const c = await grab(me); if (S !== me) return; me.last = me.q; me.armed = false; me.since = 0;
      if (!me.multi) { const go = me.onShot; stop(); return go(c); }
      const t = Scan.fit(c, 160); $('live-thumb').src = t.toDataURL('image/jpeg', .7); Scan.free(t); $('live-thumb').hidden = false; me.count++; $('live-done').hidden = false; $('live-done').textContent = `Terminer (${me.count})`; me.shots = me.shots.then(() => me.onShot(c)).catch(e => { me.fail = e; });
    } catch { msg('Photo ratée, réessaie.'); } finally { me.busy = false; if (S === me) $('live-shot').disabled = false; }
  }
  async function end(done) { const me = S; if (!me) return; const { shots, count } = me; stop(); if (count) { await me.onDone(shots, () => me.fail); } else me.onClose(); }
  $('live-shot').onclick = shot; $('live-done').onclick = () => end(); $('live-back').onclick = () => end();
  $('live-auto').onchange = e => { if (S) { S.auto = e.target.checked; S.since = performance.now(); } Store.setKv('auto', e.target.checked); };
  $('live-torch').onclick = async () => { S.torch = !S.torch; try { await S.track.applyConstraints({ advanced: [{ torch: S.torch }] }); $('live-torch').ariaPressed = String(S.torch); } catch { S.torch = false; } };
  $('live-flip').onclick = async () => { const me = S, id = me.track.getSettings().deviceId, i = me.cams.findIndex(c => c.deviceId === id); try { await start(me, { deviceId: { exact: me.cams[(i + 1) % me.cams.length].deviceId } }); } catch { start(me, {}).catch(() => {}); } };
  // iOS coupe la caméra quand l'appli passe en arrière-plan : on la rouvre au retour.
  document.addEventListener('visibilitychange', () => { const me = S; if (!document.hidden && me?.track && (me.track.readyState === 'ended' || me.track.muted || $('live-v').paused)) start(me, { deviceId: { ideal: me.track.getSettings().deviceId } }).catch(() => { if (S === me) { msg(''); $('live-off').hidden = false; $('live-why').textContent = 'La caméra s’est arrêtée. Reviens en arrière et relance « Scanner ».'; } }); });
  return { open, stop, usable, get on() { return !!S; } };
})();
