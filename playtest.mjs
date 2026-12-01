// Headless playtest: drives the real game in Chrome over CDP and asserts the
// mechanics — score rises on catch, lives fall on mine hit, wave advances on
// quota, game over at zero hulls, no console errors, no off-origin requests.
// Usage: node playtest.mjs
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/home/hatch/workspace/x-session/chrome-extracted/opt/google/chrome/chrome';
const PORT = 9224;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail !== undefined ? '  (' + detail + ')' : ''));
  if (!ok) failures++;
}

async function waitServer(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('server did not come up');
}

async function main() {
  const server = spawn(process.execPath, ['serve.ts'], { cwd: HERE, stdio: 'ignore', env: { ...process.env, PORT: '8080' } });
  try {
    await waitServer('http://127.0.0.1:8080/index.html');
    const chrome = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--remote-debugging-port=' + PORT,
      '--window-size=1280,480',
      '--user-data-dir=/tmp/sfh-chrome-playtest',
      'about:blank',
    ], { stdio: 'ignore' });
    try {
      let up = false;
      for (let i = 0; i < 40; i++) {
        try { const r = await fetch('http://127.0.0.1:' + PORT + '/json/version'); if (r.ok) { up = true; break; } } catch { /* wait */ }
        await sleep(250);
      }
      if (!up) throw new Error('chrome DevTools did not come up');

      const put = await fetch('http://127.0.0.1:' + PORT + '/json/new', { method: 'PUT' });
      const target = await put.json();
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      let id = 0;
      const pending = new Map();
      const errors = [];
      const requests = [];
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
        if (msg.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(JSON.stringify(msg.params.args).slice(0, 300));
        if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
      };
      const send = (method, params = {}) => new Promise((resolve) => {
        const mid = ++id;
        pending.set(mid, resolve);
        ws.send(JSON.stringify({ id: mid, method, params }));
      });
      await send('Page.enable');
      await send('Runtime.enable');
      await send('Network.enable');
      await send('Page.navigate', { url: 'http://127.0.0.1:8080/index.html' });
      await sleep(1200);

      const evalJs = async (expr) => {
        const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
        if (r.result && r.result.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 300) };
        return r.result && r.result.result ? r.result.result.value : undefined;
      };

      check('page loads, __SFH hook present', (await evalJs('!!window.__SFH')) === true);
      check('title screen shown', (await evalJs('window.__SFH.G.mode')) === 'title');

      // start with Enter
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(300);
      check('Enter starts the game', (await evalJs('window.__SFH.G.mode')) === 'playing');
      check('3 lives at start', (await evalJs('window.__SFH.G.lives')) === 3);
      check('wave 1 at start', (await evalJs('window.__SFH.G.wave')) === 1);

      // force a shard onto the ship and let it be collected
      await evalJs(`(() => { const G = window.__SFH.G; G.entities.push({kind:'shard', x:G.ship.x, y:418, vy:0, vx:0, r:13, rot:0, vr:0, hue:48}); })()`);
      await sleep(300);
      const score1 = await evalJs('window.__SFH.G.score');
      check('catching a shard raises the score', score1 > 0, 'score=' + score1);
      check('combo rises on catch', (await evalJs('window.__SFH.G.combo')) >= 1);

      // catch 3 more to check the multiplier climbs
      for (let i = 0; i < 3; i++) {
        await evalJs(`(() => { const G = window.__SFH.G; G.entities.push({kind:'shard', x:G.ship.x, y:418, vy:0, vx:0, r:13, rot:0, vr:0, hue:48}); })()`);
        await sleep(150);
      }
      const combo = await evalJs('window.__SFH.G.combo');
      check('combo chains to 4', combo >= 4, 'combo=' + combo);

      // force a mine onto the ship
      await evalJs(`(() => { const G = window.__SFH.G; G.invuln = 0; G.entities.push({kind:'mine', x:G.ship.x, y:418, vy:0, vx:0, r:17, rot:0, vr:0}); })()`);
      await sleep(300);
      check('mine hit costs one life', (await evalJs('window.__SFH.G.lives')) === 2, 'lives=' + (await evalJs('window.__SFH.G.lives')));
      check('mine hit resets the combo', (await evalJs('window.__SFH.G.combo')) === 0);

      // wave advance: fill the quota, then catch one more
      await evalJs(`(() => { const G = window.__SFH.G; G.caught = G.quota - 1; G.invuln = 0; G.entities.push({kind:'shard', x:G.ship.x, y:418, vy:0, vx:0, r:13, rot:0, vr:0, hue:48}); })()`);
      await sleep(300);
      check('wave advances on quota', (await evalJs('window.__SFH.G.wave')) === 2, 'wave=' + (await evalJs('window.__SFH.G.wave')));

      // game over: one hull left, one more mine
      await evalJs(`(() => { const G = window.__SFH.G; G.lives = 1; G.invuln = 0; G.entities.push({kind:'mine', x:G.ship.x, y:418, vy:0, vx:0, r:17, rot:0, vr:0}); })()`);
      await sleep(300);
      check('zero hulls ends the game', (await evalJs('window.__SFH.G.mode')) === 'over', 'mode=' + (await evalJs('window.__SFH.G.mode')));
      const over = await evalJs('JSON.stringify(window.__SFH.G.over)');
      check('game over records final score + wave', !!over && JSON.parse(over).score > 0, over);

      // restart with R
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'r', code: 'KeyR', windowsVirtualKeyCode: 82 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'r', code: 'KeyR', windowsVirtualKeyCode: 82 });
      await sleep(300);
      check('R restarts after game over', (await evalJs('window.__SFH.G.mode')) === 'playing');

      // let it run live for 5s: entities spawn and move, no errors
      await sleep(5000);
      const nEnt = await evalJs('window.__SFH.G.entities.length');
      check('live spawning works', nEnt > 0, 'entities=' + nEnt);

      check('no console errors / exceptions', errors.length === 0, errors.join(' | ').slice(0, 200));
      const external = requests.filter((u) => !u.startsWith('http://127.0.0.1:8080/') && !u.startsWith('data:'));
      check('no off-origin network requests', external.length === 0, external.join(', ').slice(0, 200) || 'all local');
      ws.close();
    } finally {
      chrome.kill('SIGKILL');
    }
  } finally {
    server.kill('SIGKILL');
  }
  console.log(failures === 0 ? 'PLAYTEST: ALL PASS' : 'PLAYTEST: ' + failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
