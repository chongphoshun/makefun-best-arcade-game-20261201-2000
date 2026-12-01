// STARFORGE HARVEST — an original wave-based arcade catcher.
// You pilot a lone harvester ship through a falling starfield: scoop the
// star shards, dodge the mines and hunter drones. Every shard you catch in a
// row feeds the combo multiplier; every shard you let hit the deck breaks it.
// Three hulls, escalating waves, one final score. No libraries, no network,
// no assets — every pixel is drawn by this file on a 2D canvas.
'use strict';

const W = 1280;
const H = 480;
const SHIP_Y = 418;
const SHIP_R = 26;

// Seeded RNG (mulberry32) so screenshot mode is perfectly reproducible.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const params = new URLSearchParams(location.search);
const SHOT = params.has('shot') ? parseInt(params.get('shot') || '0', 10) : 0;
const SEED = parseInt(params.get('seed') || '7', 10);
let rng = mulberry32(SHOT ? SEED : (Date.now() % 2147483647));

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// Screenshot mode fills the 1280x480 viewport exactly: the HTML footer
// below the canvas would be clipped mid-glyph, so hide it for shots.
if (SHOT) {
  const foot = document.getElementById('foot');
  if (foot) foot.style.display = 'none';
}

const G = {
  mode: 'title', // title | playing | over
  score: 0,
  lives: 3,
  wave: 1,
  combo: 0,
  bestCombo: 0,
  caught: 0,        // shards caught this wave
  quota: 12,        // shards needed to clear the wave
  time: 0,
  spawnT: 0,
  banner: '',
  bannerT: 0,
  shake: 0,
  invuln: 0,        // seconds of post-hit blinking
  flash: 0,         // red flash on hit
  entities: [],
  particles: [],
  stars: [],
  nebulae: [],
  ship: { x: W / 2, tx: W / 2, tilt: 0 },
  keys: {},
  mouseX: null,
  over: { score: 0, wave: 0, best: 0 },
};

function resetRun() {
  G.score = 0; G.lives = 3; G.wave = 1; G.combo = 0; G.bestCombo = 0;
  G.caught = 0; G.quota = 12; G.time = 0; G.spawnT = 0.6;
  G.entities = []; G.particles = [];
  G.invuln = 0; G.flash = 0; G.shake = 0;
  G.ship.x = W / 2; G.ship.tx = W / 2;
  G.mode = 'playing';
  showBanner('WAVE 1 — HARVEST BEGINS');
}

function showBanner(text) {
  G.banner = text;
  G.bannerT = 2.4;
}

function multiplier() {
  return Math.min(8, 1 + Math.floor(G.combo / 4));
}

// --- background: fixed starfield + nebulae, seeded once ------------------
function buildSky() {
  const r = mulberry32(1337);
  G.stars = [];
  for (let i = 0; i < 150; i++) {
    G.stars.push({ x: r() * W, y: r() * H, s: r() * 1.8 + 0.4, p: r() * 6.28, v: 0.2 + r() * 0.6 });
  }
  G.nebulae = [];
  const hues = [265, 200, 320, 180];
  for (let i = 0; i < 5; i++) {
    G.nebulae.push({ x: r() * W, y: r() * H * 0.7, r: 140 + r() * 160, hue: hues[i % hues.length] });
  }
}
buildSky();

// --- audio: tiny synth blips, no files ------------------------------------
let AC = null;
function blip(freq, dur, type, vol) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const o = AC.createOscillator();
    const g = AC.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.08, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* headless / no audio: stay silent */ }
}

// --- spawning --------------------------------------------------------------
function spawnInterval() {
  return Math.max(0.28, 0.95 - G.wave * 0.07);
}
function hazardChance() {
  return Math.min(0.42, 0.12 + G.wave * 0.03);
}
function spawnOne() {
  const roll = rng();
  const x = 40 + rng() * (W - 80);
  if (roll < hazardChance()) {
    if (rng() < 0.45) {
      G.entities.push({ kind: 'mine', x, y: -30, vy: 90 + G.wave * 12 + rng() * 40, vx: 0, r: 17, rot: rng() * 6.28, vr: (rng() - 0.5) * 2.4 });
    } else {
      G.entities.push({ kind: 'drone', x, y: -30, vy: 70 + G.wave * 9 + rng() * 30, vx: 0, r: 19, rot: 0, vr: 0, baseX: x, ph: rng() * 6.28, amp: 50 + rng() * 70 });
    }
  } else {
    G.entities.push({ kind: 'shard', x, y: -24, vy: 120 + G.wave * 10 + rng() * 60, vx: (rng() - 0.5) * 24, r: 13, rot: rng() * 6.28, vr: (rng() - 0.5) * 3, hue: rng() < 0.7 ? 48 : 185 });
  }
}

function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.283;
    const s = (0.3 + rng() * 0.7) * (speed || 220);
    G.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 0.5 + rng() * 0.5, max: 1, color, r: 1.5 + rng() * 2.5 });
  }
}

// --- scoring / damage ------------------------------------------------------
function catchShard(e) {
  const m = multiplier();
  const val = 10 * m;
  G.score += val;
  G.combo += 1;
  if (G.combo > G.bestCombo) G.bestCombo = G.combo;
  G.caught += 1;
  burst(e.x, e.y, e.hue === 48 ? '#ffd75e' : '#35f0ff', 14, 200);
  blip(520 + Math.min(G.combo, 20) * 24, 0.09, 'sine', 0.07);
  if (G.caught >= G.quota) nextWave();
}

function nextWave() {
  G.wave += 1;
  G.caught = 0;
  G.quota = 12 + G.wave * 3;
  G.score += 100 * G.wave;
  showBanner('WAVE ' + G.wave + ' — DENSITY RISING  +' + (100 * G.wave));
  blip(330, 0.18, 'triangle', 0.09);
  setTimeout(() => blip(495, 0.18, 'triangle', 0.09), 120);
}

function hitShip(e) {
  if (G.invuln > 0) return;
  G.lives -= 1;
  G.combo = 0;
  G.invuln = 1.6;
  G.flash = 0.35;
  G.shake = 10;
  burst(G.ship.x, SHIP_Y, '#ff4d5e', 26, 300);
  burst(e.x, e.y, '#ff8a5e', 18, 240);
  blip(140, 0.3, 'sawtooth', 0.12);
  if (G.lives <= 0) {
    G.over = { score: G.score, wave: G.wave, best: G.bestCombo };
    G.mode = 'over';
    blip(90, 0.6, 'sawtooth', 0.12);
  }
}

// --- update -----------------------------------------------------------------
function update(dt) {
  G.time += dt;
  if (G.bannerT > 0) G.bannerT -= dt;
  if (G.invuln > 0) G.invuln -= dt;
  if (G.flash > 0) G.flash -= dt;
  if (G.shake > 0) G.shake *= 0.86;

  // ship steering: mouse leads, keys nudge
  let target = G.ship.tx;
  if (G.mouseX !== null) target = G.mouseX;
  if (G.keys['ArrowLeft'] || G.keys['a'] || G.keys['A']) target -= 460 * dt;
  if (G.keys['ArrowRight'] || G.keys['d'] || G.keys['D']) target += 460 * dt;
  G.ship.tx = Math.max(50, Math.min(W - 50, target));
  const prevX = G.ship.x;
  G.ship.x += (G.ship.tx - G.ship.x) * Math.min(1, dt * 14);
  G.ship.tilt = Math.max(-0.35, Math.min(0.35, (G.ship.x - prevX) * 0.02));

  // spawning
  G.spawnT -= dt;
  if (G.spawnT <= 0) {
    spawnOne();
    if (G.wave >= 3 && rng() < 0.35) spawnOne();
    G.spawnT = spawnInterval() * (0.7 + rng() * 0.6);
  }

  // entities
  for (let i = G.entities.length - 1; i >= 0; i--) {
    const e = G.entities[i];
    e.y += e.vy * dt;
    e.x += (e.vx || 0) * dt;
    e.rot += (e.vr || 0) * dt;
    if (e.kind === 'drone') e.x = e.baseX + Math.sin(G.time * 1.6 + e.ph) * e.amp;
    if (e.x < 16) e.x = 16;
    if (e.x > W - 16) e.x = W - 16;

    const dx = e.x - G.ship.x;
    const dy = e.y - SHIP_Y;
    const hitR = e.r + SHIP_R - 8;
    if (dx * dx + dy * dy < hitR * hitR) {
      if (e.kind === 'shard') { catchShard(e); G.entities.splice(i, 1); continue; }
      hitShip(e);
      G.entities.splice(i, 1);
      continue;
    }
    if (e.y > H + 40) {
      if (e.kind === 'shard' && G.combo > 0) { G.combo = 0; }
      G.entities.splice(i, 1);
    }
  }

  // particles
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i];
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 160 * dt;
    if (p.life <= 0) G.particles.splice(i, 1);
  }
}

// --- drawing ----------------------------------------------------------------
function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#04060f');
  g.addColorStop(0.6, '#0a1030');
  g.addColorStop(1, '#12082e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  for (const n of G.nebulae) {
    const rg = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
    rg.addColorStop(0, 'hsla(' + n.hue + ', 80%, 55%, 0.16)');
    rg.addColorStop(1, 'hsla(' + n.hue + ', 80%, 55%, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
  }
  for (const s of G.stars) {
    const tw = 0.5 + 0.5 * Math.sin(G.time * s.v + s.p);
    ctx.globalAlpha = 0.35 + 0.65 * tw;
    ctx.fillStyle = '#cfe8ff';
    ctx.fillRect(s.x, s.y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
  // deck line
  ctx.strokeStyle = 'rgba(53, 240, 255, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, H - 18); ctx.lineTo(W, H - 18); ctx.stroke();
}

function drawHeart(x, y, s, filled) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s / 16, s / 16);
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.bezierCurveTo(-11, -4, -6, -12, 0, -6);
  ctx.bezierCurveTo(6, -12, 11, -4, 0, 5);
  ctx.closePath();
  ctx.fillStyle = filled ? '#ff4d6d' : 'rgba(255,77,109,0.18)';
  ctx.fill();
  ctx.strokeStyle = '#ff4d6d';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawHUD() {
  // top strip
  ctx.fillStyle = 'rgba(3, 8, 20, 0.55)';
  ctx.fillRect(0, 0, W, 64);

  // lives, top-left
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#9fd8ff';
  ctx.font = '700 15px "Courier New", monospace';
  ctx.fillText('LIVES', 24, 20);
  for (let i = 0; i < 3; i++) drawHeart(36 + i * 30, 44, 13, i < G.lives);
  ctx.fillStyle = '#eaf6ff';
  ctx.font = '700 20px "Courier New", monospace';
  ctx.fillText('x' + G.lives, 128, 44);

  // score, top-center
  ctx.textAlign = 'center';
  ctx.fillStyle = '#8fb8d8';
  ctx.font = '700 14px "Courier New", monospace';
  ctx.fillText('S C O R E', W / 2, 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px "Courier New", monospace';
  ctx.shadowColor = '#35f0ff';
  ctx.shadowBlur = 14;
  ctx.fillText(String(G.score).padStart(6, '0'), W / 2, 44);
  ctx.shadowBlur = 0;

  // wave + combo, top-right
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffd75e';
  ctx.font = '700 22px "Courier New", monospace';
  ctx.fillText('WAVE ' + G.wave, W - 24, 26);
  const m = multiplier();
  ctx.fillStyle = m >= 4 ? '#7dff9a' : '#c9d6ff';
  ctx.font = '700 17px "Courier New", monospace';
  ctx.fillText('COMBO x' + m + '  (' + G.combo + ')', W - 24, 50);

  // wave progress, thin bar under the strip
  const prog = Math.min(1, G.caught / G.quota);
  ctx.fillStyle = 'rgba(255, 215, 94, 0.25)';
  ctx.fillRect(0, 64, W, 4);
  ctx.fillStyle = '#ffd75e';
  ctx.fillRect(0, 64, W * prog, 4);
}

function drawShard(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.rot);
  const col = e.hue === 48 ? '#ffd75e' : '#35f0ff';
  ctx.shadowColor = col;
  ctx.shadowBlur = 16;
  ctx.fillStyle = col;
  ctx.beginPath();
  const R = e.r, r = e.r * 0.45;
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? R : r;
    const px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, 6.283);
  ctx.fill();
  ctx.restore();
}

function drawMine(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.rot);
  ctx.shadowColor = '#ff4d5e';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#3a0d16';
  ctx.strokeStyle = '#ff4d5e';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, e.r, 0, 6.283);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.moveTo(Math.cos(a) * e.r, Math.sin(a) * e.r);
    ctx.lineTo(Math.cos(a) * (e.r + 9), Math.sin(a) * (e.r + 9));
  }
  ctx.stroke();
  ctx.fillStyle = '#ff4d5e';
  ctx.beginPath();
  ctx.arc(0, 0, 4, 0, 6.283);
  ctx.fill();
  ctx.restore();
}

function drawDrone(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.shadowColor = '#ff8a5e';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#2a1420';
  ctx.strokeStyle = '#ff8a5e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-18, 0); ctx.lineTo(-8, -12); ctx.lineTo(10, -12); ctx.lineTo(18, 0);
  ctx.lineTo(10, 12); ctx.lineTo(-8, 12); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ff4d5e';
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, 6.283);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 138, 94, 0.8)';
  ctx.fillRect(-14, -3, 6, 6);
  ctx.restore();
}

function drawShip() {
  const s = G.ship;
  ctx.save();
  ctx.translate(s.x, SHIP_Y);
  ctx.rotate(s.tilt);
  if (G.invuln > 0 && Math.floor(G.time * 12) % 2 === 0) ctx.globalAlpha = 0.35;
  ctx.shadowColor = '#35f0ff';
  ctx.shadowBlur = 18;
  // hull
  const hg = ctx.createLinearGradient(0, -22, 0, 16);
  hg.addColorStop(0, '#bff6ff');
  hg.addColorStop(0.5, '#35c8e8');
  hg.addColorStop(1, '#0e6f9e');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(0, -24);
  ctx.lineTo(10, -6); ctx.lineTo(26, 10); ctx.lineTo(12, 14);
  ctx.lineTo(-12, 14); ctx.lineTo(-26, 10); ctx.lineTo(-10, -6);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  // canopy
  ctx.fillStyle = '#062a44';
  ctx.beginPath();
  ctx.ellipse(0, -8, 6, 9, 0, 0, 6.283);
  ctx.fill();
  ctx.fillStyle = 'rgba(160, 240, 255, 0.9)';
  ctx.beginPath();
  ctx.ellipse(-1, -10, 2.5, 4, 0, 0, 6.283);
  ctx.fill();
  // collector prongs
  ctx.strokeStyle = '#ffd75e';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-22, 8); ctx.lineTo(-30, -6);
  ctx.moveTo(22, 8); ctx.lineTo(30, -6);
  ctx.stroke();
  // engine flame
  const fl = 10 + Math.sin(G.time * 22) * 5;
  const fg = ctx.createLinearGradient(0, 14, 0, 14 + fl + 8);
  fg.addColorStop(0, 'rgba(255, 215, 94, 0.95)');
  fg.addColorStop(1, 'rgba(255, 77, 94, 0)');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(-6, 14); ctx.lineTo(0, 14 + fl + 8); ctx.lineTo(6, 14);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawParticles() {
  for (const p of G.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, 6.283);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBanner() {
  if (G.bannerT <= 0 || !G.banner) return;
  const a = Math.min(1, G.bannerT / 0.6);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.font = '700 30px "Courier New", monospace';
  ctx.shadowColor = '#ffd75e';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffe9a8';
  ctx.fillText(G.banner, W / 2, 130);
  ctx.restore();
}

function drawTitle() {
  ctx.textAlign = 'center';
  ctx.shadowColor = '#35f0ff';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#eafcff';
  ctx.font = '700 58px "Courier New", monospace';
  ctx.fillText('STARFORGE', W / 2, 150);
  ctx.fillStyle = '#ffd75e';
  ctx.shadowColor = '#ffd75e';
  ctx.fillText('HARVEST', W / 2, 212);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#c9d6ff';
  ctx.font = '700 19px "Courier New", monospace';
  ctx.fillText('Scoop the falling star shards. Dodge the mines and drones.', W / 2, 258);
  ctx.fillText('Chain catches to raise your combo multiplier. Three hulls. No mercy.', W / 2, 286);
  ctx.fillStyle = '#7dff9a';
  ctx.font = '700 24px "Courier New", monospace';
  const blink = 0.6 + 0.4 * Math.sin(G.time * 4);
  ctx.globalAlpha = blink;
  ctx.fillText('CLICK OR PRESS ENTER TO LAUNCH', W / 2, 350);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#8fb8d8';
  ctx.font = '700 15px "Courier New", monospace';
  ctx.fillText('MOUSE / ARROW KEYS TO FLY  •  R TO RESTART AFTER GAME OVER', W / 2, 396);
}

function drawGameOver() {
  // No solid panel: big glowing text straight on the starfield.
  ctx.textAlign = 'center';
  ctx.shadowColor = '#ff4d5e';
  ctx.shadowBlur = 26;
  ctx.fillStyle = '#ff8fa0';
  ctx.font = '700 56px "Courier New", monospace';
  ctx.fillText('GAME OVER', W / 2, 150);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 30px "Courier New", monospace';
  ctx.fillText('FINAL SCORE  ' + String(G.over.score).padStart(6, '0'), W / 2, 216);
  ctx.fillStyle = '#ffd75e';
  ctx.font = '700 24px "Courier New", monospace';
  ctx.fillText('WAVE REACHED  ' + G.over.wave + '     BEST COMBO  x' + Math.min(8, 1 + Math.floor(G.over.best / 4)) + '  (' + G.over.best + ' catches)', W / 2, 262);
  ctx.fillStyle = '#7dff9a';
  ctx.font = '700 22px "Courier New", monospace';
  const blink = 0.6 + 0.4 * Math.sin(G.time * 4);
  ctx.globalAlpha = blink;
  ctx.fillText('PRESS R TO FLY AGAIN', W / 2, 330);
  ctx.globalAlpha = 1;
}

function draw() {
  ctx.save();
  if (G.shake > 0.5) ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
  drawBackground();
  for (const e of G.entities) {
    if (e.kind === 'shard') drawShard(e);
    else if (e.kind === 'mine') drawMine(e);
    else drawDrone(e);
  }
  drawParticles();
  // the ship only flies while playing: on the title screen it has not
  // launched yet, and on game over it is wreckage (particles tell the story)
  if (G.mode === 'playing') drawShip();
  drawHUD();
  if (G.mode === 'title') drawTitle();
  if (G.mode === 'over') drawGameOver();
  drawBanner();
  if (G.mode === 'playing') {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(160, 190, 220, 0.55)';
    ctx.font = '700 13px "Courier New", monospace';
    ctx.fillText('MOUSE / ARROWS TO FLY — CATCH SHARDS, DODGE MINES & DRONES', W / 2, H - 30);
  }
  if (G.flash > 0) {
    ctx.fillStyle = 'rgba(255, 40, 60,' + (G.flash * 0.9).toFixed(2) + ')';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// --- deterministic screenshot scenes ---------------------------------------
function buildShotScene(n) {
  rng = mulberry32(SEED);
  G.entities = []; G.particles = [];
  G.time = 0; G.flash = 0; G.shake = 0; G.invuln = 0; G.banner = ''; G.bannerT = 0;
  G.ship.x = W / 2; G.ship.tx = W / 2;
  if (n === 1) {
    G.mode = 'playing'; G.score = 120; G.lives = 3; G.wave = 1; G.combo = 2; G.bestCombo = 2;
    G.caught = 2; G.quota = 12;
    const spots = [[300, 90, 48], [520, 150, 185], [700, 70, 48], [880, 170, 48], [1060, 110, 185], [420, 230, 48]];
    for (const [x, y, hue] of spots) G.entities.push({ kind: 'shard', x, y, vy: 0, vx: 0, r: 13, rot: 0.6, vr: 0, hue });
    G.entities.push({ kind: 'mine', x: 980, y: 260, vy: 0, vx: 0, r: 17, rot: 0.8, vr: 0 });
    G.entities.push({ kind: 'drone', x: 180, y: 200, vy: 0, vx: 0, r: 19, rot: 0, vr: 0, baseX: 180, ph: 0, amp: 0 });
    G.ship.x = 560; G.ship.tx = 560;
    burst(560, 380, '#ffd75e', 8, 140);
  } else if (n === 2) {
    G.mode = 'playing'; G.score = 2450; G.lives = 3; G.wave = 3; G.combo = 12; G.bestCombo = 12;
    G.caught = 9; G.quota = 21;
    const spots = [[240, 80, 48], [380, 140, 185], [540, 90, 48], [660, 180, 48], [820, 100, 185], [980, 150, 48], [1120, 90, 48], [460, 220, 48]];
    for (const [x, y, hue] of spots) G.entities.push({ kind: 'shard', x, y, vy: 0, vx: 0, r: 13, rot: 0.4, vr: 0, hue });
    G.entities.push({ kind: 'mine', x: 200, y: 280, vy: 0, vx: 0, r: 17, rot: 1.2, vr: 0 });
    G.entities.push({ kind: 'mine', x: 1050, y: 300, vy: 0, vx: 0, r: 17, rot: 2.1, vr: 0 });
    G.entities.push({ kind: 'drone', x: 760, y: 240, vy: 0, vx: 0, r: 19, rot: 0, vr: 0, baseX: 760, ph: 0, amp: 0 });
    G.ship.x = 640; G.ship.tx = 640;
    burst(640, 380, '#35f0ff', 16, 220);
    burst(700, 340, '#ffd75e', 10, 160);
  } else if (n === 3) {
    G.mode = 'playing'; G.score = 9810; G.lives = 2; G.wave = 6; G.combo = 21; G.bestCombo = 24;
    G.caught = 17; G.quota = 30;
    const spots = [[120, 90, 48], [260, 160, 185], [400, 80, 48], [520, 190, 48], [640, 100, 185], [760, 170, 48], [900, 90, 48], [1020, 200, 185], [1140, 110, 48], [180, 250, 48], [1080, 260, 48]];
    for (const [x, y, hue] of spots) G.entities.push({ kind: 'shard', x, y, vy: 0, vx: 0, r: 13, rot: 0.9, vr: 0, hue });
    G.entities.push({ kind: 'mine', x: 320, y: 300, vy: 0, vx: 0, r: 17, rot: 0.5, vr: 0 });
    G.entities.push({ kind: 'mine', x: 700, y: 320, vy: 0, vx: 0, r: 17, rot: 1.7, vr: 0 });
    G.entities.push({ kind: 'mine', x: 980, y: 330, vy: 0, vx: 0, r: 17, rot: 2.6, vr: 0 });
    G.entities.push({ kind: 'drone', x: 460, y: 260, vy: 0, vx: 0, r: 19, rot: 0, vr: 0, baseX: 460, ph: 0, amp: 0 });
    G.entities.push({ kind: 'drone', x: 880, y: 290, vy: 0, vx: 0, r: 19, rot: 0, vr: 0, baseX: 880, ph: 0, amp: 0 });
    G.ship.x = 600; G.ship.tx = 600;
    burst(600, 380, '#ffd75e', 18, 240);
    burst(540, 330, '#ff4d5e', 10, 180);
  } else if (n === 4) {
    G.mode = 'over'; G.score = 12480; G.lives = 0; G.wave = 7; G.combo = 0; G.bestCombo = 23;
    G.caught = 0; G.quota = 33;
    G.over = { score: 12480, wave: 7, best: 23 };
    G.entities.push({ kind: 'shard', x: 300, y: 120, vy: 0, vx: 0, r: 13, rot: 0.6, vr: 0, hue: 48 });
    G.entities.push({ kind: 'shard', x: 980, y: 100, vy: 0, vx: 0, r: 13, rot: 1.1, vr: 0, hue: 185 });
    G.entities.push({ kind: 'mine', x: 180, y: 300, vy: 0, vx: 0, r: 17, rot: 0.9, vr: 0 });
    burst(640, 400, '#ff4d5e', 22, 260);
    burst(600, 380, '#ffd75e', 12, 200);
  }
}

// --- input ------------------------------------------------------------------
canvas.addEventListener('mousemove', (ev) => {
  const r = canvas.getBoundingClientRect();
  G.mouseX = ((ev.clientX - r.left) / r.width) * W;
});
canvas.addEventListener('mousedown', () => {
  if (G.mode === 'title') resetRun();
});
window.addEventListener('keydown', (ev) => {
  G.keys[ev.key] = true;
  if (ev.key === 'Enter' && G.mode === 'title') resetRun();
  if ((ev.key === 'r' || ev.key === 'R') && G.mode === 'over') resetRun();
  if (ev.key === ' ' && G.mode === 'title') { ev.preventDefault(); resetRun(); }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(ev.key)) ev.preventDefault();
});
window.addEventListener('keyup', (ev) => { G.keys[ev.key] = false; });

// test hook: lets the playtest driver read and poke the live state
window.__SFH = { G, resetRun, catchShard, hitShip, nextWave, buildShotScene };

// --- main loop ----------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (SHOT) {
    // frozen deterministic frame: draw the preset scene, never advance it
    G.time = 0.8;
    draw();
  } else {
    if (G.mode === 'playing') update(dt);
    else G.time += dt;
    draw();
  }
  requestAnimationFrame(frame);
}

if (SHOT) buildShotScene(SHOT);
requestAnimationFrame(frame);
