/* Whack a Mole by PewPlay — original code, art and sounds.
   On your own is the original game: nine molehills on a garden lawn,
   Classic (60 seconds, golden moles add 3 seconds) or Endless (three
   lives), helmet moles need two hits, bunnies must be spared, combo
   multiplier every five hits in a row.
   Races (vs Computer, 2 players split lawn, Online) run 60 seconds on
   the very same moles from a common seed; most points wins, ties broken
   by hits then accuracy then best combo. In races a golden mole pays
   points only, so both clocks end together.
   Zero bars: mode panel top-left, big score top-centre with clock
   bar, race lanes compact below, red fullscreen + pause/sound
   top-right (fullscreen also in the menu), mini ping bottom-left
   online only, tap moles directly (no touch buttons).
   Online is real time: pewplay-net.js carries score/hits, your own
   mallet and score move in the same frame as the tap, the rival runner
   is extrapolated by velocity x message age (capped), and the host
   arbitrates the final result from both scores. */
(function () {
  'use strict';

  var LEVEL_NAMES = ['Easy', 'Normal', 'Hard'];
  /* CPU reaction seconds / hit chance / bunny-mistake chance per level
     (calibrated in simulation of the seeded schedule, see report) */
  var CPU_REACT = [0.85, 0.62, 0.48];
  var CPU_ACC = [0.55, 0.75, 0.86];
  var CPU_BUNNY = [0.18, 0.10, 0.06];
  var RACE_S = 60;

  /* ---------- storage: old keys kept, same formats ---------- */
  function sget(key, fb) {
    try {
      var v = localStorage.getItem('whack-a-mole:' + key);
      return v === null ? fb : JSON.parse(v);
    } catch (e) { return fb; }
  }
  function sset(key, v) {
    try { localStorage.setItem('whack-a-mole:' + key, JSON.stringify(v)); } catch (e) {}
  }
  var soloMode = sget('mode', 0) | 0;   /* 0 = Classic, 1 = Endless */
  var level = sget('level', 1) | 0;
  var muted = !!sget('muted', false);
  if (soloMode < 0 || soloMode > 1) soloMode = 0;
  if (level < 0 || level > 2) level = 1;

  /* ---------- dom ---------- */
  function $(id) { return document.getElementById(id); }
  var startScr = $('start'), overlay = $('overlay');
  var hudMode = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var scoreboard = $('scoreboard'), sbLabel = $('sb-label'), sbScore = $('sb-score'), sbSub = $('sb-sub');
  var pingEl = $('ping'), pingMs = $('ping-ms'), logbox = $('logbox'), btnPause = $('btn-pause');
  var track = $('track'), resultEl = $('result'), hintEl = $('hint');
  var timefill = $('timefill'), countdownEl = $('countdown');
  var runnerYou = $('runner-you'), runnerRival = $('runner-rival');
  var nameYou = $('name-you'), nameRival = $('name-rival');
  var scoreYou = $('score-you'), scoreRival = $('score-rival');
  var ovTitle = $('ov-title'), ovName = $('ov-name'), ovText = $('ov-text');
  var ovPrimary = $('ov-primary'), ovSecondary = $('ov-secondary');
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var coarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  var CW = 800, CH = 500;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- sound (WebAudio, from code) ---------- */
  var AC = null;
  function audio() {
    if (muted) return null;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      return AC;
    } catch (e) { return null; }
  }
  function beep(freq, dur, type, vol, when) {
    var ac = audio(); if (!ac) return;
    var t = ac.currentTime + (when || 0);
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    var ac = audio(); if (!ac) return;
    var n = Math.max(1, (ac.sampleRate * dur) | 0);
    var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
    var g = ac.createGain(); g.gain.value = vol || 0.1;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sndWhack() { noise(0.1, 0.14, 900); beep(160, 0.08, 'sine', 0.15); }
  function sndClang() { noise(0.08, 0.1, 2400); beep(1200, 0.09, 'square', 0.08); }
  function sndMiss() { noise(0.08, 0.05, 500); }
  function sndBunny() { beep(200, 0.25, 'sawtooth', 0.1); }
  function sndGold() { [1046, 1318, 1568].forEach(function (f, i) { beep(f, 0.16, 'triangle', 0.07, i * 0.09); }); }
  function sndCount(go) { beep(go ? 990 : 440, go ? 0.3 : 0.12, 'sine', 0.06); }
  function sndEnd(win) {
    (win ? [659, 880, 1174] : [392, 330, 262]).forEach(function (f, i) { beep(f, 0.22, 'triangle', 0.055, i * 0.13); });
  }

  /* ---------- mole schedule: original numbers, seeded for races ---------- */
  function kindOf(r, d) {
    return r < 0.1 + d * 0.05 ? 'bunny' : r < 0.18 + d * 0.12 ? 'helmet' : r < 0.23 + d * 0.12 ? 'gold' : 'mole';
  }
  function upOf(kind, d) { return kind === 'gold' ? 0.55 - d * 0.15 : 1.15 - d * 0.55; }
  function raceSchedule(seed) {
    var rand = mulberry32(seed >>> 0), ev = [], t = 0.6;
    while (t < RACE_S - 0.4) {
      var d = clamp(t / RACE_S, 0, 1);
      var n = rand() < 0.2 + d * 0.35 ? 2 : 1;
      for (var k = 0; k < n; k++) {
        var kind = kindOf(rand(), d);
        ev.push({ t: t, hole: (rand() * 9) | 0, kind: kind, up: upOf(kind, d),
                  look: rand() * 2 - 1, blink: 1 + rand() * 2 });
      }
      t += (0.45 + rand() * 0.4) * (1 - d * 0.45);
    }
    return ev;
  }

  /* ---------- state ---------- */
  var R = null;
  var room = null, net = null;
  var paused = false;
  var overlayAction = null;

  function newBoard(name, mark, isBot) {
    return {
      name: name, mark: mark, isBot: !!isBot,
      holes: Array.from({ length: 9 }, function () { return null; }),
      score: 0, combo: 0, bestCombo: 0, hits: 0, misses: 0, bunnies: 0, swings: 0,
      lives: 3, timeLeft: 60, spawnT: 0.6, evIdx: 0, pending: [], skipped: 0,
      mallet: null, msgs: [], parts: [], shake: 0, over: false,
      botSwings: [], botLast: -9
    };
  }
  function boards() {
    if (!R) return [];
    if (R.mode === 'duo') return [R.players[0], R.players[1]];
    if (R.mode === 'cpu') return [R.players[0], R.bot];
    return [R.players[0]];
  }
  function drawnBoards() {
    if (!R) return [];
    return R.mode === 'duo' ? [R.players[0], R.players[1]] : [R.players[0]];
  }

  /* ---------- layout ---------- */
  function resize() {
    var r = canvas.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    CW = r.width; CH = r.height;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  function boardRects() {
    var list = drawnBoards();
    if (list.length < 2) return [{ x: 0, y: 0, w: CW, h: CH }];
    if (CW >= CH) return [{ x: 0, y: 0, w: CW / 2 - 4, h: CH }, { x: CW / 2 + 4, y: 0, w: CW / 2 - 4, h: CH }];
    return [{ x: 0, y: 0, w: CW, h: CH / 2 - 4 }, { x: 0, y: CH / 2 + 4, w: CW, h: CH / 2 - 4 }];
  }
  function holeCenter(rect, i) {
    /* clear the overlay HUD (scoreboard, plus race lanes) at the top;
       duo portrait hides the lanes, so its top lawn keeps solo room */
    var race = R && R.mode !== 'solo';
    var duoStacked = R && R.mode === 'duo' && CW < CH;
    var portraitHud = window.innerWidth <= 700;
    var clear = rect.y > 4 ? 12
      : portraitHud ? (race && !duoStacked ? 268 : 196)
      : window.innerHeight <= 520 ? (race ? 172 : 118)
      : race ? 244 : 156;
    var bottomPad = window.innerHeight <= 520 ? 20
      : duoStacked && rect.y <= 4 ? 8 : 78; /* log box room */
    var top = clear, fieldH = Math.max(110, rect.h - top - bottomPad);
    var fieldW = Math.min(rect.w - 16, fieldH * 1.55);
    var row = (i / 3) | 0, col = i % 3;
    var rows = [0.28, 0.60, 0.90], sc = [0.72, 0.86, 1];
    var r = Math.min(fieldW / 7.4, fieldH / 5.2);
    if (duoStacked) r = Math.min(r, rect.h / 10); /* same mole size on both lawns */
    return {
      x: rect.x + rect.w / 2 + (col - 1) * fieldW * 0.31 * (0.82 + sc[row] * 0.18),
      y: rect.y + top + fieldH * rows[row],
      r: r * sc[row]
    };
  }
  function rectOf(board) {
    var list = drawnBoards(), rects = boardRects();
    var i = list.indexOf(board);
    return i >= 0 ? rects[i] : rects[0];
  }

  /* ---------- critters ---------- */
  function spawnCritter(board, hole, kind, up, look, blink) {
    board.holes[hole] = {
      kind: kind, t: 0, up: up, hp: kind === 'helmet' ? 2 : 1,
      state: 'rise', y: 0, hitT: 0, look: look, blink: blink, dent: 0
    };
    if (board.isBot) botDecide(board, hole, kind);
  }
  function botDecide(board, hole, kind) {
    var react = CPU_REACT[level] * (0.75 + Math.random() * 0.5);
    if (kind === 'bunny') {
      if (Math.random() < CPU_BUNNY[level]) board.botSwings.push({ t: R.elapsed + react, hole: hole });
    } else if (Math.random() < CPU_ACC[level]) {
      board.botSwings.push({ t: R.elapsed + react, hole: hole });
    }
  }
  function floatMsg(board, c, text, col) {
    board.msgs.push({ x: c.x, y: c.y - (c.r || 30) * 1.55, t: text, col: col, life: 1 });
  }
  function burst(board, x, y, col, n) {
    if (reduced) return;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 130;
      board.parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90,
                         life: 0.45 + Math.random() * 0.25, col: col, r: 2 + Math.random() * 3 });
    }
  }
  function announce(board, text) {
    if (board === R.players[0] && R.mode !== 'duo') resultEl.textContent = text;
  }
  function whack(board, i) {
    if (!R || R.phase !== 'run' || board.over) return;
    var m = board.holes[i];
    var c = holeCenter(rectOf(board), i);
    board.mallet = { x: c.x, y: c.y - c.r * 0.6, t: 0, r: c.r };
    board.swings++;
    var mine = !board.isBot;
    if (!m || m.state === 'hit' || m.y < 0.35) {
      if (mine) sndMiss();
      board.combo = 0;
      return;
    }
    if (m.kind === 'bunny') {
      m.state = 'hit'; m.hitT = 0; board.combo = 0; board.bunnies++;
      board.shake = reduced ? 0 : 0.3;
      if (R.mode === 'solo' && soloMode === 1) {
        board.lives--;
        floatMsg(board, c, 'Bunny! -1 ♥', '#ff6a5c');
        if (board.lives <= 0) board.over = true;
      } else {
        board.score = Math.max(0, board.score - 20);
        floatMsg(board, c, '-20', '#ff6a5c');
      }
      if (mine) sndBunny();
      announce(board, 'You whacked a bunny! Combo lost.');
      return;
    }
    m.hp--;
    if (m.hp > 0) {
      m.dent = 1; board.shake = reduced ? 0 : 0.12;
      floatMsg(board, c, 'Clang!', '#d9dde3');
      if (mine) sndClang();
      if (board.isBot && Math.random() < CPU_ACC[level]) {
        board.botSwings.push({ t: R.elapsed + CPU_REACT[level] * 0.7 * (0.75 + Math.random() * 0.5), hole: i });
      }
      return;
    }
    m.state = 'hit'; m.hitT = 0;
    board.combo++; board.bestCombo = Math.max(board.bestCombo, board.combo); board.hits++;
    var base = m.kind === 'gold' ? 50 : m.kind === 'helmet' ? 20 : 10;
    var mult = 1 + Math.floor(board.combo / 5);
    board.score += base * mult;
    floatMsg(board, c, '+' + base * mult + (mult > 1 ? ' ×' + mult : ''), m.kind === 'gold' ? '#ffd23f' : '#ffffff');
    if (m.kind === 'gold') {
      if (R.mode === 'solo' && soloMode === 0) {
        board.timeLeft += 3;
        floatMsg(board, { x: c.x, y: c.y - 34, r: c.r }, '+3s', '#7cf0a4');
      }
      if (mine) sndGold();
      announce(board, 'Golden mole! +' + base * mult + ' points.');
    } else if (mine) sndWhack();
    if (board.combo > 0 && board.combo % 10 === 0) announce(board, 'Combo ×' + board.combo + '! Multiplier ×' + mult + '.');
    burst(board, c.x, c.y - c.r * 0.5, m.kind === 'gold' ? '#ffd23f' : '#ffe9a8', 10);
    burst(board, c.x, c.y, '#6b4a2a', 8);
    updateHud();
  }

  function stepBoard(board, dt) {
    var i, m;
    for (i = board.msgs.length - 1; i >= 0; i--) {
      board.msgs[i].life -= dt; board.msgs[i].y -= 40 * dt;
      if (board.msgs[i].life <= 0) board.msgs.splice(i, 1);
    }
    for (i = board.parts.length - 1; i >= 0; i--) {
      var p = board.parts[i];
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt;
      if (p.life <= 0) board.parts.splice(i, 1);
    }
    board.shake = Math.max(0, board.shake - dt);
    if (board.mallet) { board.mallet.t += dt; if (board.mallet.t > 0.28) board.mallet = null; }
    if (board.over || R.phase !== 'run') return;

    if (R.mode === 'solo') {
      var d = soloMode === 0 ? clamp(R.elapsed / 60, 0, 1) : clamp(R.elapsed / 90, 0, 1.2);
      board.spawnT -= dt;
      if (board.spawnT <= 0) {
        soloSpawn(board, d);
        if (Math.random() < 0.2 + d * 0.35) soloSpawn(board, d);
        board.spawnT = (0.45 + Math.random() * 0.4) * (1 - d * 0.45);
      }
    } else {
      while (board.evIdx < R.schedule.length && R.schedule[board.evIdx].t <= R.elapsed) {
        board.pending.push(R.schedule[board.evIdx++]);
      }
      for (i = board.pending.length - 1; i >= 0; i--) {
        var ev = board.pending[i];
        if (!board.holes[ev.hole]) {
          spawnCritter(board, ev.hole, ev.kind, ev.up, ev.look, ev.blink);
          board.pending.splice(i, 1);
        } else if (R.elapsed > ev.t + 0.6) {
          board.skipped++;
          board.pending.splice(i, 1);
        }
      }
    }

    if (board.isBot) {
      board.botSwings.sort(function (a, b) { return a.t - b.t; });
      while (board.botSwings.length && board.botSwings[0].t <= R.elapsed) {
        if (R.elapsed - board.botLast < 0.22) { board.botSwings[0].t = board.botLast + 0.22; break; }
        var sw = board.botSwings.shift();
        board.botLast = R.elapsed;
        whack(board, sw.hole);
      }
    }

    for (i = 0; i < 9; i++) {
      m = board.holes[i];
      if (!m) continue;
      m.blink -= dt; if (m.blink < -0.12) m.blink = 1.5 + Math.random() * 2;
      m.dent = Math.max(0, m.dent - dt * 3);
      if (m.state === 'rise') { m.y = Math.min(1, m.y + dt * 7); if (m.y >= 1) m.state = 'up'; }
      else if (m.state === 'up') { m.t += dt; if (m.t > m.up) m.state = 'down'; }
      else if (m.state === 'down') {
        m.y -= dt * 6;
        if (m.y <= 0) {
          if (m.kind !== 'bunny') {
            board.misses++; board.combo = 0;
            if (R.mode === 'solo' && soloMode === 1) {
              board.lives--;
              if (board.lives <= 0) board.over = true;
            }
          }
          board.holes[i] = null;
        }
      } else if (m.state === 'hit') {
        m.hitT += dt;
        if (m.hitT > 0.35) m.y -= dt * 7;
        if (m.y <= 0) board.holes[i] = null;
      }
    }
  }
  function soloSpawn(board, d) {
    var free = [];
    for (var i = 0; i < 9; i++) if (!board.holes[i]) free.push(i);
    if (!free.length) return;
    var kind = kindOf(Math.random(), d);
    spawnCritter(board, free[(Math.random() * free.length) | 0], kind, upOf(kind, d),
                 Math.random() * 2 - 1, 1 + Math.random() * 2);
  }

  /* ---------- drawing (original lawn, moles, bunny, mallet) ---------- */
  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    if (f > 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
    else { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
    return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
  }
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function drawLawn(rect) {
    var x = rect.x, y = rect.y, w = rect.w, h = rect.h, dark = isDark();
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    var sky = ctx.createLinearGradient(0, y, 0, y + h * 0.2);
    if (dark) { sky.addColorStop(0, '#1c2b4a'); sky.addColorStop(1, '#33506b'); }
    else { sky.addColorStop(0, '#8fc8ef'); sky.addColorStop(1, '#cfe9f5'); }
    ctx.fillStyle = sky; ctx.fillRect(x, y, w, h * 0.2);
    var rng = mulberry32(21);
    if (dark) {
      ctx.fillStyle = '#f4ecd8';
      ctx.beginPath(); ctx.arc(x + w * 0.86, y + h * 0.07, Math.min(w, h) * 0.035, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      for (var s = 0; s < 40; s++) ctx.fillRect(x + rng() * w, y + rng() * h * 0.14, 2, 2);
    } else {
      for (var i = 0; i < 7; i++) {
        ctx.fillStyle = 'rgba(255,255,255,.8)';
        var cx = x + rng() * w, cy = y + rng() * h * 0.09 + 8;
        for (var k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(cx + k * 15, cy + Math.sin(k) * 4, 12 + rng() * 8, 0, 7); ctx.fill(); }
      }
    }
    ctx.fillStyle = dark ? '#1a3520' : '#2d5a26';
    ctx.beginPath(); ctx.moveTo(x, y + h * 0.2);
    for (var px = 0; px <= w; px += 12) ctx.lineTo(x + px, y + h * 0.13 + Math.sin(px * 0.05) * 6 + rng() * 6);
    ctx.lineTo(x + w, y + h * 0.22); ctx.lineTo(x, y + h * 0.22); ctx.fill();
    for (var fx = 6; fx < w; fx += 34) {
      ctx.fillStyle = dark ? '#8a7f68' : '#e8dfc8';
      ctx.fillRect(x + fx, y + h * 0.14, 12, h * 0.08);
      ctx.beginPath(); ctx.moveTo(x + fx, y + h * 0.14); ctx.lineTo(x + fx + 6, y + h * 0.13); ctx.lineTo(x + fx + 12, y + h * 0.14); ctx.fill();
    }
    ctx.fillStyle = dark ? '#776c58' : '#d9cfb4';
    ctx.fillRect(x, y + h * 0.16, w, 5); ctx.fillRect(x, y + h * 0.195, w, 5);
    var gg = ctx.createLinearGradient(0, y + h * 0.21, 0, y + h);
    if (dark) { gg.addColorStop(0, '#2e5a30'); gg.addColorStop(1, '#1d4023'); }
    else { gg.addColorStop(0, '#6aa23e'); gg.addColorStop(1, '#3f7a26'); }
    ctx.fillStyle = gg; ctx.fillRect(x, y + h * 0.21, w, h);
    for (var st = 0; st < 8; st++) {
      ctx.fillStyle = st % 2 ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.04)';
      ctx.fillRect(x + st * w / 8, y + h * 0.21, w / 8, h);
    }
    var rng2 = mulberry32(77);
    var count = Math.min(260, (w * h / 2600) | 0);
    for (var j = 0; j < count; j++) {
      var gx = x + rng2() * w, gy = y + h * 0.23 + rng2() * h * 0.77, gs = 0.6 + ((gy - y) / h) * 0.8;
      if (rng2() < 0.22) {
        ctx.fillStyle = ['#ffffff', '#ffe066', '#ff9ec7'][(rng2() * 3) | 0];
        for (var p = 0; p < 5; p++) { ctx.beginPath(); ctx.arc(gx + Math.cos(p * 1.26) * 2.2 * gs, gy + Math.sin(p * 1.26) * 2.2 * gs, 1.6 * gs, 0, 7); ctx.fill(); }
        ctx.fillStyle = '#f2b632'; ctx.beginPath(); ctx.arc(gx, gy, 1.2 * gs, 0, 7); ctx.fill();
      } else {
        ctx.strokeStyle = dark ? 'rgba(120,190,110,.5)' : 'rgba(40,90,25,.6)';
        ctx.lineWidth = 1;
        for (var b = -1; b <= 1; b++) { ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + b * 3 * gs, gy - 6 * gs); ctx.stroke(); }
      }
    }
    ctx.restore();
  }
  function holeBack(c) {
    var x = c.x, y = c.y, r = c.r;
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.12, r * 1.35, r * 0.5, 0, 0, 7); ctx.fill();
    var dg = ctx.createRadialGradient(x, y - r * 0.1, r * 0.4, x, y, r * 1.3);
    dg.addColorStop(0, '#8a5a32'); dg.addColorStop(1, '#5a3a1e');
    ctx.fillStyle = dg; ctx.beginPath(); ctx.ellipse(x, y, r * 1.28, r * 0.5, 0, 0, 7); ctx.fill();
    var hg = ctx.createRadialGradient(x, y + r * 0.05, 0, x, y, r * 0.95);
    hg.addColorStop(0, '#120a04'); hg.addColorStop(0.8, '#24160a'); hg.addColorStop(1, '#3a2614');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.ellipse(x, y, r * 0.92, r * 0.32, 0, 0, 7); ctx.fill();
  }
  function holeFront(c) {
    var x = c.x, y = c.y, r = c.r;
    ctx.fillStyle = '#7a5030';
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.28, r * 0.5, 0, 0, Math.PI);
    ctx.ellipse(x, y, r * 0.92, r * 0.32, 0, Math.PI, 0, true);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,.12)';
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.05, r * 1.1, r * 0.4, 0, 0.2, Math.PI - 0.2);
    ctx.ellipse(x, y, r * 0.95, r * 0.33, 0, Math.PI - 0.2, 0.2, true);
    ctx.fill();
    var rng = mulberry32(Math.round(x + y));
    for (var k = 0; k < 7; k++) {
      var a = rng() * Math.PI, d = 1 + rng() * 0.28;
      ctx.fillStyle = rng() < 0.5 ? '#6a4426' : '#94643a';
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * d * 1.18, y + Math.sin(a) * r * d * 0.44, r * (0.06 + rng() * 0.06), 0, 7); ctx.fill();
    }
  }
  function starPath(x, y, s) {
    ctx.beginPath();
    for (var k = 0; k < 10; k++) {
      var a = k * Math.PI / 5 - Math.PI / 2, rr = k % 2 ? s * 0.45 : s;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();
  }
  function drawMole(x, y, r, m, now) {
    var hit = m.state === 'hit', squash = hit ? 1 - Math.min(0.25, m.hitT * 2) : 1, gold = m.kind === 'gold';
    var fur = gold ? '#e8b42a' : '#7a5236', furD = gold ? '#a8781a' : '#4e321e';
    ctx.save(); ctx.translate(x, y); ctx.scale(1 + (1 - squash) * 0.6, squash);
    var g = ctx.createRadialGradient(-r * 0.25, -r * 0.55, r * 0.1, 0, -r * 0.2, r * 1.05);
    g.addColorStop(0, shade(fur, 0.25)); g.addColorStop(0.7, fur); g.addColorStop(1, furD);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, -r * 0.1, r * 0.72, r * 0.95, 0, Math.PI, 0);
    ctx.lineTo(r * 0.74, r * 1.8); ctx.lineTo(-r * 0.74, r * 1.8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(40,24,12,.45)'; ctx.lineWidth = Math.max(1, r * 0.025);
    var rng = mulberry32(m.kind.length * 7 + 3);
    for (var k = 0; k < 24; k++) {
      var a = Math.PI + rng() * Math.PI, d = 0.5 + rng() * 0.45;
      var px = Math.cos(a) * r * 0.7 * d, py = -r * 0.1 + Math.sin(a) * r * 0.92 * d;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * r * 0.08, py + Math.sin(a) * r * 0.08); ctx.stroke();
    }
    ctx.fillStyle = gold ? '#f8dc7a' : '#b88a62';
    ctx.beginPath(); ctx.ellipse(0, r * 0.25, r * 0.42, r * 0.5, 0, 0, 7); ctx.fill();
    ctx.fillStyle = gold ? '#f3d27a' : '#c89a72';
    ctx.beginPath(); ctx.ellipse(0, -r * 0.3, r * 0.34, r * 0.24, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8708a';
    ctx.beginPath(); ctx.ellipse(0, -r * 0.4, r * 0.11, r * 0.08, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    ctx.beginPath(); ctx.arc(-r * 0.03, -r * 0.43, r * 0.03, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(30,20,10,.6)'; ctx.lineWidth = Math.max(1, r * 0.015);
    [-1, 1].forEach(function (s) {
      [-1, 0, 1].forEach(function (kk) {
        ctx.beginPath(); ctx.moveTo(s * r * 0.18, -r * 0.3 + kk * r * 0.05);
        ctx.lineTo(s * r * 0.48, -r * 0.34 + kk * r * 0.1); ctx.stroke();
      });
    });
    var eyeY = -r * 0.62, look = m.look * r * 0.03;
    [-1, 1].forEach(function (s) {
      if (hit) {
        ctx.strokeStyle = '#1a1008'; ctx.lineWidth = r * 0.05;
        ctx.beginPath();
        ctx.moveTo(s * r * 0.22 - r * 0.06, eyeY - r * 0.06); ctx.lineTo(s * r * 0.22 + r * 0.06, eyeY + r * 0.06);
        ctx.moveTo(s * r * 0.22 + r * 0.06, eyeY - r * 0.06); ctx.lineTo(s * r * 0.22 - r * 0.06, eyeY + r * 0.06);
        ctx.stroke();
      } else if (m.blink < 0) {
        ctx.strokeStyle = '#1a1008'; ctx.lineWidth = r * 0.04;
        ctx.beginPath(); ctx.moveTo(s * r * 0.22 - r * 0.07, eyeY); ctx.lineTo(s * r * 0.22 + r * 0.07, eyeY); ctx.stroke();
      } else {
        ctx.fillStyle = '#120a04'; ctx.beginPath(); ctx.arc(s * r * 0.22 + look, eyeY, r * 0.075, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s * r * 0.22 + look - r * 0.025, eyeY - r * 0.03, r * 0.025, 0, 7); ctx.fill();
      }
    });
    ctx.fillStyle = '#fffbe8';
    ctx.fillRect(-r * 0.06, -r * 0.18, r * 0.055, r * 0.1);
    ctx.fillRect(r * 0.005, -r * 0.18, r * 0.055, r * 0.1);
    [-1, 1].forEach(function (s) {
      ctx.fillStyle = gold ? '#f3d27a' : '#d8a888';
      ctx.beginPath(); ctx.ellipse(s * r * 0.5, r * 0.12, r * 0.2, r * 0.14, s * 0.3, 0, 7); ctx.fill();
      ctx.fillStyle = '#f4ecd8';
      [-1, 0, 1].forEach(function (kk) {
        ctx.beginPath(); ctx.ellipse(s * r * 0.5 + kk * r * 0.08, r * 0.2, r * 0.03, r * 0.07, 0, 0, 7); ctx.fill();
      });
    });
    if (m.kind === 'helmet' && (m.hp > 0 || hit)) {
      var dent = m.dent + (m.hp < 2 ? 0.4 : 0);
      var hg = ctx.createLinearGradient(-r * 0.7, -r * 1.1, r * 0.7, -r * 0.6);
      hg.addColorStop(0, '#ffe066'); hg.addColorStop(0.5, '#f2b632'); hg.addColorStop(1, '#a8701a');
      ctx.fillStyle = hg;
      ctx.beginPath(); ctx.ellipse(0, -r * 0.78, r * 0.66, r * (0.48 - dent * 0.1), 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#c88a1a'; ctx.fillRect(-r * 0.78, -r * 0.8, r * 1.56, r * 0.1);
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 1.05, r * 0.15, r * 0.06, -0.4, 0, 7); ctx.fill();
      if (m.hp < 2) {
        ctx.strokeStyle = 'rgba(80,50,10,.6)'; ctx.lineWidth = r * 0.03;
        ctx.beginPath(); ctx.moveTo(r * 0.05, -r * 1.2); ctx.lineTo(r * 0.12, -r * 1.05); ctx.lineTo(r * 0.02, -r * 0.95); ctx.stroke();
      }
    }
    if (gold) {
      ctx.globalAlpha = 0.5 + Math.sin(now * 10) * 0.3; ctx.fillStyle = '#fff';
      for (var q = 0; q < 3; q++) {
        var aa = now * 2 + q * 2.1;
        starPath(Math.cos(aa) * r * 0.8, -r * 0.6 + Math.sin(aa) * r * 0.5, r * 0.09);
      }
      ctx.globalAlpha = 1;
    }
    if (hit) {
      ctx.fillStyle = '#ffe066';
      for (var w = 0; w < 4; w++) {
        var ab = now * 6 + w * 1.57;
        starPath(Math.cos(ab) * r * 0.6, -r * 1.15 + Math.sin(ab) * r * 0.15, r * 0.08);
      }
    }
    ctx.restore();
  }
  function drawBunny(x, y, r, m, now) {
    var hit = m.state === 'hit';
    ctx.save(); ctx.translate(x, y);
    [-1, 1].forEach(function (s) {
      ctx.save(); ctx.translate(s * r * 0.25, -r * 0.95);
      ctx.rotate(s * (0.15 + Math.sin(now * 3 + s) * 0.05));
      ctx.fillStyle = '#f2eee6';
      ctx.beginPath(); ctx.ellipse(0, -r * 0.45, r * 0.15, r * 0.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#f4b8c4';
      ctx.beginPath(); ctx.ellipse(0, -r * 0.42, r * 0.07, r * 0.38, 0, 0, 7); ctx.fill();
      ctx.restore();
    });
    var g = ctx.createRadialGradient(-r * 0.25, -r * 0.55, r * 0.1, 0, -r * 0.2, r);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.7, '#ece6da'); g.addColorStop(1, '#bdb4a4');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, -r * 0.1, r * 0.68, r * 0.9, 0, Math.PI, 0);
    ctx.lineTo(r * 0.7, r * 1.8); ctx.lineTo(-r * 0.7, r * 1.8); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(244,184,196,.5)';
    [-1, 1].forEach(function (s) { ctx.beginPath(); ctx.ellipse(s * r * 0.38, -r * 0.38, r * 0.12, r * 0.07, 0, 0, 7); ctx.fill(); });
    [-1, 1].forEach(function (s) {
      if (hit) {
        ctx.strokeStyle = '#3a2a2a'; ctx.lineWidth = r * 0.04;
        ctx.beginPath(); ctx.arc(s * r * 0.22, -r * 0.58, r * 0.07, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
      } else {
        ctx.fillStyle = '#2a1a1a';
        ctx.beginPath(); ctx.ellipse(s * r * 0.22, -r * 0.58, r * 0.07, r * 0.09, 0, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(s * r * 0.22 - r * 0.02, -r * 0.62, r * 0.025, 0, 7); ctx.fill();
      }
    });
    ctx.fillStyle = '#e8708a';
    ctx.beginPath(); ctx.moveTo(-r * 0.06, -r * 0.42); ctx.lineTo(r * 0.06, -r * 0.42); ctx.lineTo(0, -r * 0.34); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#8a6a6a'; ctx.lineWidth = r * 0.025;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.34); ctx.lineTo(0, -r * 0.27);
    ctx.moveTo(0, -r * 0.27); ctx.quadraticCurveTo(-r * 0.08, -r * 0.2, -r * 0.13, -r * 0.27);
    ctx.moveTo(0, -r * 0.27); ctx.quadraticCurveTo(r * 0.08, -r * 0.2, r * 0.13, -r * 0.27);
    ctx.stroke();
    [-1, 1].forEach(function (s) {
      ctx.fillStyle = '#f4efe6';
      ctx.beginPath(); ctx.ellipse(s * r * 0.45, r * 0.14, r * 0.17, r * 0.12, 0, 0, 7); ctx.fill();
    });
    if (hit) {
      ctx.fillStyle = 'rgba(120,180,255,.9)';
      ctx.beginPath(); ctx.ellipse(r * 0.35, -r * 0.45, r * 0.05, r * 0.09, 0, 0, 7); ctx.fill();
    }
    ctx.restore();
  }
  function drawCritter(c, m, now) {
    var e = easeOut(clamp(m.y, 0, 1)), rise = e * c.r * 1.25;
    var bx = c.x, by = c.y + c.r * 0.25 - rise;
    ctx.save();
    ctx.beginPath();
    ctx.rect(c.x - c.r * 1.6, c.y - c.r * 3.2, c.r * 3.2, c.r * 3.2);
    ctx.ellipse(c.x, c.y, c.r * 0.92, c.r * 0.32, 0, 0, Math.PI);
    ctx.clip();
    if (m.kind === 'bunny') drawBunny(bx, by, c.r, m, now); else drawMole(bx, by, c.r, m, now);
    var sg = ctx.createLinearGradient(0, c.y - c.r * 0.45, 0, c.y + c.r * 0.2);
    sg.addColorStop(0, 'rgba(18,10,4,0)'); sg.addColorStop(1, 'rgba(18,10,4,.85)');
    ctx.fillStyle = sg; ctx.fillRect(c.x - c.r * 1.6, c.y - c.r * 0.45, c.r * 3.2, c.r * 0.8);
    ctx.restore();
  }
  function drawMallet(board) {
    var m = board.mallet; if (!m) return;
    var t = m.t / 0.28;
    var a = t < 0.35 ? -1.1 + t / 0.35 * 1.5 : 0.4 - (t - 0.35) * 1.2;
    var s = (m.r || 45) / 45;
    ctx.save(); ctx.translate(m.x + 70 * s, m.y + 10 * s); ctx.rotate(a); ctx.scale(s, s);
    ctx.fillStyle = '#b07a40'; ctx.fillRect(-6, -10, 12, 110);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(2, -10, 4, 110);
    ctx.translate(-70, -10);
    var hg = ctx.createLinearGradient(0, -26, 0, 26);
    hg.addColorStop(0, '#d8a060'); hg.addColorStop(0.5, '#a8703a'); hg.addColorStop(1, '#6a4420');
    ctx.fillStyle = hg;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-34, -26, 92, 52, 10); else ctx.rect(-34, -26, 92, 52);
    ctx.fill();
    ctx.fillStyle = '#c33a2a'; ctx.fillRect(-34, -26, 12, 52); ctx.fillRect(46, -26, 12, 52);
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(-22, -22, 68, 8);
    ctx.restore();
    if (t > 0.3 && t < 0.5) {
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 3;
      for (var k = 0; k < 6; k++) {
        var ang = k * 1.05, rr = m.r || 45;
        ctx.beginPath();
        ctx.moveTo(m.x + Math.cos(ang) * rr * 0.7, m.y + Math.sin(ang) * rr * 0.3);
        ctx.lineTo(m.x + Math.cos(ang) * rr * 1.05, m.y + Math.sin(ang) * rr * 0.45);
        ctx.stroke();
      }
    }
  }
  var KEY_LABELS = [['Q', 'W', 'E', 'A', 'S', 'D', 'Z', 'X', 'C'],
                    ['I', 'O', 'P', 'K', 'L', ';', ',', '.', '/']];
  function drawBoard(board, rect, idx, now) {
    ctx.save();
    if (board.shake > 0) ctx.translate((Math.random() * 8 - 4) * board.shake * 3, (Math.random() * 8 - 4) * board.shake * 3);
    drawLawn(rect);
    for (var i = 0; i < 9; i++) {
      var c = holeCenter(rect, i);
      holeBack(c);
      if (board.holes[i]) drawCritter(c, board.holes[i], now);
      holeFront(c);
      if (coarsePointer) continue;
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.font = '800 ' + Math.max(10, c.r * 0.34) + 'px system-ui,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(KEY_LABELS[idx][i], c.x, c.y + c.r * 0.62);
    }
    drawMallet(board);
    board.parts.forEach(function (p) {
      ctx.globalAlpha = clamp(p.life * 2, 0, 1);
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
    });
    ctx.globalAlpha = 1;
    board.msgs.forEach(function (f) {
      ctx.globalAlpha = clamp(f.life * 2, 0, 1);
      ctx.font = '900 22px system-ui,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillText(f.t, f.x + 1, f.y + 2);
      ctx.fillStyle = f.col; ctx.fillText(f.t, f.x, f.y);
    });
    ctx.globalAlpha = 1;
    /* duo only: whose lawn is whose (barely-rounded tag, never a pill);
       every other mode reads score/combo/lives off the scoreboard */
    if (R.mode === 'duo') {
      var label = board.mark + ' ' + board.name + ' · ' + board.score +
        (board.combo >= 3 ? ' · combo ×' + board.combo : '');
      ctx.font = '800 14px system-ui,sans-serif';
      var tw = ctx.measureText(label).width + 24;
      ctx.fillStyle = 'rgba(255,248,234,.92)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(rect.x + rect.w - tw - 12, rect.y + rect.h - 42, tw, 30, 7);
      else ctx.rect(rect.x + rect.w - tw - 12, rect.y + rect.h - 42, tw, 30);
      ctx.fill();
      ctx.fillStyle = idx === 0 ? '#c7431f' : '#177a72';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(label, rect.x + rect.w - tw, rect.y + rect.h - 26);
    }
    ctx.restore();
  }
  function draw(now) {
    if (!R) return;
    ctx.clearRect(0, 0, CW, CH);
    var list = drawnBoards(), rects = boardRects();
    list.forEach(function (b, i) { drawBoard(b, rects[i], i, now / 1000); });
  }

  /* ---------- hud / lanes ---------- */
  function rivalScore() {
    if (!R) return 0;
    if (R.mode === 'cpu') return R.bot.score;
    if (R.mode === 'duo') return R.players[1].score;
    if (R.mode === 'online') return Math.round(R.rivalShown);
    return 0;
  }
  function drawLanes() {
    if (!R || R.mode === 'solo') return;
    var me = R.players[0].score, rv = rivalScore();
    scoreYou.textContent = me;
    scoreRival.textContent = rv;
    var max = Math.max(600, me * 1.15, rv * 1.15);
    runnerYou.style.left = 'calc(118px + ' + (clamp(me / max, 0, 1) * 100) + '% - ' + (clamp(me / max, 0, 1) * 236) + 'px)';
    runnerRival.style.left = 'calc(118px + ' + (clamp(rv / max, 0, 1) * 100) + '% - ' + (clamp(rv / max, 0, 1) * 236) + 'px)';
  }
  function updateHud() {
    if (!R) return;
    var p = R.players[0], left, low = false;
    if (R.mode === 'solo' && soloMode === 1) {
      left = null;
      low = p.lives <= 1;
      timefill.style.width = (clamp(p.lives / 3, 0, 1) * 100) + '%';
      timefill.classList.toggle('low', low);
    } else {
      left = R.mode === 'solo' ? p.timeLeft : RACE_S - R.elapsed;
      if (R.phase === 'count' || R.phase === 'demo') left = R.mode === 'solo' && R.frozenLeft != null ? R.frozenLeft : RACE_S;
      left = Math.max(0, left);
      low = left < 10 && R.phase === 'run';
      timefill.style.width = (clamp(left / 60, 0, 1) * 100) + '%';
      timefill.classList.toggle('low', low);
    }
    var clock = left === null ? ('♥'.repeat(Math.max(0, p.lives)) || '♥') : Math.ceil(left) + 's';
    if (R.mode === 'solo') {
      sbLabel.textContent = 'SCORE';
      sbScore.textContent = p.score;
      sbSub.innerHTML = '<b>' + clock + '</b>' +
        (p.combo >= 3 ? ' · combo ×' + p.combo : '') +
        (soloMode === 1 ? ' · ' + p.hits + ' whacked' : '');
    } else {
      sbLabel.textContent = R.mode === 'duo' ? '● PLAYER 1 — ■ PLAYER 2'
        : R.mode === 'cpu' ? '● YOU — ■ BOT' : '● YOU — ■ RIVAL';
      sbScore.textContent = p.score + ' – ' + rivalScore();
      sbSub.innerHTML = '<b>' + clock + '</b>' +
        (p.combo >= 3 ? ' · combo ×' + p.combo : '') + ' · most points wins';
    }
    sbScore.classList.toggle('low', low);
    drawLanes();
  }
  function updateRecord() {
    $('record').textContent =
      'Best Classic ' + sget('best', 0) + ' · Best Endless ' + sget('bestEndless', 0) +
      ' · Games ' + sget('played', 0) + ' · Wins ' + sget('wins', 0);
  }
  function showStage(modeLabel, race, youName, rivalName, sub) {
    startScr.classList.add('hidden');
    overlay.classList.add('hidden');
    canvas.classList.remove('hidden');
    hudMode.classList.remove('hidden');
    scoreboard.classList.remove('hidden');
    logbox.classList.remove('hidden');
    btnPause.classList.remove('hidden');
    hudModeName.textContent = modeLabel;
    if (sub) hudModeSub.textContent = sub;
    track.classList.toggle('hidden', !race);
    if (race) { nameYou.textContent = youName; nameRival.textContent = rivalName; }
    document.body.classList.toggle('online', !!(R && R.mode === 'online'));
    document.body.classList.toggle('duo', !!(R && R.mode === 'duo'));
    document.body.classList.toggle('race', !!race);
    pingEl.classList.toggle('hidden', !(R && R.mode === 'online'));
    resize();
    requestAnimationFrame(resize);
  }
  function openMenu() {
    leaveOnline();
    R = null; paused = false;
    overlay.classList.add('hidden');
    canvas.classList.add('hidden');
    hudMode.classList.add('hidden');
    scoreboard.classList.add('hidden');
    logbox.classList.add('hidden');
    track.classList.add('hidden');
    pingEl.classList.add('hidden');
    btnPause.classList.add('hidden');
    document.body.classList.remove('online', 'duo', 'race');
    startScr.classList.remove('hidden');
    updateRecord();
  }
  function showOverlay(eyebrow, name, text, primaryLabel, action) {
    ovTitle.textContent = eyebrow;
    ovName.textContent = name;
    ovText.textContent = text;
    ovPrimary.textContent = primaryLabel;
    ovSecondary.textContent = 'Main menu';
    overlayAction = action;
    overlay.classList.remove('hidden');
    ovPrimary.focus();
  }
  ovPrimary.addEventListener('click', function () { if (overlayAction) overlayAction(); });
  ovSecondary.addEventListener('click', openMenu);

  /* ---------- run setup ---------- */
  function newRun(mode, seed) {
    R = {
      mode: mode, seed: seed || 0,
      schedule: mode === 'solo' ? null : raceSchedule(seed || 0),
      phase: 'count', elapsed: 0, acc: 0, frozenLeft: null,
      players: [], bot: null,
      rivalScore: 0, rivalHits: 0, rivalVel: 0, rivalAge: 0, rivalAt: 0, rivalShown: 0,
      velWindow: [], lastSample: -1,
      finSent: false, myFin: null, oppFin: null, resultShown: false,
      againMe: false, againPeer: false, graceTimer: 0, waitShown: false, goSent: false
    };
    resultEl.textContent = '';
    if (mode === 'duo') R.players = [newBoard('Player 1', '●'), newBoard('Player 2', '■')];
    else R.players = [newBoard('You', '●')];
    if (mode === 'cpu') R.bot = newBoard('Bot', '■', true);
    updateHud();
  }
  function countdown(ms, done) {
    R.phase = 'count';
    countdownEl.classList.remove('hidden');
    var t0 = performance.now(), lastN = -1;
    (function tick() {
      if (!R || R.phase !== 'count') { countdownEl.classList.add('hidden'); return; }
      var left = ms - (performance.now() - t0);
      if (left <= 0) {
        countdownEl.textContent = 'GO!';
        sndCount(true);
        setTimeout(function () { countdownEl.classList.add('hidden'); }, 450);
        done();
        return;
      }
      var n = Math.ceil(left / (ms / 3));
      if (n !== lastN) { lastN = n; countdownEl.textContent = n; sndCount(false); }
      requestAnimationFrame(tick);
    })();
  }
  function beginRun() {
    R.phase = 'run';
    R.elapsed = 0; R.acc = 0;
    sset('played', (sget('played', 0) | 0) + 1);
    canvas.focus();
    updateHud();
  }
  function startSolo() {
    sset('mode', soloMode);
    newRun('solo', 0);
    showStage(soloMode ? 'Endless' : 'Classic · 60s', false, null, null,
      soloMode ? 'Three lives, ever faster' : 'Golden moles add 3 seconds');
    hintEl.textContent = soloMode
      ? 'Three lives: a missed mole or a bopped bunny costs one. Esc pauses.'
      : 'Whack the moles · golden moles add 3 seconds · spare the bunnies!';
    beginRun();
  }
  function startCpu() {
    newRun('cpu', (Math.random() * 0x7fffffff) | 0);
    showStage('vs Computer · ' + LEVEL_NAMES[level], true, '● You', '■ Bot ' + LEVEL_NAMES[level], 'Same moles, 60 seconds');
    hintEl.textContent = 'Same moles as the bot. Most points in 60 seconds wins!';
    countdown(1950, beginRun);
  }
  function startDuo() {
    newRun('duo', (Math.random() * 0x7fffffff) | 0);
    showStage('2 players', true, '● Player 1', '■ Player 2', 'Split lawn, same moles');
    hintEl.textContent = 'Same moles on both lawns. Player 1: Q W E / A S D / Z X C · Player 2: I O P / K L ; / , . /';
    countdown(1950, beginRun);
  }

  /* ---------- input ---------- */
  var KEYS_P1 = ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyX', 'KeyC'];
  var KEYS_P2 = ['KeyI', 'KeyO', 'KeyP', 'KeyK', 'KeyL', 'Semicolon', 'Comma', 'Period', 'Slash'];
  var KEYS_NUM = ['Numpad7', 'Numpad8', 'Numpad9', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3'];
  document.addEventListener('keydown', function (e) {
    if (e.code === 'Escape' && fsElement()) return; /* Esc leaves fullscreen, no pause */
    if (e.code === 'Escape' || (e.code === 'KeyP' && R && R.mode !== 'duo')) {
      if (R && (R.phase === 'run' || paused)) { togglePause(); e.preventDefault(); }
      return;
    }
    if (!R || paused || R.phase !== 'run' || e.repeat) return;
    if (!overlay.classList.contains('hidden')) return;
    var i = KEYS_P1.indexOf(e.code);
    if (i >= 0) { whack(R.players[0], i); e.preventDefault(); return; }
    if (R.mode === 'duo') {
      i = KEYS_P2.indexOf(e.code);
      if (i < 0) i = KEYS_NUM.indexOf(e.code);
      if (i >= 0) { whack(R.players[1], i); e.preventDefault(); }
      return;
    }
    i = KEYS_NUM.indexOf(e.code);
    if (i < 0 && /^Digit[1-9]$/.test(e.code)) i = [6, 7, 8, 3, 4, 5, 0, 1, 2][+e.code.slice(5) - 1];
    if (i >= 0) { whack(R.players[0], i); e.preventDefault(); }
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (!R || paused || R.phase !== 'run') return;
    if (!overlay.classList.contains('hidden')) return;
    e.preventDefault();
    var r = canvas.getBoundingClientRect();
    var px = e.clientX - r.left, py = e.clientY - r.top;
    var list = drawnBoards(), rects = boardRects();
    for (var b = 0; b < list.length; b++) {
      var rect = rects[b];
      if (px < rect.x || px > rect.x + rect.w || py < rect.y || py > rect.y + rect.h) continue;
      var best = -1, bd = 1e9;
      for (var i = 0; i < 9; i++) {
        var c = holeCenter(rect, i);
        var dx = (px - c.x) / (c.r * 1.4), dy = (py - (c.y - c.r * 0.6)) / (c.r * 1.3);
        var d = dx * dx + dy * dy;
        if (d < 1 && d < bd) { bd = d; best = i; }
      }
      if (best >= 0) whack(list[b], best);
      else {
        list[b].mallet = { x: px, y: py, t: 0, r: holeCenter(rect, 4).r };
        sndMiss();
      }
      return;
    }
  });

  /* ---------- finishing ---------- */
  function accOf(b) {
    var tot = b.hits + b.misses + b.bunnies;
    return tot ? b.hits / tot : 1;
  }
  function statsLine(b) {
    return b.score + ' points · ' + b.hits + ' whacked · ' + Math.round(accOf(b) * 100) +
      '% caught · best combo ×' + b.bestCombo + (b.bunnies ? ' · ' + b.bunnies + ' bunn' + (b.bunnies === 1 ? 'y' : 'ies') : '');
  }
  function compare(a, b) {
    /* a, b: {s, h, m, bc, bn} — 1 if a wins, -1 if b wins, 0 tie */
    if (a.s !== b.s) return a.s > b.s ? 1 : -1;
    if (a.h !== b.h) return a.h > b.h ? 1 : -1;
    var aa = a.h + a.m + a.bn ? a.h / (a.h + a.m + a.bn) : 1;
    var bb = b.h + b.m + b.bn ? b.h / (b.h + b.m + b.bn) : 1;
    if (aa !== bb) return aa > bb ? 1 : -1;
    if ((a.bc || 0) !== (b.bc || 0)) return (a.bc || 0) > (b.bc || 0) ? 1 : -1;
    return 0;
  }
  function finOf(b) { return { s: b.score, h: b.hits, m: b.misses, bc: b.bestCombo, bn: b.bunnies }; }
  function finishRun() {
    if (!R || R.phase === 'done' || R.phase === 'wait') return;
    if (R.mode === 'solo') {
      R.phase = 'done';
      var p = R.players[0];
      var key = soloMode === 0 ? 'best' : 'bestEndless';
      var best = sget(key, 0) | 0;
      var rec = p.score > best;
      if (rec) sset(key, p.score);
      sndEnd(rec || p.score > 0);
      showOverlay(soloMode ? 'Endless' : 'Classic',
        rec && best > 0 ? 'New high score!' : soloMode ? 'Out of lives!' : "Time's up!",
        statsLine(p) + '.' + (rec && best > 0 ? ' New record!' : ' Best: ' + Math.max(best, p.score) + '.'),
        'Play again', startSolo);
    } else if (R.mode === 'cpu') {
      R.phase = 'done';
      var me = R.players[0], bot = R.bot;
      var win = compare(finOf(me), finOf(bot));
      if (win > 0) sset('wins', (sget('wins', 0) | 0) + 1);
      sndEnd(win >= 0);
      showOverlay('vs Computer · ' + LEVEL_NAMES[level],
        win > 0 ? 'You win! 🏆' : win < 0 ? 'The bot wins' : "It's a tie!",
        'You: ' + statsLine(me) + '. Bot: ' + statsLine(bot) + '.',
        'Race again', startCpu);
    } else if (R.mode === 'duo') {
      R.phase = 'done';
      var p1 = R.players[0], p2 = R.players[1];
      var w = compare(finOf(p1), finOf(p2));
      sndEnd(true);
      showOverlay('2 players',
        w === 0 ? "It's a tie!" : 'Player ' + (w > 0 ? 1 : 2) + ' wins! 🏆',
        'Player 1: ' + statsLine(p1) + '. Player 2: ' + statsLine(p2) + '.',
        'Race again', startDuo);
    } else if (R.mode === 'online') {
      R.phase = 'wait';
      var mine = R.players[0];
      R.myFin = finOf(mine);
      resultEl.textContent = "Time's up! You scored " + mine.score + ' — waiting for the final result…';
      if (net && !R.finSent) {
        R.finSent = true;
        net.event('fin', Object.assign({ k: 'fin' }, R.myFin));
      }
      if (room && room.isHost) hostMaybeResult();
    }
  }

  /* ---------- pause ---------- */
  function togglePause() {
    if (!R) return;
    if (!overlay.classList.contains('hidden')) {
      if (paused) resumeRun();
      return;
    }
    if (R.mode === 'online') {
      showOverlay('Online race', 'Paused view',
        'The clock keeps running online — your rival is still whacking!',
        'Back to the race', function () { overlay.classList.add('hidden'); });
      return;
    }
    if (R.phase !== 'run') return;
    paused = true;
    var p = R.players[0];
    showOverlay('Paused', 'Take a breath',
      p.score + ' points so far' +
      (R.mode === 'solo' && soloMode === 1 ? ', ' + p.lives + ' lives left' :
       ', ' + Math.ceil(Math.max(0, (R.mode === 'solo' ? p.timeLeft : RACE_S - R.elapsed))) + 's on the clock') +
      '. Resume when you are ready.',
      'Resume', resumeRun);
  }
  function resumeRun() {
    paused = false;
    overlay.classList.add('hidden');
    canvas.focus();
  }
  $('btn-pause').addEventListener('click', togglePause);

  /* ---------- online ---------- */
  function leaveOnline() {
    if (net) { try { net.destroy(); } catch (e) {} net = null; }
    if (room) { try { room.leave(); } catch (e) {} room = null; }
  }
  function myVelocity() {
    if (!R || R.phase !== 'run') return 0;
    var now = R.elapsed * 1000, w = R.velWindow;
    while (w.length && now - w[0][0] > 4000) w.shift();
    if (w.length < 2) return 0;
    var dt = (now - w[0][0]) / 1000;
    return dt > 0.4 ? (R.players[0].score - w[0][1]) / dt : 0;
  }
  function startOnline(r) {
    room = r;
    newRun('online', 0);
    showStage('Online race', true, '● You', '■ Rival', 'Same moles, live rival');
    resultEl.textContent = 'Connected! Setting up the race…';
    hintEl.textContent = 'Same moles as your rival. Most points in 60 seconds wins!';
    net = window.PewPlayNet.create(room, {
      rate: 20, rateRelay: 10,
      getState: function () {
        var p = R ? R.players[0] : null;
        return p ? { s: p.score, h: p.hits, v: Math.round(myVelocity() * 100) / 100 }
                 : { s: 0, h: 0, v: 0 };
      },
      onState: function (p, age) {
        if (!R || !p) return;
        R.rivalScore = Math.max(R.rivalScore, p.s | 0);
        R.rivalHits = Math.max(R.rivalHits, p.h | 0);
        R.rivalVel = p.v || 0;
        R.rivalAge = age;
        R.rivalAt = performance.now();
        if (R.waitShown) { R.waitShown = false; overlay.classList.add('hidden'); }
      },
      onEvent: onNetEvent
    });
    net.probe('p0', function () { return [room && room.isHost ? R.players[0].score : R.rivalShown, 0]; });
    net.probe('p1', function () { return [room && room.isHost ? R.rivalShown : R.players[0].score, 0]; });
    net.probe('ball', function () { return [room && room.isHost ? R.players[0].score : R.rivalShown, 0]; });
    room.on('player-left', function () {
      if (R && R.mode === 'online' && !R.resultShown) {
        R.phase = 'done';
        showOverlay('Online race', 'Your rival left', 'The match ended early. Head back and find a new rival!',
          'Main menu', openMenu);
      }
    });
    room.on('closed', function () {
      if (R && R.mode === 'online' && !R.resultShown) {
        R.phase = 'done';
        showOverlay('Online race', 'Match closed', 'The host closed the match.',
          'Main menu', openMenu);
      }
    });
    if (room.isHost) setTimeout(function () { hostSetup(); }, 500);
  }
  function hostSetup() {
    if (!room || !room.isHost || !R) return;
    var seed = (Math.random() * 0x7fffffff) | 0;
    R.againMe = R.againPeer = false;
    setupRaceOnline(seed);
    net.event('setup', { k: 'setup', seed: seed });
    setTimeout(function () { if (R && R.phase === 'count' && !R.goSent) hostGo(); }, 2500);
  }
  function setupRaceOnline(seed) {
    var keepAgain = R && { me: R.againMe, peer: R.againPeer };
    newRun('online', seed);
    if (keepAgain) { R.againMe = keepAgain.me; R.againPeer = keepAgain.peer; }
    showStage('Online race', true, '● You', '■ Rival', 'Same moles, live rival');
    resultEl.textContent = 'Get ready…';
    drawLanes();
  }
  function hostGo() {
    if (!R || R.goSent) return;
    R.goSent = true;
    net.event('go', { k: 'go' });
    countdown(3000, beginRun);
  }
  function onNetEvent(type, d, age) {
    if (!R || R.mode !== 'online') return;
    if (type === 'setup' && room && !room.isHost) {
      setupRaceOnline(d.seed | 0);
      net.event('ack', { k: 'ack' });
    } else if (type === 'ack' && room && room.isHost) {
      hostGo();
    } else if (type === 'go' && room && !room.isHost) {
      countdown(Math.max(600, 3000 - age), beginRun);
    } else if (type === 'fin') {
      R.oppFin = d;
      if (room && room.isHost) hostMaybeResult();
    } else if (type === 'result') {
      showOnlineResult(d);
    } else if (type === 'again') {
      R.againPeer = true;
      if (room && room.isHost && R.againMe) hostSetup();
      else if (R.resultShown) resultEl.textContent = 'Your rival wants a rematch!';
    }
  }
  function hostMaybeResult() {
    if (!room || !room.isHost || !R || R.resultShown) return;
    var mine = R.myFin, opp = R.oppFin;
    if (mine && opp) {
      var cmp = compare(mine, opp);
      var res = { k: 'result', win: cmp === 0 ? -1 : cmp > 0 ? 0 : 1, fins: [mine, opp] };
      net.event('result', res);
      showOnlineResult(res);
    } else if ((mine || opp) && !R.graceTimer) {
      R.graceTimer = setTimeout(function () {
        if (!R || R.resultShown) return;
        var m2 = R.myFin, o2 = R.oppFin;
        var cmp2 = m2 && o2 ? compare(m2, o2) : m2 ? 1 : -1;
        var res2 = {
          k: 'result',
          win: cmp2 === 0 ? -1 : cmp2 > 0 ? 0 : 1,
          fins: [m2 || { s: -1, h: 0, m: 0, bc: 0, bn: 0 }, o2 || { s: -1, h: 0, m: 0, bc: 0, bn: 0 }]
        };
        net.event('result', res2);
        showOnlineResult(res2);
      }, 6000);
    }
  }
  function showOnlineResult(res) {
    if (!R || R.resultShown) return;
    R.resultShown = true;
    if (R.graceTimer) { clearTimeout(R.graceTimer); R.graceTimer = 0; }
    var mySlot = room && room.isHost ? 0 : 1;
    var win = res.win === mySlot, tie = res.win === -1;
    R.phase = 'done';
    if (win) sset('wins', (sget('wins', 0) | 0) + 1);
    sndEnd(win || tie);
    function line(slot, label) {
      var f = res.fins[slot];
      if (!f || f.s < 0) return label + ': did not finish';
      var tot = f.h + f.m + f.bn;
      return label + ': ' + f.s + ' points · ' + f.h + ' whacked · ' +
        Math.round((tot ? f.h / tot : 1) * 100) + '% caught · best combo ×' + (f.bc || 0);
    }
    showOverlay('Online race',
      tie ? "It's a tie!" : win ? 'You win! 🏆' : 'Your rival wins',
      line(mySlot, 'You') + '. ' + line(1 - mySlot, 'Rival') + '.',
      'Rematch', function () {
        R.againMe = true;
        ovPrimary.textContent = 'Waiting for rival…';
        if (net) net.event('again', { k: 'again' });
        if (room && room.isHost && R.againPeer) hostSetup();
      });
  }

  /* ---------- main loop: fixed 120 Hz steps ---------- */
  var lastFrame = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (net && R && R.mode === 'online') net.frame(dt);
    if (!R) return;
    if (!paused && R.phase === 'run') {
      R.acc += dt;
      var step = 1 / 120, guard = 0;
      while (R.acc >= step && guard++ < 30) {
        R.acc -= step;
        R.elapsed += step;
        if (R.mode === 'solo' && soloMode === 0) {
          R.players[0].timeLeft -= step;
        }
        boards().forEach(function (b) { stepBoard(b, step); });
        if (R.phase !== 'run') break;
      }
      if (R.mode === 'online') {
        var ms = R.elapsed * 1000;
        if (ms - R.lastSample >= 250) {
          R.lastSample = ms;
          R.velWindow.push([ms, R.players[0].score]);
        }
      }
      if (R.mode === 'solo') {
        if (soloMode === 0 && R.players[0].timeLeft <= 0) { R.players[0].timeLeft = 0; finishRun(); }
        else if (soloMode === 1 && R.players[0].over) finishRun();
      } else if (R.elapsed >= RACE_S) {
        finishRun();
      }
    }
    if (R && R.mode === 'online' && !R.resultShown) {
      var age = R.rivalAge + (R.rivalAt ? now - R.rivalAt : 0);
      var shown = net ? net.extrapolate(R.rivalScore, R.rivalVel, age, 100) : R.rivalScore;
      R.rivalShown = Math.max(R.rivalShown, shown);
      var silence = net ? net.silence() : 0;
      if (silence > 15000 && R.phase !== 'done' && R.phase !== 'count') {
        R.phase = 'done';
        showOverlay('Online race', 'Connection lost', 'No word from your rival for 15 seconds, so the match ended.',
          'Main menu', openMenu);
      } else if (silence > 4000 && !R.waitShown && R.phase === 'run' && overlay.classList.contains('hidden')) {
        R.waitShown = true;
        showOverlay('Online race', 'Waiting for your rival…',
          'The connection went quiet. The clock is still running.',
          'Keep waiting', function () { R.waitShown = false; overlay.classList.add('hidden'); });
      }
    }
    if (R && R.mode === 'online' && net) {
      var st = net.stats();
      if (st && st.rtt != null) {
        pingMs.textContent = st.rtt + ' ms';
        pingEl.className = st.rtt <= 100 ? '' : st.rtt <= 200 ? 'warn' : 'bad';
      }
    }
    if (R) { draw(now); updateHud(); }
  }
  requestAnimationFrame(frame);

  /* ---------- demo positions for screenshots ---------- */
  function demoSet(board, i, kind, y, extra) {
    board.holes[i] = Object.assign({
      kind: kind, t: 0.2, up: 1, hp: kind === 'helmet' ? 2 : 1,
      state: 'up', y: y, hitT: 0, look: 0.3, blink: 2, dent: 0
    }, extra || {});
  }
  function demo(n) {
    if (n === 1) {
      soloMode = 0;
      newRun('solo', 0);
      showStage('Classic · 60s', false, null, null, 'Golden moles add 3 seconds');
      var p = R.players[0];
      p.score = 340; p.combo = 6; p.bestCombo = 6; p.hits = 18; p.timeLeft = 38;
      R.frozenLeft = 38;
      demoSet(p, 0, 'mole', 1); demoSet(p, 4, 'helmet', 1);
      demoSet(p, 5, 'mole', 1, { state: 'hit', hitT: 0.1 });
      demoSet(p, 7, 'bunny', 1); demoSet(p, 2, 'mole', 0.55);
      resize();
      var c = holeCenter(boardRects()[0], 5);
      p.mallet = { x: c.x, y: c.y - c.r * 0.6, t: 0.1, r: c.r };
      p.msgs.push({ x: c.x, y: c.y - c.r * 1.7, t: '+20 ×2', col: '#ffffff', life: 1 });
      hintEl.textContent = 'Whack the moles · golden moles add 3 seconds · spare the bunnies!';
    } else if (n === 2) {
      newRun('cpu', 12345);
      showStage('vs Computer · Normal', true, '● You', '■ Bot Normal', 'Same moles, 60 seconds');
      var me = R.players[0];
      me.score = 640; me.combo = 8; me.bestCombo = 11; me.hits = 26;
      R.bot.score = 520; R.bot.hits = 22;
      R.elapsed = 34; R.frozenLeft = 26;
      demoSet(me, 1, 'gold', 1); demoSet(me, 3, 'mole', 1);
      demoSet(me, 6, 'helmet', 1, { hp: 1 }); demoSet(me, 8, 'mole', 0.7);
      demoSet(me, 7, 'bunny', 1);
      hintEl.textContent = 'Same moles as the bot. Most points in 60 seconds wins!';
    } else {
      newRun('duo', 999);
      showStage('2 players', true, '● Player 1', '■ Player 2', 'Split lawn, same moles');
      R.players[0].score = 480; R.players[0].combo = 5; R.players[0].hits = 20;
      R.players[1].score = 430; R.players[1].combo = 3; R.players[1].hits = 18;
      R.elapsed = 30; R.frozenLeft = 30;
      demoSet(R.players[0], 4, 'mole', 1); demoSet(R.players[0], 0, 'bunny', 1);
      demoSet(R.players[0], 8, 'gold', 1);
      demoSet(R.players[1], 4, 'mole', 1); demoSet(R.players[1], 2, 'helmet', 1);
      demoSet(R.players[1], 6, 'mole', 0.6);
      hintEl.textContent = 'Same moles on both lawns. Player 1: Q W E / A S D / Z X C · Player 2: I O P / K L ; / , . /';
    }
    R.phase = 'demo';
    resize();
    updateHud();
  }

  /* ---------- fullscreen: red button in the game, menu included.
     iPhone Safari has no element fullscreen: the button stays hidden.
     If the request is refused (iframe without allowfullscreen) it hides. ---------- */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', function () { syncFs(); resize(); });
  document.addEventListener('webkitfullscreenchange', function () { syncFs(); resize(); });
  btnFs.addEventListener('click', function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  /* ---------- start screen wiring ---------- */
  function syncSegs() {
    document.querySelectorAll('.seg-btn.solo-mode').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.dataset.mode === soloMode));
    });
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.dataset.level === level));
    });
  }
  document.querySelectorAll('.seg-btn.solo-mode').forEach(function (b) {
    b.addEventListener('click', function () { soloMode = +b.dataset.mode; sset('mode', soloMode); syncSegs(); });
  });
  document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
    b.addEventListener('click', function () { level = +b.dataset.level; sset('level', level); syncSegs(); });
  });
  $('btn-solo').addEventListener('click', startSolo);
  $('btn-cpu').addEventListener('click', startCpu);
  $('btn-duo').addEventListener('click', startDuo);
  $('btn-online').addEventListener('click', function () {
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({
      game: 'whack-a-mole', max: 2, title: 'Play online', gameTitle: 'Whack a Mole',
      onReady: startOnline, onCancel: openMenu
    });
  });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  function toggleSound() {
    muted = !muted;
    sset('muted', muted);
    syncSound();
    if (!muted) sndGold();
  }
  soundBtn.addEventListener('click', toggleSound);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && R && R.phase === 'run' && R.mode !== 'online' && !paused) togglePause();
  });
  window.addEventListener('pagehide', function () { if (room) { try { room.leave(); } catch (e) {} } });

  syncSegs();
  syncSound();
  updateRecord();
  var demoMatch = /[?&]demo=([123])/.exec(location.search);
  if (demoMatch) demo(+demoMatch[1]);
})();
