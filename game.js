// ================================================================
//  WHACK A MOLE — PewPlay
//  @bg #2d4a1e
//  @accent #f2b632
//  @files art.js
//  Prato con nove buche in prospettiva. Talpe normali, talpe con
//  l'elmetto (due colpi), talpe d'oro (bonus) e coniglietti da non
//  colpire. Martello di legno che cala dove tocchi.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;
  const GAME_ID = 'whack-a-mole';
  const MODES = ['Classic', 'Endless'];

  let mode = 0, auto = false, frozen = false;
  let G = null, geo = {};

  function newGame() {
    G = {
      holes: Array.from({ length: 9 }, (_, i) => ({ i, m: null })),
      score: 0, combo: 0, bestCombo: 0, time: 60, lives: 3, hits: 0, misses: 0, elapsed: 0,
      spawnT: 0.6, mallet: null, msgs: [], over: false, shake: 0,
    };
  }
  function prep() { newGame(); }
  function start() { prep(); store.set('played', store.get('played', 0) + 1); }

  // ── TALPE ───────────────────────────────────────
  function spawn() {
    const free = G.holes.filter(h => !h.m); if (!free.length) return;
    const h = PP.pick(free), d = difficulty(), r = Math.random();
    const kind = r < 0.1 + d * 0.05 ? 'bunny' : r < 0.18 + d * 0.12 ? 'helmet' : r < 0.23 + d * 0.12 ? 'gold' : 'mole';
    h.m = { kind, t: 0, up: kind === 'gold' ? 0.55 - d * 0.15 : 1.15 - d * 0.55, hp: kind === 'helmet' ? 2 : 1, state: 'rise', y: 0, hitT: 0, look: rand(-1, 1), blink: rand(1, 3) };
  }
  function difficulty() { return mode === 0 ? clamp(G.elapsed / 60, 0, 1) : clamp(G.elapsed / 90, 0, 1.2); }
  function whack(i) {
    const h = G.holes[i], m = h.m;
    const c = holeCenter(i);
    G.mallet = { x: c.x, y: c.y - c.r * 0.6, t: 0 };
    if (!m || m.state === 'hit' || m.y < 0.35) { sfx.noise(0.08, 0.05, 500); G.combo = 0; return; }
    if (m.kind === 'bunny') {
      m.state = 'hit'; m.hitT = 0; G.combo = 0; G.shake = 0.3;
      const pen = mode === 0 ? -20 : 0; G.score = Math.max(0, G.score + pen);
      if (mode === 1) loseLife(); else float(c, '-20', '#ff6a5c');
      sfx.tone(200, 0.25, 'sawtooth', 0.12); return;
    }
    m.hp--;
    sfx.noise(0.1, 0.12, 900); sfx.tone(m.kind === 'helmet' && m.hp > 0 ? 1200 : 160, 0.08, m.kind === 'helmet' && m.hp > 0 ? 'square' : 'sine', 0.15);
    if (m.hp > 0) { m.dent = 1; G.shake = 0.12; float(c, 'Clang!', '#d9dde3'); return; }
    m.state = 'hit'; m.hitT = 0;
    G.combo++; G.bestCombo = Math.max(G.bestCombo, G.combo); G.hits++;
    const base = m.kind === 'gold' ? 50 : m.kind === 'helmet' ? 20 : 10, mult = 1 + Math.floor(G.combo / 5);
    G.score += base * mult;
    float(c, `+${base * mult}${mult > 1 ? ' ×' + mult : ''}`, m.kind === 'gold' ? '#ffd23f' : '#fff');
    if (m.kind === 'gold') { if (mode === 0) { G.time += 3; float({ x: c.x, y: c.y - 40 }, '+3s', '#7cf0a4'); } sfx.win(); }
    PP.burst(c.x, c.y - c.r * 0.5, m.kind === 'gold' ? '#ffd23f' : '#ffe9a8', 10, 160, 3, 0.5, 300);
    PP.burst(c.x, c.y, '#6b4a2a', 8, 120, 3, 0.5, 400);
  }
  function loseLife() { G.lives--; G.shake = 0.3; if (G.lives <= 0) end(); }
  function float(c, t, col) { G.msgs.push({ x: c.x, y: c.y - (c.r || 0) * 1.2, t, col, life: 1 }); }
  function end() {
    if (G.over) return;
    G.over = true;
    const key = mode === 0 ? 'best' : 'bestEndless', best = store.get(key, 0), rec = G.score > best;
    if (rec) store.set(key, G.score);
    PP.game.overDelay = 600;
    const acc = G.hits + G.misses ? Math.round(G.hits / (G.hits + G.misses) * 100) : 0;
    PP.result({ title: rec ? 'New high score!' : 'Time’s up!', score: G.score, label: 'points', record: rec && best > 0, best: Math.max(best, G.score), stats: [{ label: 'Best combo', value: G.bestCombo }, { label: 'Caught', value: `${acc}%` }] });
  }

  function update(dt) {
    if (!G) return;
    for (const f of G.msgs) { f.life -= dt; f.y -= 40 * dt; }
    G.msgs = G.msgs.filter(f => f.life > 0);
    G.shake = Math.max(0, G.shake - dt);
    if (frozen) return;
    if (G.mallet) { G.mallet.t += dt; if (G.mallet.t > 0.28) G.mallet = null; }
    if (G.over) return;
    G.elapsed += dt;
    if (mode === 0) { G.time -= dt; if (G.time <= 0) { G.time = 0; return end(); } }
    const d = difficulty();
    G.spawnT -= dt;
    if (G.spawnT <= 0) { spawn(); if (Math.random() < 0.2 + d * 0.35) spawn(); G.spawnT = rand(0.45, 0.85) * (1 - d * 0.45); }
    for (const h of G.holes) {
      const m = h.m; if (!m) continue;
      m.blink -= dt; if (m.blink < -0.12) m.blink = rand(1.5, 3.5);
      m.dent = Math.max(0, (m.dent || 0) - dt * 3);
      if (m.state === 'rise') { m.y = Math.min(1, m.y + dt * 7); if (m.y >= 1) m.state = 'up'; }
      else if (m.state === 'up') { m.t += dt; if (m.t > m.up) m.state = 'down'; if (auto && m.kind !== 'bunny' && m.t > 0.18 && Math.random() < dt * 6) whack(h.i); }
      else if (m.state === 'down') { m.y -= dt * 6; if (m.y <= 0) { if (m.kind !== 'bunny') { G.misses++; G.combo = 0; if (mode === 1) loseLife(); } h.m = null; } }
      else if (m.state === 'hit') { m.hitT += dt; if (m.hitT > 0.35) m.y -= dt * 7; if (m.y <= 0) h.m = null; }
    }
  }

  // ── DISEGNO ─────────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 70;
    const fieldH = H - top - 20, fieldW = Math.min(W - 20, fieldH * 1.5);
    const rows = [0.3, 0.6, 0.92].map(f => top + fieldH * f);
    const sc = [0.72, 0.86, 1];
    const r = Math.min(fieldW / 8.2, fieldH / 5.6);
    geo = { W, H, top, rows, sc, r, fieldW };
  }
  function holeCenter(i) {
    const row = Math.floor(i / 3), col = i % 3, s = geo.sc[row];
    return { x: geo.W / 2 + (col - 1) * geo.fieldW * 0.31 * (0.82 + s * 0.18), y: geo.rows[row], r: geo.r * s };
  }
  function lawn(ctx) {
    const { W, H } = geo;
    A.drawSprite(ctx, 'lawn', 0, 0, W, H, (c, w, h) => {
      // cielo, siepe e prato
      const sky = c.createLinearGradient(0, 0, 0, h * 0.2); sky.addColorStop(0, '#8fc8ef'); sky.addColorStop(1, '#cfe9f5'); c.fillStyle = sky; c.fillRect(0, 0, w, h * 0.2);
      const r = A.rng(21);
      for (let i = 0; i < 9; i++) { c.fillStyle = 'rgba(255,255,255,.8)'; const x = r() * w, y = r() * h * 0.1 + 10; for (let k = 0; k < 4; k++) { c.beginPath(); c.arc(x + k * 16, y + Math.sin(k) * 4, 14 + r() * 8, 0, 7); c.fill(); } }
      c.fillStyle = '#2d5a26'; c.beginPath(); c.moveTo(0, h * 0.2);
      for (let x = 0; x <= w; x += 12) c.lineTo(x, h * 0.13 + Math.sin(x * 0.05) * 6 + r() * 6);
      c.lineTo(w, h * 0.22); c.lineTo(0, h * 0.22); c.fill();
      for (let i = 0; i < w / 3; i++) { c.fillStyle = r() < 0.5 ? 'rgba(20,50,15,.35)' : 'rgba(120,170,80,.3)'; c.beginPath(); c.arc(r() * w, h * 0.13 + r() * h * 0.08, 3 + r() * 6, 0, 7); c.fill(); }
      // staccionata
      for (let x = 6; x < w; x += 34) { c.fillStyle = '#e8dfc8'; c.fillRect(x, h * 0.14, 12, h * 0.08); c.beginPath(); c.moveTo(x, h * 0.14); c.lineTo(x + 6, h * 0.13); c.lineTo(x + 12, h * 0.14); c.fill(); }
      c.fillStyle = '#d9cfb4'; c.fillRect(0, h * 0.16, w, 5); c.fillRect(0, h * 0.195, w, 5);
      const gg = c.createLinearGradient(0, h * 0.21, 0, h); gg.addColorStop(0, '#6aa23e'); gg.addColorStop(1, '#3f7a26');
      c.fillStyle = gg; c.fillRect(0, h * 0.21, w, h);
      c.fillStyle = A.pat(c, 'grass', { color: '#5a9434', scale: 0.8 }); c.globalAlpha = 0.7; c.fillRect(0, h * 0.21, w, h); c.globalAlpha = 1;
      // strisce di falciatura
      for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.04)'; c.fillRect(i * w / 8, h * 0.21, w / 8, h); }
      // fiorellini e ciuffi
      for (let i = 0; i < w * h / 2500; i++) { const x = r() * w, y = h * 0.23 + r() * h * 0.77, s = 0.6 + (y / h) * 0.8; if (r() < 0.25) { c.fillStyle = ['#ffffff', '#ffe066', '#ff9ec7'][Math.floor(r() * 3)]; for (let k = 0; k < 5; k++) { c.beginPath(); c.arc(x + Math.cos(k * 1.26) * 2.2 * s, y + Math.sin(k * 1.26) * 2.2 * s, 1.6 * s, 0, 7); c.fill(); } c.fillStyle = '#f2b632'; c.beginPath(); c.arc(x, y, 1.2 * s, 0, 7); c.fill(); } else { c.strokeStyle = 'rgba(40,90,25,.6)'; c.lineWidth = 1; for (let k = -1; k <= 1; k++) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + k * 3 * s, y - 6 * s); c.stroke(); } } }
    });
  }
  function holeBack(ctx, c) {
    // cumulo di terra e buca scura
    const { x, y, r } = c;
    A.shadow(ctx, x, y + r * 0.1, r * 1.35, r * 0.5, 0.35);
    const dg = ctx.createRadialGradient(x, y - r * 0.1, r * 0.4, x, y, r * 1.3); dg.addColorStop(0, '#8a5a32'); dg.addColorStop(1, '#5a3a1e');
    ctx.fillStyle = dg; ctx.beginPath(); ctx.ellipse(x, y, r * 1.28, r * 0.5, 0, 0, 7); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, r * 1.28, r * 0.5, 0, 0, 7); ctx.clip();
    ctx.fillStyle = A.pat(ctx, 'sand', { color: '#7a5030', scale: 0.5 }); ctx.globalAlpha = 0.6; ctx.fillRect(x - r * 1.4, y - r, r * 2.8, r * 2); ctx.globalAlpha = 1; ctx.restore();
    const hg = ctx.createRadialGradient(x, y + r * 0.05, 0, x, y, r * 0.95); hg.addColorStop(0, '#120a04'); hg.addColorStop(0.8, '#24160a'); hg.addColorStop(1, '#3a2614');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.ellipse(x, y, r * 0.92, r * 0.32, 0, 0, 7); ctx.fill();
  }
  function holeFront(ctx, c) {
    const { x, y, r } = c;
    // labbro anteriore della buca che copre la talpa
    ctx.fillStyle = '#7a5030'; ctx.beginPath(); ctx.ellipse(x, y, r * 1.28, r * 0.5, 0, 0, Math.PI); ctx.ellipse(x, y, r * 0.92, r * 0.32, 0, Math.PI, 0, true); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,.12)'; ctx.beginPath(); ctx.ellipse(x, y + r * 0.05, r * 1.1, r * 0.4, 0, 0.2, Math.PI - 0.2); ctx.ellipse(x, y, r * 0.95, r * 0.33, 0, Math.PI - 0.2, 0.2, true); ctx.fill();
    // zollette
    const rr = A.rng(Math.round(x + y));
    for (let k = 0; k < 7; k++) { const a = rr() * Math.PI, d = 1 + rr() * 0.28; ctx.fillStyle = rr() < 0.5 ? '#6a4426' : '#94643a'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * d * 1.18, y + Math.sin(a) * r * d * 0.44, r * (0.06 + rr() * 0.06), 0, 7); ctx.fill(); }
  }
  function critter(ctx, c, m) {
    const { x, y, r } = c, e = PP.easeOut(clamp(m.y, 0, 1)), rise = e * r * 1.25, bx = x, by = y + r * 0.25 - rise;
    ctx.save(); ctx.beginPath(); ctx.rect(x - r * 1.5, y - r * 3, r * 3, r * 3); ctx.ellipse(x, y, r * 0.92, r * 0.32, 0, 0, Math.PI); ctx.clip();
    if (m.kind === 'bunny') bunny(ctx, bx, by, r, m); else mole(ctx, bx, by, r, m);
    const sg = ctx.createLinearGradient(0, y - r * 0.45, 0, y + r * 0.2); sg.addColorStop(0, 'rgba(18,10,4,0)'); sg.addColorStop(1, 'rgba(18,10,4,.85)'); ctx.fillStyle = sg; ctx.fillRect(x - r * 1.5, y - r * 0.45, r * 3, r * 0.8);
    ctx.restore();
  }
  function mole(ctx, x, y, r, m) {
    const hit = m.state === 'hit', squash = hit ? 1 - Math.min(0.25, m.hitT * 2) : 1, gold = m.kind === 'gold';
    const fur = gold ? '#e8b42a' : '#7a5236', furD = gold ? '#a8781a' : '#4e321e';
    ctx.save(); ctx.translate(x, y); ctx.scale(1 + (1 - squash) * 0.6, squash);
    // corpo
    const g = ctx.createRadialGradient(-r * 0.25, -r * 0.55, r * 0.1, 0, -r * 0.2, r * 1.05); g.addColorStop(0, A.shade(fur, 0.25)); g.addColorStop(0.7, fur); g.addColorStop(1, furD);
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, -r * 0.1, r * 0.72, r * 0.95, 0, Math.PI, 0); ctx.lineTo(r * 0.74, r * 1.8); ctx.lineTo(-r * 0.74, r * 1.8); ctx.closePath(); ctx.fill();
    // pelo: piccoli tratti
    ctx.strokeStyle = A.alpha(furD, 0.5); ctx.lineWidth = Math.max(1, r * 0.025);
    const rr = A.rng(m.kind.length * 7 + 3);
    for (let k = 0; k < 28; k++) { const a = Math.PI + rr() * Math.PI, d = 0.5 + rr() * 0.45, px = Math.cos(a) * r * 0.7 * d, py = -r * 0.1 + Math.sin(a) * r * 0.92 * d; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * r * 0.08, py + Math.sin(a) * r * 0.08); ctx.stroke(); }
    // pancia chiara
    ctx.fillStyle = gold ? '#f8dc7a' : '#b88a62'; ctx.beginPath(); ctx.ellipse(0, r * 0.25, r * 0.42, r * 0.5, 0, 0, 7); ctx.fill();
    // muso
    ctx.fillStyle = gold ? '#f3d27a' : '#c89a72'; ctx.beginPath(); ctx.ellipse(0, -r * 0.3, r * 0.34, r * 0.24, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8708a'; ctx.beginPath(); ctx.ellipse(0, -r * 0.4, r * 0.11, r * 0.08, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.arc(-r * 0.03, -r * 0.43, r * 0.03, 0, 7); ctx.fill();
    // baffi
    ctx.strokeStyle = 'rgba(30,20,10,.6)'; ctx.lineWidth = Math.max(1, r * 0.015);
    for (const s of [-1, 1]) for (const k of [-1, 0, 1]) { ctx.beginPath(); ctx.moveTo(s * r * 0.18, -r * 0.3 + k * r * 0.05); ctx.lineTo(s * r * 0.48, -r * 0.34 + k * r * 0.1); ctx.stroke(); }
    // occhi
    const eyeY = -r * 0.62, look = m.look * r * 0.03;
    if (hit) { ctx.strokeStyle = '#1a1008'; ctx.lineWidth = r * 0.05; for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * r * 0.22 - r * 0.06, eyeY - r * 0.06); ctx.lineTo(s * r * 0.22 + r * 0.06, eyeY + r * 0.06); ctx.moveTo(s * r * 0.22 + r * 0.06, eyeY - r * 0.06); ctx.lineTo(s * r * 0.22 - r * 0.06, eyeY + r * 0.06); ctx.stroke(); } }
    else for (const s of [-1, 1]) { if (m.blink < 0) { ctx.strokeStyle = '#1a1008'; ctx.lineWidth = r * 0.04; ctx.beginPath(); ctx.moveTo(s * r * 0.22 - r * 0.07, eyeY); ctx.lineTo(s * r * 0.22 + r * 0.07, eyeY); ctx.stroke(); } else { ctx.fillStyle = '#120a04'; ctx.beginPath(); ctx.arc(s * r * 0.22 + look, eyeY, r * 0.075, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s * r * 0.22 + look - r * 0.025, eyeY - r * 0.03, r * 0.025, 0, 7); ctx.fill(); } }
    // denti
    ctx.fillStyle = '#fffbe8'; ctx.fillRect(-r * 0.06, -r * 0.18, r * 0.055, r * 0.1); ctx.fillRect(r * 0.005, -r * 0.18, r * 0.055, r * 0.1);
    // zampe con unghie appoggiate al bordo
    for (const s of [-1, 1]) {
      ctx.fillStyle = gold ? '#f3d27a' : '#d8a888'; ctx.beginPath(); ctx.ellipse(s * r * 0.5, r * 0.12, r * 0.2, r * 0.14, s * 0.3, 0, 7); ctx.fill();
      ctx.fillStyle = '#f4ecd8'; for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.ellipse(s * r * 0.5 + k * r * 0.08, r * 0.2, r * 0.03, r * 0.07, 0, 0, 7); ctx.fill(); }
    }
    if (m.kind === 'helmet' && m.hp > 0 || (m.kind === 'helmet' && hit)) {
      const dent = (m.dent || 0) + (m.hp < 2 ? 0.4 : 0);
      const hg = ctx.createLinearGradient(-r * 0.7, -r * 1.1, r * 0.7, -r * 0.6); hg.addColorStop(0, '#ffe066'); hg.addColorStop(0.5, '#f2b632'); hg.addColorStop(1, '#a8701a');
      ctx.fillStyle = hg; ctx.beginPath(); ctx.ellipse(0, -r * 0.78, r * 0.66, r * (0.48 - dent * 0.1), 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#c88a1a'; ctx.fillRect(-r * 0.78, -r * 0.8, r * 1.56, r * 0.1);
      ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 1.05, r * 0.15, r * 0.06, -0.4, 0, 7); ctx.fill();
      if (m.hp < 2) { ctx.strokeStyle = 'rgba(80,50,10,.6)'; ctx.lineWidth = r * 0.03; ctx.beginPath(); ctx.moveTo(r * 0.05, -r * 1.2); ctx.lineTo(r * 0.12, -r * 1.05); ctx.lineTo(r * 0.02, -r * 0.95); ctx.stroke(); }
    }
    if (gold) { ctx.globalAlpha = 0.5 + Math.sin(PP.time * 10) * 0.3; ctx.fillStyle = '#fff'; for (let k = 0; k < 3; k++) { const a = PP.time * 2 + k * 2.1; star(ctx, Math.cos(a) * r * 0.8, -r * 0.6 + Math.sin(a) * r * 0.5, r * 0.09); } ctx.globalAlpha = 1; }
    if (hit) { ctx.fillStyle = '#ffe066'; for (let k = 0; k < 4; k++) { const a = PP.time * 6 + k * 1.57; star(ctx, Math.cos(a) * r * 0.6, -r * 1.15 + Math.sin(a) * r * 0.15, r * 0.08); } }
    ctx.restore();
  }
  function star(ctx, x, y, s) { ctx.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5 - Math.PI / 2, rr = k % 2 ? s * 0.45 : s; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); }
  function bunny(ctx, x, y, r, m) {
    const hit = m.state === 'hit';
    ctx.save(); ctx.translate(x, y);
    // orecchie
    for (const s of [-1, 1]) { ctx.save(); ctx.translate(s * r * 0.25, -r * 0.95); ctx.rotate(s * (0.15 + Math.sin(PP.time * 3 + s) * 0.05)); ctx.fillStyle = '#f2eee6'; ctx.beginPath(); ctx.ellipse(0, -r * 0.45, r * 0.15, r * 0.5, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#f4b8c4'; ctx.beginPath(); ctx.ellipse(0, -r * 0.42, r * 0.07, r * 0.38, 0, 0, 7); ctx.fill(); ctx.restore(); }
    const g = ctx.createRadialGradient(-r * 0.25, -r * 0.55, r * 0.1, 0, -r * 0.2, r); g.addColorStop(0, '#ffffff'); g.addColorStop(0.7, '#ece6da'); g.addColorStop(1, '#bdb4a4');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, -r * 0.1, r * 0.68, r * 0.9, 0, Math.PI, 0); ctx.lineTo(r * 0.7, r * 1.8); ctx.lineTo(-r * 0.7, r * 1.8); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f4b8c4'; ctx.globalAlpha = 0.5; for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * r * 0.38, -r * 0.38, r * 0.12, r * 0.07, 0, 0, 7); ctx.fill(); } ctx.globalAlpha = 1;
    for (const s of [-1, 1]) { if (hit) { ctx.strokeStyle = '#3a2a2a'; ctx.lineWidth = r * 0.04; ctx.beginPath(); ctx.arc(s * r * 0.22, -r * 0.58, r * 0.07, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); } else { ctx.fillStyle = '#2a1a1a'; ctx.beginPath(); ctx.ellipse(s * r * 0.22, -r * 0.58, r * 0.07, r * 0.09, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s * r * 0.22 - r * 0.02, -r * 0.62, r * 0.025, 0, 7); ctx.fill(); } }
    ctx.fillStyle = '#e8708a'; ctx.beginPath(); ctx.moveTo(-r * 0.06, -r * 0.42); ctx.lineTo(r * 0.06, -r * 0.42); ctx.lineTo(0, -r * 0.34); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#8a6a6a'; ctx.lineWidth = r * 0.025; ctx.beginPath(); ctx.moveTo(0, -r * 0.34); ctx.lineTo(0, -r * 0.27); ctx.moveTo(0, -r * 0.27); ctx.quadraticCurveTo(-r * 0.08, -r * 0.2, -r * 0.13, -r * 0.27); ctx.moveTo(0, -r * 0.27); ctx.quadraticCurveTo(r * 0.08, -r * 0.2, r * 0.13, -r * 0.27); ctx.stroke();
    for (const s of [-1, 1]) { ctx.fillStyle = '#f4efe6'; ctx.beginPath(); ctx.ellipse(s * r * 0.45, r * 0.14, r * 0.17, r * 0.12, 0, 0, 7); ctx.fill(); }
    if (hit) { ctx.fillStyle = 'rgba(120,180,255,.9)'; ctx.beginPath(); ctx.ellipse(r * 0.35, -r * 0.45, r * 0.05, r * 0.09, 0, 0, 7); ctx.fill(); }
    ctx.restore();
  }
  function mallet(ctx) {
    const m = G.mallet; if (!m) return;
    const t = m.t / 0.28, a = t < 0.35 ? -1.1 + t / 0.35 * 1.5 : 0.4 - (t - 0.35) * 1.2, s = geo.r / 45;
    ctx.save(); ctx.translate(m.x + 70 * s, m.y + 10 * s); ctx.rotate(a); ctx.scale(s, s);
    ctx.fillStyle = A.pat(ctx, 'wood', { color: '#b07a40', scale: 0.25 }); ctx.fillRect(-6, -10, 12, 110);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(2, -10, 4, 110);
    ctx.translate(-70, -10);
    const hg = ctx.createLinearGradient(0, -26, 0, 26); hg.addColorStop(0, '#d8a060'); hg.addColorStop(0.5, '#a8703a'); hg.addColorStop(1, '#6a4420');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.roundRect(-34, -26, 92, 52, 10); ctx.fill();
    ctx.fillStyle = '#c33a2a'; ctx.fillRect(-34, -26, 12, 52); ctx.fillRect(46, -26, 12, 52);
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(-22, -22, 68, 8);
    ctx.restore();
    if (t > 0.3 && t < 0.5) { ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 3; for (let k = 0; k < 6; k++) { const ang = k * 1.05; ctx.beginPath(); ctx.moveTo(m.x + Math.cos(ang) * geo.r * 0.7, m.y + Math.sin(ang) * geo.r * 0.3); ctx.lineTo(m.x + Math.cos(ang) * geo.r * 1.05, m.y + Math.sin(ang) * geo.r * 0.45); ctx.stroke(); } }
  }
  function hud(ctx) {
    const { W } = geo;
    A.panel(ctx, 12, 10, 150, 46, 12, '#3a2614', { depth: 4 });
    ctx.fillStyle = A.pat(ctx, 'wood', { color: '#6a4426', scale: 0.4 }); ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.roundRect(12, 10, 150, 46, 12); ctx.fill(); ctx.globalAlpha = 1;
    PP.text(`${G.score}`, 87, 33, 24, '#fff3c8', 'center', 900);
    const cx = W / 2;
    if (mode === 0) {
      const w = Math.min(220, W - 360), x = cx - w / 2;
      if (w > 60) { A.panel(ctx, x, 18, w, 30, 15, '#2a1a0c', { depth: 3 }); const f = clamp(G.time / 60, 0, 1); ctx.fillStyle = G.time < 10 ? '#ff6a5c' : '#7cd34a'; ctx.beginPath(); ctx.roundRect(x + 4, 22, (w - 8) * f, 22, 11); ctx.fill(); }
      PP.text(`${Math.ceil(G.time)}s`, cx, 33, 15, '#fff', 'center', 900);
    } else for (let i = 0; i < 3; i++) { ctx.globalAlpha = i < G.lives ? 1 : 0.25; PP.text('❤', cx - 30 + i * 30, 33, 22, '#ff5a6a', 'center', 900); ctx.globalAlpha = 1; }
    if (G.combo >= 3) { PP.text(`Combo ×${G.combo}`, 88, 72, 15, 'rgba(60,30,0,.8)', 'center', 900); PP.text(`Combo ×${G.combo}`, 87, 70, 15, '#ffe066', 'center', 900); }
  }
  function draw(ctx, W, H) {
    if (!G) prep();
    layout();
    ctx.save();
    if (G.shake > 0) ctx.translate(rand(-4, 4) * G.shake * 3, rand(-4, 4) * G.shake * 3);
    lawn(ctx);
    for (let i = 0; i < 9; i++) { const c = holeCenter(i), h = G.holes[i]; holeBack(ctx, c); if (h.m) critter(ctx, c, h.m); holeFront(ctx, c); }
    mallet(ctx);
    PP.drawFx();
    for (const f of G.msgs) { ctx.globalAlpha = clamp(f.life * 2, 0, 1); PP.text(f.t, f.x + 1, f.y + 2, 22, 'rgba(0,0,0,.5)', 'center', 900); PP.text(f.t, f.x, f.y, 22, f.col, 'center', 900); ctx.globalAlpha = 1; }
    ctx.restore();
    hud(ctx);
    if (G.elapsed < 3 && !auto && !frozen) PP.text('Whack the moles · leave the bunnies alone!', W / 2, H - 16, 14, '#fff', 'center', 850);
  }

  // ── INPUT ───────────────────────────────────────
  function pick(p) {
    let best = -1, bd = 1e9;
    for (let i = 0; i < 9; i++) { const c = holeCenter(i), dx = (p.x - c.x) / (c.r * 1.4), dy = (p.y - (c.y - c.r * 0.6)) / (c.r * 1.3), d = dx * dx + dy * dy; if (d < 1 && d < bd) { bd = d; best = i; } }
    return best;
  }
  function pointerDown(p) { if (!G || G.over || auto) return; const i = pick(p); if (i >= 0) whack(i); else { G.mallet = { x: p.x, y: p.y, t: 0 }; sfx.noise(0.05, 0.03, 700); } }
  const KEYS = ['Numpad7', 'Numpad8', 'Numpad9', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3'], KEYS2 = ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyX', 'KeyC'];
  function keyDown(code) { if (!G || G.over || auto) return; let i = KEYS.indexOf(code); if (i < 0) i = KEYS2.indexOf(code); if (i < 0 && /^Digit[1-9]$/.test(code)) i = [6, 7, 8, 3, 4, 5, 0, 1, 2][+code.slice(5) - 1]; if (i >= 0) whack(i); }

  function demo(n) {
    mode = n === 3 ? 1 : 0; start(); frozen = true; layout();
    const set = (i, kind, y, extra = {}) => { G.holes[i].m = Object.assign({ kind, t: 0.2, up: 1, hp: kind === 'helmet' ? 2 : 1, state: 'up', y, hitT: 0, look: 0.3, blink: 2 }, extra); };
    if (n === 1) { G.score = 340; G.time = 38; G.combo = 6; set(0, 'mole', 1); set(4, 'helmet', 1); set(5, 'mole', 1, { state: 'hit', hitT: 0.1 }); set(7, 'bunny', 1); set(2, 'mole', 0.5); const c = holeCenter(5); G.mallet = { x: c.x, y: c.y - c.r * 0.6, t: 0.1 }; G.msgs.push({ x: c.x, y: c.y - c.r * 1.6, t: '+20 ×2', col: '#fff', life: 1 }); }
    else if (n === 2) { G.score = 820; G.time = 12; set(1, 'gold', 1); set(3, 'mole', 1); set(6, 'helmet', 1, { hp: 1 }); set(8, 'mole', 0.7); }
    else { G.score = 560; G.lives = 2; G.elapsed = 50; set(0, 'bunny', 1); set(2, 'mole', 1); set(4, 'mole', 1, { state: 'hit', hitT: 0.15 }); set(6, 'gold', 1); set(7, 'helmet', 1); }
  }

  function icon(c, S) {
    const saved = geo;
    c.fillStyle = '#5a9434'; c.fillRect(0, 0, S, S); c.fillStyle = A.pat(c, 'grass', { color: '#5a9434', scale: 0.8 }); c.fillRect(0, 0, S, S);
    const h = { x: S / 2, y: S * 0.8, r: S * 0.33 };
    holeBack(c, h); c.save(); c.beginPath(); c.rect(0, 0, S, h.y); c.clip(); mole(c, h.x, h.y + h.r * 0.25 - h.r * 1.25, h.r, { kind: 'mole', state: 'up', y: 1, look: 0, blink: 2 }); c.restore(); holeFront(c, h);
    geo = saved;
  }

  PP.run({
    id: GAME_ID,
    title: 'Whack a Mole',
    intro: 'Moles are digging up the lawn! Bop them as they pop out.\nHelmets need two hits, golden moles are worth a bonus, and never whack a bunny.',
    stats: () => [{ label: 'Best', value: store.get('best', 0), hi: true }, { label: 'Endless', value: store.get('bestEndless', 0) }, { label: 'Games', value: store.get('played', 0) }],
    choices: () => [{ label: 'Mode', style: 'cards', value: mode, onChange: i => { mode = i; PP.showMain(); },
      options: [{ label: 'Classic', desc: '60 seconds, golden moles add time' }, { label: 'Endless', desc: 'Three lives: a missed mole or a bopped bunny costs one' }] }],
    playLabel: 'Grab the mallet',
    pauseText: () => `${G.score} points`,
    init() { mode = store.get('mode', 0); },
    start() { auto = false; frozen = false; store.set('mode', mode); start(); },
    update, draw, pointerDown, keyDown, demo, icon,
  });
  void MODES;
})();
