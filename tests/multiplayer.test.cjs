// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// whack-a-mole online relay, finto Firebase semantica RTDB vera, diretto off.
// Due gare complete da 60 s reali + rivincita doppio consenso (ospite
// accetta per primo) giocata fino in fondo, vincitore invertito.
// Vincitore martella tutte e 9 le buche da tastiera (eventi keydown con
// code Q W E / A S D / Z X C, handler vero del gioco), perdente fermo.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
let errCount = 0;
function logErr(s) { errCount++; if (logs.length < 25) logs.push(s); }

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 760 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('whack-a-mole:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logErr(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logErr(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');

  const dom = p => p.evaluate(() => ({
    overlay: !document.getElementById('overlay').classList.contains('hidden'),
    title: document.getElementById('ov-title').textContent,
    name: document.getElementById('ov-name').textContent,
    text: document.getElementById('ov-text').textContent,
    primary: document.getElementById('ov-primary').textContent,
    result: document.getElementById('result').textContent,
    time: document.getElementById('sb-sub').textContent,
    ping: document.getElementById('ping-ms').textContent,
    pingShown: !document.getElementById('ping').classList.contains('hidden'),
    scoreYou: document.getElementById('score-you').textContent,
    scoreRival: document.getElementById('score-rival').textContent,
    stats: window.__pewplayNetStats ? window.__pewplayNetStats() : null,
    p0: window.__pewplayNetProbes && window.__pewplayNetProbes.p0 ? window.__pewplayNetProbes.p0() : null,
    p1: window.__pewplayNetProbes && window.__pewplayNetProbes.p1 ? window.__pewplayNetProbes.p1() : null,
  }));
  // join: entrambi fuori overlay, countdown/gara, 0-0
  let joined = false;
  for (let i = 0; i < 80 && !joined; i++) {
    const [h, g] = await Promise.all([dom(host), dom(guest)]);
    if (!h.overlay && !g.overlay && h.time && g.time) joined = true;
    else await sleep(150);
  }
  console.log('joined', joined, 'ping host/guest', (await dom(host)).ping, (await dom(guest)).ping, 'errors', errCount);
  logs.slice(0, 5).forEach(l => console.log(l));
  for (const p of [host, guest]) await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });

  const spam = p => p.evaluate(() => {
    for (const code of ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyX', 'KeyC'])
      document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  });

  async function playRace(label, winner) {
    const t0 = Date.now();
    const winnerPage = winner === 'host' ? host : guest;
    let maxRivalSeen = 0, maxOwnSeen = 0;
    for (let i = 0; i < 600; i++) {
      const [h, g] = await Promise.all([dom(host), dom(guest)]);
      maxRivalSeen = Math.max(maxRivalSeen, +h.scoreRival || 0, +g.scoreRival || 0);
      maxOwnSeen = Math.max(maxOwnSeen, +h.scoreYou || 0, +g.scoreYou || 0);
      if (h.overlay && g.overlay && /You win|Your rival wins|tie/.test(h.name) && /You win|Your rival wins|tie/.test(g.name)) {
        console.log(label, 'finished in', ((Date.now() - t0) / 1000).toFixed(1), 's',
          'HOST', h.name, '|', h.text, '|', h.primary,
          ' GUEST', g.name, '|', g.text, '|', g.primary,
          'maxRivalSeen', maxRivalSeen, 'maxOwnSeen', maxOwnSeen, 'errors', errCount);
        return { h, g, maxRivalSeen, maxOwnSeen };
      }
      if (!h.overlay && !g.overlay) await spam(winnerPage);
      await sleep(200);
    }
    console.log(label, 'TIMEOUT', JSON.stringify(await dom(host)), JSON.stringify(await dom(guest)));
    return null;
  }

  const end1 = await playRace('race1', 'host');

  let rematchStarted = false, end2 = null;
  if (end1) {
    await guest.click('#ov-primary');
    await sleep(900);
    const gWait = await dom(guest);
    console.log('rematch guest waiting:', gWait.overlay, '|', gWait.name, '|', gWait.primary, 'errors', errCount);
    await host.click('#ov-primary');
    for (const p of [host, guest]) await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    for (let i = 0; i < 80 && !rematchStarted; i++) {
      const [h, g] = await Promise.all([dom(host), dom(guest)]);
      if (!h.overlay && !g.overlay) rematchStarted = true;
      else await sleep(150);
    }
    console.log('rematch started:', rematchStarted, 'errors', errCount);
    if (rematchStarted) end2 = await playRace('race2', 'guest');
  }

  const mirrored = (e, winner) => {
    if (!e) return false;
    const re = /You: (\d+) points · (\d+) whacked · (\d+)% caught · best combo ×(\d+)\. Rival: (\d+) points · (\d+) whacked · (\d+)% caught · best combo ×(\d+)/;
    const mh = e.h.text.match(re), mg = e.g.text.match(re);
    if (!mh || !mg) return false;
    const h = mh.slice(1).map(Number), g = mg.slice(1).map(Number);
    const scoreOk = h[0] === g[4] && h[1] === g[5] && h[2] === g[6] && h[3] === g[7]
      && h[4] === g[0] && h[5] === g[1] && h[6] === g[2] && h[7] === g[3];
    const winOk = winner === 'host'
      ? (e.h.name.startsWith('You win') && e.g.name === 'Your rival wins' && h[0] > h[4] && h[1] >= 20)
      : (e.h.name === 'Your rival wins' && e.g.name.startsWith('You win') && h[4] > h[0] && h[5] >= 20);
    return scoreOk && winOk && e.maxRivalSeen > 0;
  };
  const statsH = (await dom(host)).stats, statsG = (await dom(guest)).stats;
  console.log('stats HOST', JSON.stringify(statsH), 'GUEST', JSON.stringify(statsG));
  const ok = !!(joined && end1 && end2 && rematchStarted && mirrored(end1, 'host') && mirrored(end2, 'guest')
    && statsH && statsG && statsH.direct === false && statsG.direct === false);
  console.log('complete:', ok, 'mirrored1', mirrored(end1, 'host'), 'mirrored2', mirrored(end2, 'guest'));
  console.log('ERRORS', errCount);
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(ok && errCount === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(2); });
