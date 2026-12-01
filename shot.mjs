// Screenshot driver: launches headless Chrome, opens the game in its
// deterministic ?shot=N&seed=7 mode at 1280x480, captures one JPEG per shot.
// Usage: node shot.mjs [1 2 3 4]   (default: all four)
import { spawn, execSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/home/hatch/workspace/x-session/chrome-extracted/opt/google/chrome/chrome';
const PORT = 9223;
const SHOTS = process.argv.slice(2).map(Number).filter((n) => n >= 1 && n <= 4);
const wanted = SHOTS.length ? SHOTS : [1, 2, 3, 4];
const NAMES = { 1: '1-wave1-cover.jpg', 2: '2-combo-action.jpg', 3: '3-wave6-surge.jpg', 4: '4-game-over.jpg' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitServer(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('server did not come up: ' + url);
}

async function cdp() {
  const server = spawn(process.execPath, ['serve.ts'], { cwd: HERE, stdio: 'ignore', env: { ...process.env, PORT: '8080' } });
  try {
    await waitServer('http://127.0.0.1:8080/index.html');
    const chrome = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--remote-debugging-port=' + PORT,
      '--window-size=1280,480',
      '--user-data-dir=/tmp/sfh-chrome-profile',
      'about:blank',
    ], { stdio: 'ignore' });
    try {
      // wait for the DevTools endpoint
      let targets = null;
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch('http://127.0.0.1:' + PORT + '/json/version');
          if (r.ok) { targets = true; break; }
        } catch { /* not up yet */ }
        await sleep(250);
      }
      if (!targets) throw new Error('chrome DevTools did not come up');

      mkdirSync(join(HERE, 'screenshots'), { recursive: true });
      for (const n of wanted) {
        const url = 'http://127.0.0.1:8080/index.html?shot=' + n + '&seed=7';
        const put = await fetch('http://127.0.0.1:' + PORT + '/json/new', { method: 'PUT' });
        const target = await put.json();
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        let id = 0;
        const pending = new Map();
        const errors = [];
        ws.onmessage = (ev) => {
          const msg = JSON.parse(ev.data);
          if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
          if (msg.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 400));
          if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('CONSOLE: ' + JSON.stringify(msg.params.args).slice(0, 300));
        };
        const send = (method, params = {}) => new Promise((resolve) => {
          const mid = ++id;
          pending.set(mid, resolve);
          ws.send(JSON.stringify({ id: mid, method, params }));
        });
        await send('Page.enable');
        await send('Runtime.enable');
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 480, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url });
        await sleep(1800); // let the frozen scene draw + fonts settle
        const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90, clip: { x: 0, y: 0, width: 1280, height: 480, scale: 1 } });
        if (!shot.result || !shot.result.data) throw new Error('capture failed for shot ' + n + ': ' + JSON.stringify(shot).slice(0, 300));
        const out = join(HERE, 'screenshots', NAMES[n]);
        writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
        console.log(NAMES[n] + '  ' + (await import('node:fs')).statSync(out).size + ' bytes' + (errors.length ? '  ERRORS: ' + errors.join(' | ') : ''));
        ws.close();
        // close the tab so the next shot starts clean
        try { await fetch('http://127.0.0.1:' + PORT + '/json/close/' + target.id); } catch { /* ignore */ }
      }
    } finally {
      chrome.kill('SIGKILL');
    }
  } finally {
    server.kill('SIGKILL');
  }
}

cdp().catch((e) => { console.error(e.message); process.exit(1); });
